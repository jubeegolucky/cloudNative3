# 壓測 (k6)

驗證架構的核心承諾:**災害發生時 `POST /events/:id/reports` 必須頂得住突發流量**,因為它只做 JWT 驗證 + 丟佇列,不寫 DB。

## 前置

1. 啟動 prod 堆疊:
   ```bash
   docker-compose -f docker-compose.prod.yml up -d
   ```
2. 確定 seed 已跑(有 `Demo Earthquake` 事件):
   ```bash
   docker-compose -f docker-compose.prod.yml exec nc-api \
     sh -c 'cd packages/db && npx tsx prisma/seed.ts'
   ```

## 執行

### 方式 A:本機安裝 k6

```bash
# Ubuntu
sudo gpg -k && sudo gpg --no-default-keyring --keyring /usr/share/keyrings/k6-archive-keyring.gpg \
  --keyserver hkp://keyserver.ubuntu.com:80 --recv-keys C5AD17C747E3415A3642D57D77C6C491D6AC1D69
echo "deb [signed-by=/usr/share/keyrings/k6-archive-keyring.gpg] https://dl.k6.io/deb stable main" \
  | sudo tee /etc/apt/sources.list.d/k6.list
sudo apt update && sudo apt install k6

# Run
k6 run -e API=http://localhost:8080/api -e USERS=500 -e DURATION=30s loadtest/report-surge.js
```

### 方式 B:Docker (零安裝)

```bash
docker run --rm --network host -i \
  -v "$PWD/loadtest:/scripts" \
  grafana/k6 run \
    -e API=http://localhost:8080/api \
    -e USERS=500 -e DURATION=30s \
    /scripts/report-surge.js
```

## 預期結果(驗收標準)

```
✓ report 202
✓ accepted=true
✓ checks................: 99.9%
✓ report_latency........: p(95)<200ms  p(99)<500ms
✗ http_req_failed{endpoint:report}: <1%
```

- **p95 < 200ms**: 就算 500 個 VU 同時跑,回報 API 因為不碰 DB 所以穩定快。
- **reports_accepted ≈ USERS × 10**: 每個 VU 打 10 次。Worker 在背景慢慢 upsert,前端使用者不會感覺到延遲。

## 如果 p95 爆了

先確認:
1. `docker stats nc-api` CPU 是不是 100%?是的話水平擴容(k8s HPA 會自動做)
2. Worker queue depth 上升但 DB 撐得住嗎?`docker exec nc-redis redis-cli LLEN bull:report.new:wait`
3. JWT 驗證變慢?bcrypt 只在 login 時跑,回報請求只是 verify JWS 簽章,應該 < 1ms

## 後續可以加的劇本

- `login-storm.js` — 每個使用者重新登入(bcrypt 才是真正昂貴的部分)
- `dashboard-pressure.js` — 主管狂按 F5 時 dashboard 的效能
- `worker-backlog.js` — 塞爆 queue 看 Worker 幾秒內排空
