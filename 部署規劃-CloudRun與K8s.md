# 部署規劃 — Cloud Run + Minikube 雙軌策略

> 天災員工安全確認系統 — 部署技術選型與說明文件
> 對應課程：雲原生 / Cloud Native

---

## 一、為什麼要部署？

雲原生課程的核心是「**容器化 + 自動化 + 可擴縮**」。光寫架構文件不夠，要實際把系統跑在雲端 / K8s 上，才能體現對 12-Factor App、容器、編排的理解。

我們的策略是 **雙軌並行**：
1. **Cloud Run**：給 mentor 一個公開網址，隨時點開就能玩 demo
2. **本地 Minikube**：現場展示 K8s YAML 與 HPA 自動擴縮

---

## 二、名詞通俗解釋

### 容器（Container）
把整個 app 連同 OS 套件、設定一起打包成一個「貨櫃」。
電腦只要有 Docker 就能跑，徹底解決「在我電腦上會動但你那邊不會」的問題。

### Kubernetes（K8s）
管很多貨櫃的「**碼頭管理員**」。
- 決定哪台機器跑哪個貨櫃
- 哪個貨櫃壞了自動重開
- 流量大就自動多開幾個
- 流量小就自動關掉省錢

### Cloud Run
Google 的 **serverless 容器服務**。
- 你給它一個容器，它幫你跑
- 自動擴縮（流量大長 100 個、沒人用縮到 0）
- **底層其實就是 Google 包好的 K8s（Knative 專案）**
- 等於「不用懂 K8s 就能享受 K8s 的好處」
- **每月 200 萬請求免費**，作業期間穩跑不收錢

### Minikube
在自己筆電上跑一個迷你 K8s 叢集。
- 學習、測試用
- 完全免費
- 跑出來的 YAML 跟雲端 K8s 99% 相容

---

## 三、為什麼選 Cloud Run 而不是別的

| 方案 | 優點 | 缺點 | 結論 |
|------|------|------|------|
| **Cloud Run** | 免費額度大、底層是 K8s、一行指令部署 | 綁 GCP | ✅ **採用** |
| Vercel | 部署最簡單 | 純前端導向，無容器概念 | ❌ 不夠雲原生味 |
| GKE / EKS | 真實 K8s | Control plane 月費 $74 起，容易扣爆 | ❌ MVP 階段不適合 |
| Fly.io / Render | 也是容器 serverless | 免費額度被砍、有些要綁卡 | ❌ |
| Oracle OKE | Control plane 免費 | 帳號常被風控、門檻高 | ❌ |

**Cloud Run 是「免費又能學到 K8s 概念」的最佳平衡。**

---

## 四、雙軌部署架構

```
                    ┌──────────────────────┐
                    │   demo.html (前端)   │
                    └──────────┬───────────┘
                               │
                ┌──────────────┴──────────────┐
                │                             │
                ▼                             ▼
        ┌────────────────┐          ┌──────────────────┐
        │  Cloud Run     │          │  本地 Minikube    │
        │  (公開網址)     │          │  (現場 K8s demo)  │
        └────────────────┘          └──────────────────┘
                │                             │
                │                             │
                ▼                             ▼
        mentor 點開玩 demo            現場展示 HPA 自動擴縮
        對應 Phase 1 Serverless       對應 Phase 2 微服務
```

---

## 五、雲原生成熟度演進論述

這套設計直接對應課程的 cloud native 演進路徑：

| 階段 | 部署方案 | 對應課程概念 |
|------|---------|-------------|
| **MVP** | Cloud Run（serverless 容器） | 容器化、12-Factor、自動擴縮 |
| **Phase 2** | GKE Autopilot（managed K8s） | 微服務、Service Mesh、HPA |
| **Phase 3** | 自管 K8s + 多區域 | 多叢集編排、災備、Service Mesh |

**金句**：
> 我們不是不會用 K8s，是**選擇在對的階段用 K8s**。
> MVP 用 Cloud Run 是因為它本來就是 K8s 衍生的 serverless 服務，享受好處又不付運維成本；
> 等流量起來，遷移到 GKE 幾乎沒有改動，因為容器和 12-Factor 設計從第一天就準備好了。

---

## 六、已準備的檔案清單

`deploy/` 資料夾：

| 檔案 | 用途 | 對應概念 |
|------|------|----------|
| `Dockerfile` | nginx 容器化 demo.html | 容器化 |
| `nginx.conf` | 含 `/healthz` 健康檢查 | Liveness probe |
| `.dockerignore` | 排除非必要檔案 | Build 最佳化 |
| `k8s/deployment.yaml` | Pod 規格、資源限制、健康檢查 | 12-Factor #6 Processes、#9 Disposability |
| `k8s/service.yaml` | 對外連線埠（NodePort 30080） | 12-Factor #7 Port Binding |
| `k8s/hpa.yaml` | CPU > 50% 自動擴縮，2~10 pods | 12-Factor #8 Concurrency |
| `README.md` | 兩種部署的完整步驟 | 文件 |

---

## 七、部署步驟摘要

### A. Cloud Run（5 分鐘上線）

```bash
gcloud auth login
gcloud config set project <your-project-id>
cp demo.html deploy/demo.html
cd deploy
gcloud run deploy safety-demo \
  --source . \
  --region asia-east1 \
  --allow-unauthenticated \
  --port 8080
```
→ 拿到 `https://safety-demo-xxx.a.run.app`

### B. 本地 Minikube（現場 K8s demo）

```bash
minikube start --driver=docker
eval $(minikube docker-env)
cp demo.html deploy/demo.html
cd deploy
docker build -t safety-demo:latest .
kubectl apply -f k8s/
minikube addons enable metrics-server
minikube service safety-demo
```

### C. 現場展示 HPA 自動擴縮

```bash
# 監看
kubectl get hpa safety-demo -w
kubectl get pods -l app=safety-demo -w

# 壓測
hey -z 2m -c 50 http://$(minikube ip):30080/

# 30 秒內 pod 從 2 → 5 → 10
# 停止後 2 分鐘慢慢縮回 2
```

---

## 八、給報告 / 會議的標準說法

**Q：為什麼不直接用 K8s？**
A：MVP 階段優先驗證業務功能，Cloud Run 就是 Google 包好的 K8s（Knative），讓我們在不付運維成本的情況下享受容器、自動擴縮、健康檢查所有 K8s 功能。流量穩定後遷移到 GKE 幾乎無痛，因為容器和 12-Factor 設計從第一天就準備好了。

**Q：為什麼要本地 Minikube？**
A：為了驗證我們真的會寫 K8s YAML、理解 HPA、Probe 這些核心概念。現場可以實際展示壓測時 pod 自動從 2 個擴到 10 個，這是 Cloud Run 抽象掉看不到的部分。

**Q：怎麼體現 12-Factor？**
A：Dockerfile 對應 Build/Release/Run（#5）；nginx 自己 listen port 對應 Port Binding（#7）；HPA 多副本對應 Concurrency（#8）；健康檢查 + 優雅關閉對應 Disposability（#9）；環境變數注入對應 Config（#3）。

---

## 九、Todo

- [ ] 本地測試 `docker build` 跑得起來
- [ ] 本地測試 Minikube + HPA 壓測
- [ ] 申請 GCP 帳號、開 Cloud Run 並拿到公開網址
- [ ] 把網址加進報告封面
- [ ] mentor 會議前演練一次現場 demo 流程
