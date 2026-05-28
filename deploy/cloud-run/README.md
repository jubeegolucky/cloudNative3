# Phase 1 部署:Cloud Run(免費額度足夠 500 人 demo)

> 最便宜、最快上線的路徑。跑架構文件的 **Phase 1**。
> 總成本預估:月 < $5 USD(Cloud Run 每月 180 萬請求免費、Cloud SQL f1-micro $7/月)

## 前置

```bash
# 1. 安裝 gcloud: https://cloud.google.com/sdk/docs/install
# 2. 建立 GCP 專案
gcloud projects create native-cloud-demo --name="Native Cloud Demo"
gcloud config set project native-cloud-demo

# 3. 開 billing (必要,不然用不了 Cloud SQL) — 需要在 GCP Console 操作
# https://console.cloud.google.com/billing

# 4. 啟用 API
gcloud services enable \
  run.googleapis.com \
  artifactregistry.googleapis.com \
  sqladmin.googleapis.com \
  redis.googleapis.com \
  secretmanager.googleapis.com \
  cloudbuild.googleapis.com
```

## 1. 建立 Artifact Registry

```bash
REGION=asia-east1
gcloud artifacts repositories create nc-images \
  --repository-format=docker \
  --location=$REGION

gcloud auth configure-docker ${REGION}-docker.pkg.dev
```

## 2. 建立 Cloud SQL(Postgres)

```bash
gcloud sql instances create nc-postgres \
  --database-version=POSTGRES_16 \
  --tier=db-f1-micro \
  --region=$REGION \
  --root-password=$(openssl rand -base64 24 | tr -d /+)

gcloud sql databases create native_cloud --instance=nc-postgres
gcloud sql users create nc --instance=nc-postgres --password=<GEN_PASSWORD>

# Get connection name
gcloud sql instances describe nc-postgres --format='value(connectionName)'
# e.g. native-cloud-demo:asia-east1:nc-postgres
```

## 3. 建立 Memorystore Redis (or skip Redis for smallest demo)

```bash
gcloud redis instances create nc-redis \
  --size=1 --region=$REGION --redis-version=redis_7_0
```

## 4. 存 secrets

```bash
echo -n "postgresql://nc:PASS@/native_cloud?host=/cloudsql/CONNECTION_NAME" \
  | gcloud secrets create DATABASE_URL --data-file=-

echo -n "redis://10.x.x.x:6379" | gcloud secrets create REDIS_URL --data-file=-

openssl rand -base64 48 | gcloud secrets create JWT_SECRET --data-file=-
```

## 5. 建 image 並推到 Artifact Registry

```bash
PROJECT=native-cloud-demo
REGION=asia-east1
REG=${REGION}-docker.pkg.dev/${PROJECT}/nc-images

# Build + push (Cloud Build)
gcloud builds submit --tag $REG/nc-api:v1    -f apps/api/Dockerfile    .
gcloud builds submit --tag $REG/nc-worker:v1 -f apps/worker/Dockerfile .
gcloud builds submit --tag $REG/nc-web:v1    -f apps/web/Dockerfile    .

# — or build locally then push —
docker build -f apps/api/Dockerfile    -t $REG/nc-api:v1    .
docker build -f apps/worker/Dockerfile -t $REG/nc-worker:v1 .
docker build -f apps/web/Dockerfile    -t $REG/nc-web:v1    .
docker push $REG/nc-api:v1
docker push $REG/nc-worker:v1
docker push $REG/nc-web:v1
```

## 6. 跑 migration(一次性)

```bash
gcloud run jobs create nc-migrate \
  --image $REG/nc-api:v1 \
  --region $REGION \
  --set-cloudsql-instances CONNECTION_NAME \
  --set-secrets DATABASE_URL=DATABASE_URL:latest \
  --command node --args packages/db/node_modules/.bin/prisma,migrate,deploy

gcloud run jobs execute nc-migrate --region $REGION --wait
```

## 7. 部署服務

```bash
# API
gcloud run deploy nc-api \
  --image $REG/nc-api:v1 \
  --region $REGION \
  --allow-unauthenticated \
  --port 4100 \
  --cpu 1 --memory 512Mi \
  --min-instances 1 --max-instances 10 \
  --set-cloudsql-instances CONNECTION_NAME \
  --set-secrets DATABASE_URL=DATABASE_URL:latest,REDIS_URL=REDIS_URL:latest,JWT_SECRET=JWT_SECRET:latest \
  --set-env-vars NODE_ENV=production,CORS_ORIGINS=https://nc-web-xxx.run.app

# Worker — Cloud Run only runs on HTTP, so for worker use Cloud Run Jobs or GKE
# Minimum viable: run worker as a long-lived Cloud Run service with min-instances=1
gcloud run deploy nc-worker \
  --image $REG/nc-worker:v1 \
  --region $REGION \
  --no-allow-unauthenticated \
  --port 8080 \
  --min-instances 1 --max-instances 5 \
  --set-cloudsql-instances CONNECTION_NAME \
  --set-secrets DATABASE_URL=DATABASE_URL:latest,REDIS_URL=REDIS_URL:latest \
  --set-env-vars NODE_ENV=production

# Web
gcloud run deploy nc-web \
  --image $REG/nc-web:v1 \
  --region $REGION \
  --allow-unauthenticated \
  --port 8080 \
  --min-instances 0 --max-instances 20
```

## 8. 取得網址

```bash
gcloud run services describe nc-web --region $REGION --format='value(status.url)'
```

## Zero-downtime deploy

Cloud Run 本身就是 blue/green — 新 revision 先開,100% 流量才切過去,完全符合 zero downtime 要求。
