# 通知降級策略:LINE Messaging API(實作版)

> 取代原 `通知降級-Twilio.md` 紙上設計(成本高、不適合 demo)
> 本文件對應 PDF「自動提醒 / 主管關懷」與「服務可靠性」要求,並含實作細節與 demo 腳本。

---

## 1. 為什麼選 LINE

| 比較 | LINE Messaging API | Twilio | Discord Webhook |
|---|---|---|---|
| 台灣使用率 | 🟢 高(老師肯定有裝)| 🟡 中(需要綁卡) | 🔴 低 |
| 免費額度 | 🟢 200 則/月/Channel | 🔴 都要錢 | 🟢 無限 |
| 設定難度 | 🟡 15 分鐘 | 🔴 1 小時 + 申請號碼 | 🟢 5 分鐘 |
| Demo 視覺 | 🟢 LINE 推播彈窗 | 🟢 SMS 真的響 | 🟡 看 Discord channel |
| **總分** | **🥇 推薦** | ❌ 不適合作業 | 🥈 備案 |

## 2. 架構位置

```
[每 5 分鐘 reminder.scan job(BullMQ repeatable)]
  ↓
Worker 處理:
  1. 列出 open events
  2. 找未回報員工 / 有屬下未回報的 manager
  3. 寫 NotificationLog (channel=FCM / EMAIL, status=SENT)  ← 稽核 + dedupe
  4. 呼叫 pushReminderSummary(summary)                       ← 新增,真實 LINE push
     │
     └──→ POST https://api.line.me/v2/bot/message/push
          to: LINE_NOTIFY_TO_USER_ID
          messages: [{ type: "text", text: "..." }]
```

## 3. 設計選擇

### 為什麼**摘要**而不是逐人推?

LINE 免費 200 則/月。24 員工 × 每 5 分鐘掃描 × 12 次/小時 → 配額 1 小時就燒光。

**現實設計**:每次 reminder.scan 推**一則摘要**:
```
🚨 nc-safety 災害提醒
掃描了 1 個進行中事件
未回報員工:24 人
已寄發提醒:24 名員工 / 3 名主管

📌 主要事件:
1. Demo Earthquake 2026-04-15 (24 人未回報)

Dashboard:http://161.33.203.246
```

→ 1 則/掃描 × 12/小時 = **288 則/天 max**,200 則配額用 ~17 小時。Demo 期間 enable,demo 完 disable 即可。

### 開關設計

```yaml
LINE_NOTIFY_ENABLED: "true"   # ← demo 時開
LINE_CHANNEL_TOKEN: "..."      # ← Bot access token(私密)
LINE_NOTIFY_TO_USER_ID: "U..." # ← Demo target user ID
LINE_NOTIFY_DASHBOARD_URL: "http://161.33.203.246"  # ← 訊息附 LB 連結
```

Worker 啟動時讀 env;`LINE_NOTIFY_ENABLED != "true"` → 跳過 LINE call,只寫 NotificationLog。

## 4. 生產情境的真實降級梯

紙上規劃(本作業未實作,寫在這當未來路徑):

```
T+0s   推播(Firebase FCM / APNs Web Push)
        ├── 失敗或 5 分鐘沒回報 ↓
T+5min LINE Push(本文件已實作)
        ├── 失敗或 15 分鐘沒回報 ↓
T+15min SMS(可串 Twilio / Vonage)
        ├── 失敗或 30 分鐘沒回報 ↓
T+30min Voice call(Twilio Voice / 阿里雲呼叫)
        └── 全失敗 → flag 給主管手動聯絡
```

每一階段的 `NotificationLog.channel` 對應:`FCM` / `EMAIL`(目前 demo 是 LINE 取代 FCM 角色)/ `SMS` / `VOICE`。`status` 流轉 `PENDING → SENT → DELIVERED / FAILED`。本作業 demo 簡化成 status 直接設 SENT。

## 5. Demo 腳本

```bash
# 1. 確認 worker 跑著 + LINE 開關開
ssh ubuntu@131.186.38.94 'docker exec nc-worker env | grep LINE'

# 2. 等下次 reminder.scan(預設每 5 分鐘)觸發,或手動 trigger 一次:
docker exec nc-api node -e '
  import("bullmq").then(({ Queue }) => {
    const q = new Queue("reminder.scan", { connection: { host: "nc-redis", port: 6379 } });
    q.add("scan", {}).then(() => q.close());
  });
'

# 3. 開 LINE,等 5-10 秒,你的 "nc-safety 災害提醒" bot 會推一則摘要訊息

# 4. 在 Neon SQL Editor 查 NotificationLog,看 audit trail:
#    SELECT * FROM "NotificationLog" ORDER BY "createdAt" DESC LIMIT 10;
```

## 6. 安全考量

- `LINE_CHANNEL_TOKEN` 是 bot 全權限令牌,**洩漏 = 有人能用你 bot 對所有好友發訊息**
- 存在 VM 的 `docker-compose.oracle.yml`,**不入 git**(rsync exclude)
- 若洩漏:LINE Developers Console → Messaging API → Issue 新 token → 舊的立刻失效
- 加固方向:走 Secret Manager(OCI Vault / AWS Secrets Manager),目前 free tier 沒裝

## 7. 對應 PDF 評分

| PDF 字面 | 實作 |
|---|---|
| 「提醒員工尚未回報」 | reminder.scan 找 unreported + 寫 NotificationLog(FCM channel)|
| 「提醒主管有屬下尚未回報」 | reminder.scan 找 manager + 寫 NotificationLog(EMAIL channel)|
| 「主管關懷」 | Dashboard 表格內 tel:/sms:/line.me deep link |
| **本文件外加** | LINE Messaging API 真實 push,demo 時 LINE 彈窗證明 |

PDF 沒明寫要做真實 push,但**有真實 push demo 比口頭講「我們有規劃」加分**。
