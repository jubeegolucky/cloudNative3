# CLAUDE.md

> 給未來的 Claude Code session(或新組員)看的專案指南。
> 架構設計見 [`架構設計-v2.md`](./架構設計-v2.md);原始需求見 [`專案說明.pdf`](./專案說明.pdf)。

---

## 1. 專案簡介

**天災員工安全確認系統** — 雲原生課程 HW2 · Group 21

災害發生時讓公司全員能**一鍵回報安全狀態**,主管和 HR 透過即時儀表板掌握全員狀況。三種角色:

| 角色 | 看得到的範圍 | 主要動作 |
|---|---|---|
| **員工**(EMPLOYEE) | 只看自己 | 點三顆按鈕:我安全 / 需協助 / 受傷 |
| **主管**(MANAGER) | 整個部門樹狀子樹 | 儀表板、打電話/LINE/SMS 關懷下屬 |
| **管理員**(ADMIN) | region 看同 WorkArea、super(無 workAreaId)看全公司 | 建事件、關事件、員工 CRUD、災情 RSS/員工清單 |

**核心架構亮點**(對應評分):
- **削峰設計**:`POST /events/:id/reports` 不寫 DB,收到請求只做 JWT 驗證就丟佇列(BullMQ/Redis),50ms 內回 202。Worker 背景慢慢寫 → 災害時 10 萬人同時回報也不會打爆 DB
- **自動提醒**:BullMQ repeatable job(`reminder.scan`,預設 5 分鐘一次)掃 open events → 寫 `NotificationLog`(員工 FCM、主管 EMAIL,1 小時 dedupe)
- **多國語言**:前端 7 種 UI 語系(繁中/簡中/英/日/德/韓/荷,見 `apps/web/src/languages.ts`) + `react-i18next`
- **組織調整不影響報表**:`Department.parent_id` 自我參照樹,改組織不用改程式
- **多廠區 + super-admin**:Prisma `WorkArea` + `Employee.workAreaId`;ADMIN 有 workAreaId 看該區、沒有 workAreaId 看全公司
- **Zero downtime**:k8s rolling update + readiness/liveness probe + preStop hook;`/readyz` 真實 ping DB + Redis
- **Auto scaling**:HPA(CPU 60%)API 2→50,Worker 2→20
- **DB 避免單點故障**:線上 Postgres 跑在 Neon serverless,內建跨 AZ replication + failover(Oracle VM 上仍保留一份 Postgres 16 當 cold backup,可一鍵回切)
- **App 層 active-active**:Oracle LB(`http://161.33.203.246`)前置兩台 VM(VM1 + VM2),Round Robin + `GET /api/healthz` 30s 內偵測故障自動切換;VM1 死了 LB 立刻把 100% 流量打到 VM2(已實測,20/20 請求 0 失敗)
- **觀測 & 告警**:`/metrics`(fastify-metrics,Prometheus 格式)+ Grafana dashboard(`deploy/observability/`)
- **CI/CD**:GitHub Actions(lint + format + tsc + test + integration + npm audit)+ CodeQL SAST + Dependabot weekly
- **品質閘門**:ESLint(typescript-eslint + sonarjs)+ Prettier + husky pre-commit + TS strict
- **可測試**:10 unit + 7 integration + 12 E2E 全綠;k6 壓測 `/events/:id/reports` p95 ≤ 135ms

---

## 2. 技術棧

| 層 | 選擇 | 原因 |
|---|---|---|
| 前端 | Vite + React 18 + TypeScript + react-i18next | 快、官方推薦 PWA 組合 |
| 後端 API | Fastify 5 + TypeScript | 比 Express 快 2x,原生 TS |
| Worker | BullMQ on Redis | 削峰佇列,本地可跑(雲端可換 Pub/Sub) |
| DB | **Neon Postgres 17(serverless,multi-AZ)** + Prisma | 關聯式 + 樹狀查詢 + 型別安全;線上跑在 AWS ap-southeast-1,自帶跨 AZ failover |
| 快取 / 佇列 / Pub/Sub | Redis 7 | 一個 Redis 打三份工 |
| 認證 | `@fastify/jwt`(JWT + bcrypt) | 無狀態,水平擴展友善 |
| 測試 | Vitest | 輕量、TS 原生 |
| 打包 | Docker multi-stage + node:22-slim | Prisma 在 alpine 有 openssl 相容性問題,slim 最穩 |
| 部署 | k8s / Cloud Run | Phase 2 demo 上 GKE,Phase 1 可先上 Cloud Run |

