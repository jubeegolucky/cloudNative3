#!/usr/bin/env bash
# Phase 2 部署:GKE Autopilot(架構文件的 demo 版)
# 用法: ./deploy-gke.sh <PROJECT_ID> [REGION=asia-east1]
set -euo pipefail

PROJECT=${1:?usage: $0 <PROJECT_ID> [REGION]}
REGION=${2:-asia-east1}
CLUSTER=nc-autopilot
REG=${REGION}-docker.pkg.dev/${PROJECT}/nc-images

echo "==> [1/6] enable services"
gcloud services enable \
  container.googleapis.com \
  artifactregistry.googleapis.com \
  --project "$PROJECT"

echo "==> [2/6] create GKE Autopilot cluster (takes ~5 min)"
gcloud container clusters create-auto "$CLUSTER" \
  --region "$REGION" \
  --project "$PROJECT" || true

gcloud container clusters get-credentials "$CLUSTER" \
  --region "$REGION" --project "$PROJECT"

echo "==> [3/6] create Artifact Registry repo + auth"
gcloud artifacts repositories create nc-images \
  --repository-format=docker --location="$REGION" \
  --project "$PROJECT" || true
gcloud auth configure-docker "${REGION}-docker.pkg.dev" --quiet

echo "==> [4/6] build & push images"
cd "$(dirname "$0")/../.."
docker build -f apps/api/Dockerfile    -t "$REG/nc-api:v1"    .
docker build -f apps/worker/Dockerfile -t "$REG/nc-worker:v1" .
docker build -f apps/web/Dockerfile    -t "$REG/nc-web:v1"    .
docker push "$REG/nc-api:v1"
docker push "$REG/nc-worker:v1"
docker push "$REG/nc-web:v1"

echo "==> [5/6] substitute image names in manifests and apply"
TMP=$(mktemp -d)
for f in namespace secret postgres redis api worker web; do
  sed \
    -e "s|nc-api:latest|${REG}/nc-api:v1|" \
    -e "s|nc-worker:latest|${REG}/nc-worker:v1|" \
    -e "s|nc-web:latest|${REG}/nc-web:v1|" \
    -e "s|imagePullPolicy: IfNotPresent|imagePullPolicy: Always|" \
    "deploy/k8s/$f.yaml" > "$TMP/$f.yaml"
done
kubectl apply -f "$TMP/namespace.yaml"
kubectl apply -f "$TMP/secret.yaml"
kubectl apply -f "$TMP/postgres.yaml"
kubectl apply -f "$TMP/redis.yaml"
kubectl apply -f "$TMP/api.yaml"
kubectl apply -f "$TMP/worker.yaml"
kubectl apply -f "$TMP/web.yaml"
rm -rf "$TMP"

echo "==> [6/6] run DB migrate"
kubectl -n nc-safety wait --for=condition=ready pod -l app=nc-postgres --timeout=180s
kubectl -n nc-safety run nc-migrate --rm -i --restart=Never \
  --image="$REG/nc-api:v1" \
  --env="DATABASE_URL=postgresql://nc:ncpass@nc-postgres:5432/native_cloud?schema=public" \
  --command -- npx prisma migrate deploy --schema=packages/db/prisma/schema.prisma

echo "==> done. Watch rollout:"
echo "   kubectl -n nc-safety get pods -w"
echo "==> get web URL (Ingress takes a minute to get IP):"
echo "   kubectl -n nc-safety get ingress nc-ingress"
