# 天災員工安全確認系統 (Native Cloud HW2)

> 雲原生課程 HW2 · Group 21
> 架構設計見 [`架構設計-v2.md`](./架構設計-v2.md)

線上 Demo:**http://161.33.203.246**(Oracle Load Balancer,RR → VM1 + VM2 active-active)
（帳號密碼見下方表格）

> 架構:Oracle LB → VM1(`131.186.38.94`)+ VM2(`158.101.77.195`),Neon Postgres(multi-AZ)。VM 直連 IP 給 SSH / GHA deploy 用,demo 走 LB。

**LINE 提醒 Bot**:`@427iruke`(LINE 搜尋 ID 加好友 → 收到「reminder.scan」掃描出的摘要訊息,見 [`通知降級-LINE.md`](./通知降級-LINE.md))

## 本地開發快速啟動

### 1. 啟動基礎設施 (Postgres + Redis)

```bash
cp .env.example .env
docker-compose up -d
```

### 2. 安裝依賴

```bash
npm install
```

### 3. 初始化資料庫

```bash
npm run db:generate   # 產 Prisma client
npm run db:migrate    # 建表
npm run db:seed       # 塞假資料
npm run db:studio     # (選) 瀏覽資料
```

### 4. 啟動各服務 (分終端)

```bash
npm run dev:api       # Fastify API @ :4100
npm run dev:worker    # BullMQ worker
npm run dev:web       # Vite frontend @ :5173
```

### 假帳號 (密碼皆為 `password123`)

台灣示範區為主；另有多個 `WorkArea` 與 `admin.<區碼>@demo.local` 等帳號，詳見 `packages/db/prisma/seed.ts` 與 [`CLAUDE.md`](./CLAUDE.md)。

| Email | 角色 |
|---|---|
| `super@demo.local` | ADMIN (super, 全公司) |
| `admin@demo.local` | ADMIN (Taiwan 區域) |
| `mgr.be@demo.local` | MANAGER (Backend) |
| `mgr.fe@demo.local` | MANAGER (Frontend) |
| `mgr.ops@demo.local` | MANAGER (Operations) |
| `be1@demo.local` ~ `be7@demo.local` | EMPLOYEE (Backend) |
| `fe1@demo.local` ~ `fe7@demo.local` | EMPLOYEE (Frontend) |
| `ops1@demo.local` ~ `ops6@demo.local` | EMPLOYEE (Operations) |

## 品質工具

```bash
npm run lint              # ESLint (typescript-eslint + sonarjs)
npm run format            # Prettier --write
npm run typecheck         # tsc --noEmit  (api/worker/web)
npm test                  # 10 unit tests
npm run test:integration  # 7 integration tests (need stack)
npm run test:e2e          # 12 Playwright tests (need stack+web)
npm run loadtest          # k6 surge test
```

GitHub Actions(`.github/workflows/`)在每個 PR / push 跑全套 + CodeQL SAST。

## 觀測

```bash
docker compose --profile observability up -d
```

開:
- `http://localhost:9090` Prometheus
- `http://localhost:3000` Grafana(admin/admin,自動載入 `nc-safety API` dashboard)
- `http://localhost:4100/metrics` 原始 Prometheus 指標

## 目錄結構

```
.
├── apps/
│   ├── api/      # Fastify (auth + events 回報/stats + streams SSE + admin + employee CRUD)
│   ├── worker/   # BullMQ consumer(report.new + reminder.scan)
│   └── web/      # React PWA (Vite + i18next, 多語見 src/languages.ts)
├── packages/
│   └── db/       # Prisma schema + client + seed
├── deploy/
│   ├── k8s/             # k8s manifests + HPA
│   ├── cloud-run/       # Cloud Run guide
│   └── observability/   # Prometheus + Grafana config & dashboards
├── .github/
│   ├── workflows/       # CI (lint+tsc+test+audit) + CodeQL
│   └── dependabot.yml   # weekly npm + actions
├── docker-compose.yml   # postgres + redis + (--profile observability) prom + grafana
└── 架構設計-v2.md
```