---

## 3. 目錄結構

```
.                          # repo 根目錄(本機資料夾名可為 nc-safety 等)
├── apps/
│   ├── api/               Fastify API(auth + events 含回報與 stats + streams SSE + admin)
│   │   ├── src/
│   │   │   ├── index.ts       # 主入口
│   │   │   ├── env.ts         # 環境變數(PORT 來自 API_PORT)
│   │   │   ├── queue.ts       # BullMQ Queue + ioredis
│   │   │   ├── routes/
│   │   │   │   ├── auth.ts       POST /sessions, GET /me, GET /me/reports
│   │   │   │   ├── events.ts     GET/PATCH /events, POST /events/:id/reports, GET /events/:id/stats
│   │   │   │   ├── streams.ts    GET /streams/stats (SSE)
│   │   │   │   └── admin.ts      GET /feeds/disaster-news, GET /employees
│   │   │   ├── lib/
│   │   │   │   ├── stats.ts              # 統計與 scopeVisibleEmpIds(可單元測試)
│   │   │   │   └── workAreaDisasterNews.ts  # 工作區災情 RSS / USGS 等設定與快取 key
│   │   ├── tests/             # Vitest 單元測試(stats + 權限範圍)
│   │   └── Dockerfile
│   │
│   ├── worker/            BullMQ consumer(寫 DB + 更新 Redis 統計 + pub 通知)
│   │   ├── src/index.ts
│   │   └── Dockerfile
│   │
│   └── web/               React PWA
│       ├── src/
│       │   ├── main.tsx
│       │   ├── App.tsx        # 分頁導航(進行中事件 / Dashboard / Admin)
│       │   ├── auth.tsx       # AuthProvider + localStorage token
│       │   ├── api.ts         # Fetch wrapper
│       │   ├── i18n.ts        # i18next 主設定
│       │   ├── languages.ts   # UI 語系列表
│       │   ├── localeResourcesExtra.ts
│       │   ├── eventPresetI18n.ts / eventPresetI18nLocales.ts
│       │   ├── workAreaEventPresets.ts
│       │   ├── styles.css
│       │   └── pages/
│       │       ├── Login.tsx
│       │       ├── Report.tsx     # 員工三顆回報按鈕 + 留言 + 位置
│       │       ├── Dashboard.tsx  # 主管/Admin 即時儀表板(SSE,失敗則輪詢)
│       │       └── Admin.tsx      # 建事件 / 關事件
│       ├── nginx.conf         # Prod 用的 nginx 設定(SPA + /api proxy)
│       └── Dockerfile
│
├── packages/
│   └── db/                Prisma schema + client + seed
│       ├── prisma/
│       │   ├── schema.prisma  # Company / WorkArea / Department / Employee / Event / Report…
│       │   ├── migrations/
│       │   └── seed.ts        # 1 公司、多 WorkArea、台灣示範區帳號 + 各區 ADMIN/員工、1 筆開放事件
│       └── src/index.ts       # 共用 Prisma client
│
├── deploy/
│   ├── k8s/               k8s manifests
│   │   ├── namespace.yaml
│   │   ├── secret.yaml       # dev-only,prod 用 Secret Manager
│   │   ├── postgres.yaml     # StatefulSet(demo);prod 改 Cloud SQL
│   │   ├── redis.yaml        # Deployment(demo);prod 改 Memorystore
│   │   ├── api.yaml          # Deployment + Service + HPA(2→50)
│   │   ├── worker.yaml       # Deployment + HPA(2→20)
│   │   ├── web.yaml          # nginx Deployment + Service + Ingress
│   │   ├── deploy-gke.sh     # 一鍵部署到 GKE Autopilot
│   │   └── README.md
│   └── cloud-run/README.md   # Phase 1 低成本部署(月 <$5)
│
├── docker-compose.yml         # dev 基礎設施(只有 postgres + redis)
├── docker-compose.prod.yml    # 完整容器化(跟雲端同 image)
├── package.json               # npm workspaces root
├── tsconfig.base.json
├── .env.example
├── .dockerignore
├── 架構設計-v2.md              # 主架構文件(對應作業評分)
├── 專案說明.pdf                # 課程原始需求
├── mentor會議小抄.md
├── 部署規劃-CloudRun與K8s.md
└── README.md                  # 快速開始(同本文 §4)
```

