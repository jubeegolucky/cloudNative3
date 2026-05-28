# K8s Manifests

## Apply order

```bash
kubectl apply -f namespace.yaml
kubectl apply -f secret.yaml
kubectl apply -f postgres.yaml
kubectl apply -f redis.yaml
kubectl apply -f api.yaml
kubectl apply -f worker.yaml
kubectl apply -f web.yaml

# Run migration once (as a one-off job or kubectl exec)
kubectl -n nc-safety exec -it nc-postgres-0 -- \
  psql -U nc -d native_cloud -c '\dt'
```

## Components

| File | What |
|---|---|
| `namespace.yaml` | `nc-safety` namespace |
| `secret.yaml` | DB/Redis URLs + JWT secret (dev only — use Secret Manager in prod) |
| `postgres.yaml` | StatefulSet + PVC (demo only — prod: Cloud SQL) |
| `redis.yaml` | Deployment + Service (demo only — prod: Memorystore + Sentinel) |
| `api.yaml` | Deployment (2+) + Service + HPA (2→50 on CPU 60%) |
| `worker.yaml` | Deployment (2+) + HPA (2→20 on CPU 70%) |
| `web.yaml` | nginx Deployment + Service + Ingress |

## Reliability features baked in

- **Rolling update** with `maxUnavailable: 0` → zero downtime
- **Readiness probe** (`/readyz`) gates new pods before traffic
- **Liveness probe** (`/healthz`) triggers auto-restart
- **preStop hook** sleeps 5–10s so in-flight requests drain
- **topologySpreadConstraints** spreads API pods across AZs → no single-zone failure
- **HPA** auto-scales API (CPU>60%) and Worker (CPU>70%)

## Legacy files

`deployment.yaml`, `service.yaml`, `hpa.yaml` — the original static-nginx demo. Kept for reference; the new per-service files above replace them for the real app.
