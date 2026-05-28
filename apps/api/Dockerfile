# Multi-stage: build → prune → runtime
FROM node:22-slim AS builder
RUN apt-get update && apt-get install -y --no-install-recommends \
    openssl ca-certificates python3 make g++ && rm -rf /var/lib/apt/lists/*
WORKDIR /app

# Copy workspace manifests first for better layer caching
COPY package.json package-lock.json tsconfig.base.json ./
COPY packages/db/package.json packages/db/
COPY apps/api/package.json apps/api/
COPY apps/worker/package.json apps/worker/
COPY apps/web/package.json apps/web/

RUN npm ci --ignore-scripts
# Compile bcrypt native addon (skipped by --ignore-scripts above)
RUN npm rebuild bcrypt --build-from-source || npm rebuild bcrypt

# Copy source
COPY packages/db packages/db
COPY apps/api apps/api

# Generate Prisma client + compile TS
RUN npx -w @nc/db prisma generate
RUN npm -w @nc/api run build
RUN npm -w @nc/db run build
RUN node -e "const fs=require('fs'); const p='packages/db/package.json'; const json=JSON.parse(fs.readFileSync(p,'utf8')); json.main='dist/index.js'; fs.writeFileSync(p, JSON.stringify(json, null, 2)+'\\n');"

# ---- runtime image ----
FROM node:22-slim AS runtime
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app
ENV NODE_ENV=production

# Only copy what's needed
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/packages/db ./packages/db
COPY --from=builder /app/apps/api/dist ./apps/api/dist
COPY --from=builder /app/apps/api/package.json ./apps/api/package.json

EXPOSE 4100
USER node
CMD ["node", "apps/api/dist/index.js"]
