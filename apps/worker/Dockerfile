FROM node:22-slim AS builder
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app

COPY package.json package-lock.json tsconfig.base.json ./
COPY packages/db/package.json packages/db/
COPY apps/api/package.json apps/api/
COPY apps/worker/package.json apps/worker/
COPY apps/web/package.json apps/web/

RUN npm ci --ignore-scripts

COPY packages/db packages/db
COPY apps/worker apps/worker

RUN npx -w @nc/db prisma generate
RUN npm -w @nc/worker run build
RUN npm -w @nc/db run build
RUN node -e "const fs=require('fs'); const p='packages/db/package.json'; const json=JSON.parse(fs.readFileSync(p,'utf8')); json.main='dist/index.js'; fs.writeFileSync(p, JSON.stringify(json, null, 2)+'\\n');"

FROM node:22-slim AS runtime
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*
WORKDIR /app
ENV NODE_ENV=production

COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/packages/db ./packages/db
COPY --from=builder /app/apps/worker/dist ./apps/worker/dist
COPY --from=builder /app/apps/worker/package.json ./apps/worker/package.json

USER node
CMD ["node", "apps/worker/dist/index.js"]