---

## 4. 本地啟動(兩種模式)

### 模式 A:Dev(熱重載,改程式最方便)

```bash
# 1. 複製環境變數
cp .env.example .env

# 2. 起 postgres + redis(只起基礎設施)
docker-compose up -d

# 3. 安裝依賴(第一次)
npm install

# 4. 建表 + seed(第一次)
npm run db:generate
npm run db:migrate
npm run db:seed

# 5. 開三個 terminal 分別跑(熱重載)
npm run dev:api      # Fastify @ http://localhost:4100
npm run dev:worker   # BullMQ consumer
npm run dev:web      # Vite  @ http://localhost:5173
```

**開瀏覽器 → http://localhost:5173**

> 🔧 API port 預設是 `4100`(不是 4000,因為本機 4000 被 uvicorn 佔用)

### 模式 B:Prod 容器化(跟雲端一模一樣的 image)

```bash
# 1. 建 image(第一次或改程式後)
docker build -f apps/api/Dockerfile    -t nc-api:latest    .
docker build -f apps/worker/Dockerfile -t nc-worker:latest .
docker build -f apps/web/Dockerfile    -t nc-web:latest    .

# 2. 起完整堆疊(5 個容器)
docker-compose -f docker-compose.prod.yml up -d

# 3. 第一次要跑 migrate + seed
docker-compose -f docker-compose.prod.yml exec nc-api \
  sh -c 'cd packages/db && npx prisma migrate deploy && npx tsx prisma/seed.ts'
```

**開瀏覽器 → http://localhost:8080**

這個模式是 nginx + API + Worker + Postgres + Redis 五個容器,nginx 反向代理 `/api/*` → nc-api:4100。和未來上 k8s / Cloud Run 用的是**同一個 image**。

### 關閉

```bash
docker-compose down                              # 關 dev 基礎設施
docker-compose -f docker-compose.prod.yml down   # 關 prod 堆疊
# 加 -v 會把資料 volume 一起刪
```

---

## 5. 假帳號(密碼一律 `password123`)

**台灣工作區**(無 email 後綴,與 `seed.ts` 主示範區一致):

| Email | 角色 | 備註 |
|---|---|---|
| `super@demo.local` | ADMIN(super) | 跨工作區看**全公司**(`workAreaId = null` 即 super-admin) |
| `admin@demo.local` | ADMIN(region) | 只看台灣區員工/儀表板/建關事件 |
| `mgr.be@demo.local` / `mgr.fe@demo.local` / `mgr.ops@demo.local` | MANAGER | 各部門樹狀範圍 |
| `be1@demo.local` ~ `be7@demo.local` | EMPLOYEE (Backend) | 只看自己 |
| `fe1@demo.local` ~ `fe7@demo.local` | EMPLOYEE (Frontend) | 同上 |
| `ops1@demo.local` ~ `ops6@demo.local` | EMPLOYEE (Operations) | 同上 |

**其他工作區**:每區一組 `admin.<區碼>@demo.local`,主管 `mgr.be.<區碼>` / `mgr.fe.<區碼>` / `mgr.ops.<區碼>`,員工 `be1.<區碼>@demo.local` 等(區碼見 `AREA_CONFIGS`,例如 `ca` → `admin.ca@demo.local`)。

Seed 會建立多個 `WorkArea` 與一筆進行中的 **Demo Earthquake** 事件(建立者為台灣 ADMIN)。

---

## 6. API 速查表

所有路徑 dev 直打 `http://localhost:4100`,prod 走 `http://localhost:8080/api`。需要 JWT 的路徑帶 `Authorization: Bearer <token>`。

