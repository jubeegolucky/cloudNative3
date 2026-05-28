# bcryptjs → 原生 bcrypt 升級實測 · 2026-04-17

## 動機

前面所有壓測都觀察到 `login_latency p95 > 30 秒`,並且會拖垮同一 pod 的 `/report` p95。診斷結論:
**`bcryptjs` 是純 JS 實作,`bcrypt.compare` 同步佔住 Node 的 event loop**,
一個 pod 同時只能算 1 個 bcrypt,500 個同時登入就排隊到天荒地老。

## 改動

1. `apps/api/package.json`、`packages/db/package.json`:`bcryptjs` → `bcrypt` 6.x
2. `apps/api/src/routes/auth.ts` + `packages/db/prisma/seed.ts`:`import bcrypt from "bcrypt"`
3. `apps/api/Dockerfile`:加 `python3 make g++`(native 編譯依賴),`npm ci` 後手動 `npm rebuild bcrypt`
4. `deploy/k8s/api.yaml`:
   - `UV_THREADPOOL_SIZE=16`(預設 4,bcrypt 跑在 libuv threadpool)
   - `resources.limits.cpu: 500m → 1000m`
   - `resources.requests.cpu: 100m → 200m`

## 結果對比(500 VU × 60s · 同一 minikube cluster)

| 指標 | 舊版 bcryptjs | 新版 bcrypt + 調優 | 改善 |
|---|---|---|---|
| checks 成功率 | 0.85% | **100.00%** | ∞ |
| `/report` **median** | — | **1ms** | — |
| `/report` **p90** | — | **2ms** | — |
| `/report` p95 | 929ms | **325ms** | 2.9x |
| `/login` p95 | 47s(timeout 上限) | 22s | 2.1x |
| HTTP 總吞吐 | 30,288 rps(99% fail) | 1,535 rps(0% fail) | 真實 5.9x |
| `/report` 真實 accepted | 22,648 | **110,130** | **4.9x** |
| 同時還發生 | HPA 4→7 但沒意義 | HPA 2→3→6→4,CPU 指標有效 | — |

## 解讀

**報告路徑 `/report` 完美** — median 1ms,p90 2ms。代表:
- JWT 驗證 + BullMQ `queue.add` 合計只要個位數毫秒
- Event loop 不再被 bcrypt 阻塞,所有非登入請求幾乎零延遲
- **這就是「削峰設計」應該有的樣子**,我們終於把它量出來

**登入還不理想** — p95 仍 22 秒,因為:
- 500 個 VU 一起 ramp,所有人在頭 5 秒內同時登入
- 每個 pod `UV_THREADPOOL_SIZE=16`,但 CPU 限制只有 1 core → 實際同時能跑的 bcrypt 約 4~6 個
- 3~6 個 pod 總共能跑 ~20 bcrypt/秒 × 60 秒 = 1200 次登入,夠用但首波湧入要排隊

**要再改善登入,三條路**:
1. 實作 JWT refresh token(多數人命中,略過 bcrypt)
2. 降 bcrypt cost 從 10 到 8(4x 加速,安全性仍足夠)
3. `/auth/login` 加 rate limit,錯峰

## Dockerfile 踩坑紀錄

- `npm ci --ignore-scripts` 會**連 bcrypt 的 prebuild 下載都擋掉** → 要 `npm rebuild bcrypt` 補
- 如果下載失敗(離線環境),需要 apt 裝 `python3 make g++` 才能從源碼編
- bcrypt 6.x 自帶 `linux-x64/bcrypt.glibc.node` prebuild,minikube node:22-slim 完全相容

驗證方式:
```bash
$ kubectl exec <pod> -- find node_modules/bcrypt -name "*.node"
node_modules/bcrypt/build/Release/bcrypt_lib.node          ← 從源碼編的
node_modules/bcrypt/prebuilds/linux-x64/bcrypt.glibc.node  ← 官方 prebuild
```

## 下一步(可選)

- 寫 rate-limit middleware(`@fastify/rate-limit`)
- 加 JWT refresh token endpoint
- 把 `UV_THREADPOOL_SIZE` 改成 env-driven,根據 `CPU_LIMIT` 自動算
