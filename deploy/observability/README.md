# Observability(本地 Prometheus + Grafana)

對應 PDF 評分項「**穩定性監控、告警、監控指標定義收集分析**(10%)」。

## 啟動

```bash
# 起 postgres + redis + prometheus + grafana
docker compose --profile observability up -d

# 跑 API(它本身曝露 /metrics)
npm run dev:api
```

## 開瀏覽器

| 服務 | 網址 | 帳號 |
|---|---|---|
| Prometheus | http://localhost:9090 | — |
| Grafana | http://localhost:3000 | admin / admin(或匿名 Viewer)|
| API `/metrics` 原始輸出 | http://localhost:4100/metrics | — |

Grafana 啟動後會自動載入 `nc-safety API` Dashboard,有 4 個面板:

1. HTTP request rate per route(req/s)
2. p95 latency per route(seconds)
3. Error rate(4xx + 5xx)
4. Process resident memory

## 採集的指標來源

API 用 `fastify-metrics` 套件,在 `app.register(metricsPlugin, { endpoint: "/metrics", routeMetrics: { enabled: true } })` 處掛載。會曝露:

- 全部 Node `process_*` / `nodejs_*` runtime 指標(via `prom-client` 預設 collector)
- `http_request_duration_seconds_*`(histogram with route + status_code labels)— 給 RPS / latency / error rate 用

## 告警(stretch goal)

`prometheus.yml` 可加 `rule_files:` 引一個 `alerts.yml`,例如:
```yaml
groups:
  - name: nc-api
    rules:
      - alert: HighErrorRate
        expr: sum(rate(http_request_duration_seconds_count{status_code=~"5.."}[5m])) > 1
        for: 2m
        labels: { severity: page }
```
本作業範圍只交代規則樣板,不啟動 Alertmanager(額外一個容器)。

## Prod / Oracle 部署

`prometheus.yml` 的 target `host.docker.internal:4100` 是「Prometheus 容器去打 Host 上的 API」。

到 Oracle Cloud 那種 docker compose 同網路裡跑時,改成 `nc-api:4100` 即可(同網路內 service 名稱就是 hostname)。