| Method | Path | 權限 | 說明 |
|---|---|---|---|
| POST | `/sessions` | public | body: `{email, password}` → `{token, user}` |
| GET | `/me` | 任何登入者 | 當前使用者資訊 |
| GET | `/me/reports` | 任何登入者 | 自己的回報歷史 |
| GET | `/events?closed=false` | 非 ADMIN | 進行中的事件清單 |
| GET | `/events` | ADMIN | 公司全部事件;可加 `?closed=true\|false` 篩選 |
| POST | `/events` | ADMIN | 建事件,回 201 |
| PATCH | `/events/:id` | ADMIN | body: `{ closed: true \| false }` 關閉/重開 |
| POST | `/events/:eventId/reports` | 任何登入者 | body: `{status, message?, location?}`;**只丟佇列,回 202** |
| GET | `/events/:id/stats` | 任何登入者(自動依角色篩選) | 統計 + 每人狀態 |
| GET | `/streams/stats` | 任何登入者 | SSE 即時推送(EventSource;可用 `?token=`） |
| GET | `/feeds/disaster-news` | ADMIN | 災情參考 RSS 聚合 |
| GET | `/employees` | ADMIN | 同工作區員工(super-admin 看全公司)|
| POST | `/employees` | ADMIN | 建立員工(bcrypt + zod 驗證) |
| PATCH | `/employees/:id` | ADMIN | 改名稱/部門/角色/啟用狀態/密碼 |
| DELETE | `/employees/:id` | ADMIN | 軟刪除(active=false)|
| GET | `/departments` | ADMIN | 部門下拉清單 |
| GET | `/events/:id/reminders` | ADMIN | 24h 內 NotificationLog 統計 + 最近 20 筆 |
| GET | `/metrics` | public | Prometheus exposition |
| GET | `/healthz`, `/readyz` | public | k8s probe(`/readyz` 真實 ping DB+Redis)|

### curl 範例

```bash
# 登入拿 token
TOKEN=$(curl -s -X POST http://localhost:4100/sessions \
  -H 'Content-Type: application/json' \
  -d '{"email":"be1@demo.local","password":"password123"}' \
  | jq -r .token)

# 拿進行中事件
EVENT_ID=$(curl -s 'http://localhost:4100/events?closed=false' \
  -H "Authorization: Bearer $TOKEN" | jq -r '.[0].id')

# 回報「我安全」
curl -X POST "http://localhost:4100/events/$EVENT_ID/reports" \
  -H "Authorization: Bearer $TOKEN" \
  -H 'Content-Type: application/json' \
  -d '{"status":"SAFE"}'
# → {"accepted":true}

# 主管看儀表板
MGR=$(curl -s -X POST http://localhost:4100/sessions \
  -H 'Content-Type: application/json' \
  -d '{"email":"mgr.be@demo.local","password":"password123"}' | jq -r .token)
curl -s "http://localhost:4100/events/$EVENT_ID/stats" \
  -H "Authorization: Bearer $MGR" | jq
```

---

## 7. 測試

```bash
npm test                    # 10 個單元測試(stats + 權限範圍 + super-admin)
```

覆蓋的業務邏輯:
- `computeStats` — 各狀態桶計數、進度百分比、除零、範圍外 report 忽略
- `scopeVisibleEmpIds` — 員工只看自己、主管看部門樹、region admin 看同區、super-admin 看全公司

**整合測試**(`apps/api/tests/integration.test.ts`,7 case):
```bash
# 先起 stack + api + worker,再:
npm run test:integration
```
覆蓋:未登入拒絕、full report pipeline(API→Queue→Worker→DB)、狀態變更、角色 scope、
ADMIN 建/關事件、非 ADMIN 被擋。最後一次實跑:2026-05-11,7/7 過。

**E2E**(`e2e/*.spec.ts`,12 case,Playwright):
```bash
# 先起 stack + api + worker + web,再:
npm run test:e2e
```
covered:auth / report / dashboard / admin / i18n,含跨 context 即時推送驗證。`globalSetup`
會自動 re-seed,避免測試間 DB 髒。最後一次實跑:2026-05-11,12/12 過。

**壓測**(`loadtest/report-surge.js`,k6):
```bash
npm run loadtest
```
最新實跑結果見 [`loadtest/RESULTS-2026-05-12.md`](./loadtest/RESULTS-2026-05-12.md)(線上 LB + 2 VM + Neon Phase 2.5 架構):
- **100 rps × 30s**:p95 = 47ms,0 失敗 ✅
- **150 rps × 30s**:p95 = 110ms,0 失敗 ✅(已達 PDF 目標 < 200ms)
- 過載超過 LB Free Tier 上限後 throughput 自動 cap,**仍 0 失敗**(BullMQ 削峰生效)
- 完整容量規劃 + 升級路徑(LB Free Tier → 100 Mbps → GKE)寫在報告裡

歷史(2026-04-17 localhost dev,單 instance 上限驗證):p95=157ms / 1422 rps,見 [`loadtest/RESULTS-2026-04-17.md`](./loadtest/RESULTS-2026-04-17.md)。

---

## 8. 雲端部署

### Phase 1:Cloud Run(最便宜,月 <$5)

見 [`deploy/cloud-run/README.md`](./deploy/cloud-run/README.md)。

適合:500 人以下、demo、免費額度驗證。

### Phase 2:GKE Autopilot(架構文件的 demo 目標)

```bash
./deploy/k8s/deploy-gke.sh <YOUR_GCP_PROJECT_ID> [region=asia-east1]
```

腳本會自動:建 Autopilot cluster → 建 Artifact Registry → build & push 三個 image → apply 7 個 manifest → 跑 migration。

適合:5 萬人,完整 K8s + HPA + 跨 AZ 部署,對應架構文件的 Phase 2。

### Phase 3:跨 region(故意不做)

跨 region 部署成本高(月 $2000+),作業範圍不需要,**故意不做**(不是疏忽)。見 `架構設計-v2.md §12 Phase 演進計畫`。

---

## 9. 常見問題 & 踩過的坑

### Port 4100?為什麼不是 4000?
本機 4000 被 uvicorn(另一個 python 服務)佔用,改用 4100 避免衝突。改 `.env` 裡 `API_PORT` 即可。

### Docker 上 Prisma 掛掉 `libssl.so.1.1 not found`
Prisma 的 `linux-musl` engine 需要 openssl 1.1,但 alpine 3.19+ 只有 openssl 3。解法:
1. `schema.prisma` 加 `binaryTargets = ["native", "debian-openssl-3.0.x", "linux-musl-openssl-3.0.x"]`
2. Dockerfile 用 `node:22-slim` 而不是 `node:22-alpine`,並 `apt-get install openssl`

### BullMQ jobId 報錯 `Custom Id cannot contain :`
冒號是 BullMQ 保留字。我們用 `{eventId}_{empId}` 當 jobId 做冪等。

### 容器內跑 migration 連到錯的 DB
如果 `.env` 被意外 bake 進 image,內含的 `DATABASE_URL=localhost:5432` 會被 Prisma 優先讀,覆蓋 compose 傳進來的環境變數。解法:`.dockerignore` 裡加 `**/.env`,migration 時用 `DATABASE_URL=... npx prisma migrate deploy` 顯式傳。

### 舊的 dev 容器名稱衝突
`docker-compose.yml` 用 `container_name: nc-postgres`(無 project 前綴),會跟 `docker-compose.prod.yml` 的 `native-cloud_nc-postgres_1` 搶網路。切換模式前先 `docker-compose down`。

### SSE 在前端怎麼帶 JWT
`EventSource` 不能帶 `Authorization` header。目前作法:前端把 token 塞到 query string
(`/streams/stats?token=...`),後端 `sseAuth` preHandler 把它搬到 `Authorization` header 再跑
`jwtVerify`。斷線時 Dashboard 會自動回退到 3 秒 polling。

---

## 10. 開發慣例

- **TypeScript strict**:全程 `strict: true`;業務與 `lib/` 避免 `any`,Fastify JWT 裝飾器等接縫處可能保留 `any`
- **Zod** 做 API 輸入驗證(見各 route 的 `*Schema`)
- **純函式抽出到 `lib/`**:業務邏輯不碰 DB 才能單元測試
- **密碼用原生 `bcrypt` 6.x**(不是 `bcryptjs`;純 JS 版會同步卡死 event loop,2026-04-17 壓測時踩到)
- **JWT expires 1h**,refresh 7d(目前只實作 access token)
- **日誌走 pino**,dev 美化輸出、prod 輸出純 JSON(對應 12-factor logs)
- **環境變數單一來源**:`.env.example` → `.env`(每個 app workspace 都要一份 .env,因為 tsx 從各自的 cwd 讀)

---

## 11. 評分對應對照表

| 評分項(權重) | 產出 |
|---|---|
| **需求轉換與實作**(30%) | `架構設計-v2.md §3` 18 個 User Story + 本專案完整實作 |
| **程式碼品質**(10%) | TS strict、Zod 驗證、Prisma 消除 SQL injection、bcrypt、CORS、JWT、`.env` 不入 git |
| **架構設計與可擴展性**(25%) | `架構設計-v2.md` 完整四圖(System/Sequence/ER/階段演進)+ 削峰設計 |
| **程式碼品質**(10%) | TS strict、Zod、Prisma、bcrypt、CORS、JWT、`.env` 排除;**ESLint(typescript-eslint + sonarjs)+ Prettier + husky pre-commit + lint-staged + GitHub Actions(lint + format + tsc + test + audit)+ CodeQL extended + Dependabot;`npm audit` = 0 vulnerabilities** |
| **系統測試與驗證**(25%) | 10 單元 + 7 整合 + 12 E2E 全綠(2026-05-11 實跑),k6 壓測 p95=135ms(詳 `loadtest/RESULTS-2026-04-17.md`) |
| **運維與可靠性**(10%) | k8s readiness/liveness/preStop、HPA、rolling update、跨 AZ、`/healthz`、`/readyz` 真實 ping、**`/metrics`(prom)+ Prometheus + Grafana dashboard(`deploy/observability/`)**、**Postgres 跑 Neon serverless 跨 AZ(消除 DB SPOF)** |

---

## 12. 接下來還想做的

見 `架構設計-v2.md §14`,老實列出的未完成項:
- [x] **VM 層多點部署**(Oracle LB + VM1/VM2 active-active,真實 failover demo 通過,2026-05-12)— 跨 region 多 AZ 不在作業範圍
- [x] **LINE Messaging API 真實 push 通知**(reminder.scan 觸發後推摘要訊息,免費 200 則/月,見 [`通知降級-LINE.md`](./通知降級-LINE.md))
- [x] E2E(Playwright,12 case 全過,目標 ≥10 達成)
- [x] k6 壓測(實跑過 dev 版,p95=135ms,結果保存在 `loadtest/RESULTS-2026-04-17.md`)
- [x] 日文翻譯校對(2026-04-17 過一輪,電話/報告用語改得更貼近日本安否 App)
- [x] 前端 SSE 真實接線(EventSource via `?token=`,失敗自動 fallback 到 3s polling)
- [x] 整合測試(`apps/api/tests/integration.test.ts`,7 個 case,opt-in 跑)
- [x] **自動提醒**(`reminder.scan` repeatable job + `NotificationLog`,2026-05-11)
- [x] **使用者管理 CRUD**(`POST /employees`、PATCH、DELETE + Admin UI,2026-05-11)
- [x] **/metrics + 真實 /readyz + Grafana dashboard**(2026-05-11)
- [x] **ESLint + Prettier + husky + GitHub Actions + CodeQL + Dependabot**(2026-05-11)
- [x] **依賴漏洞清零**(`@fastify/jwt` 9→10 修 fast-jwt critical;`npm audit` 0,2026-05-11)
- [x] **super-admin 角色**(workAreaId=null 的 ADMIN 看全公司,2026-05-11)
- [x] **DB 跨 AZ HA**:線上 Postgres 遷移到 Neon serverless(AWS ap-southeast-1,內建 multi-AZ),消除最致命的 DB 單點故障(2026-05-12)
- [x] **App 層 active-active + Oracle LB**:VM2 加入線上 stack(共享 Neon DB + VM1 的 Redis),Oracle Flexible LB(10 Mbps,免費)前置雙 VM,Round Robin + 自動 failover(2026-05-12)
