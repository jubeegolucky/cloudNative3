import Fastify from "fastify";
import cors from "@fastify/cors";
import jwt from "@fastify/jwt";
import sensible from "@fastify/sensible";
import { PassThrough } from "node:stream";
// fastify-metrics exports as CommonJS; pick the named/default export at runtime.
import metricsPluginModule from "fastify-metrics";
const metricsPlugin = (metricsPluginModule as { default?: unknown }).default ?? metricsPluginModule;
import { prisma } from "@nc/db";
import { env } from "./env.js";
import { authRoutes } from "./routes/auth.js";
import { eventRoutes } from "./routes/events.js";
import { streamRoutes } from "./routes/streams.js";
import { adminRoutes } from "./routes/admin.js";
import { lineRoutes } from "./routes/line.js";
import { configureReminderSchedule, redisConnection } from "./queue.js";

const app = Fastify({
  logger: {
    transport: env.NODE_ENV === "development" ? { target: "pino-pretty" } : undefined,
  },
});

declare module "fastify" {
  interface FastifyInstance {
    authenticate: (req: any, reply: any) => Promise<void>;
  }
  interface FastifyRequest {
    rawBody?: Buffer;
  }
}

function captureLineWebhookRawBody(payload: NodeJS.ReadableStream, req: { rawBody?: Buffer }) {
  const tee = new PassThrough() as PassThrough & { receivedEncodedLength?: number };
  const chunks: Buffer[] = [];
  let receivedEncodedLength = 0;

  payload.on("data", (chunk: Buffer | string) => {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    chunks.push(buffer);
    receivedEncodedLength += buffer.length;
    tee.receivedEncodedLength = receivedEncodedLength;
  });
  payload.on("end", () => {
    req.rawBody = Buffer.concat(chunks);
  });
  payload.pipe(tee);
  return tee;
}

async function main() {
  await app.register(cors, { origin: env.CORS_ORIGINS, credentials: true });
  await app.register(sensible);
  await app.register(jwt, { secret: env.JWT_SECRET });
  await app.register(metricsPlugin as never, {
    endpoint: "/metrics",
    routeMetrics: { enabled: true },
  });

  app.decorate("authenticate", async (req: any, reply: any) => {
    try {
      await req.jwtVerify();
    } catch {
      return reply.code(401).send({ error: "unauthorized" });
    }
  });

  app.addHook("preParsing", async (req, _reply, payload) => {
    if (req.url !== "/line/webhook") return payload;
    return captureLineWebhookRawBody(payload, req);
  });

  // Health probes (for k8s)
  app.get("/healthz", async () => ({ ok: true }));
  // /readyz pings DB + Redis so it fails (503) when downstream deps are unreachable.
  app.get("/readyz", async (_req, reply) => {
    try {
      await prisma.$queryRaw`SELECT 1`;
    } catch (err) {
      app.log.error({ err }, "readyz: db ping failed");
      return reply.code(503).send({ ok: false, deps: { db: "down" } });
    }
    try {
      const pong = await redisConnection.ping();
      if (pong !== "PONG") throw new Error(`unexpected reply: ${pong}`);
    } catch (err) {
      app.log.error({ err }, "readyz: redis ping failed");
      return reply.code(503).send({ ok: false, deps: { redis: "down" } });
    }
    return { ok: true, deps: { db: "up", redis: "up" } };
  });

  await app.register(authRoutes);
  await app.register(eventRoutes);
  await app.register(streamRoutes);
  await app.register(adminRoutes);
  await app.register(lineRoutes);

  await app.listen({ port: env.PORT, host: "0.0.0.0" });
  app.log.info(`API listening on :${env.PORT}`);

  try {
    const schedule = await configureReminderSchedule(
      env.REMINDER_SCHEDULE_ENABLED,
      env.REMINDER_INTERVAL_MS,
    );
    if (schedule.enabled) {
      app.log.info(
        {
          intervalMs: env.REMINDER_INTERVAL_MS,
          jobId: schedule.jobId,
          repeatablesCleared: schedule.repeatablesCleared,
        },
        "reminder schedule registered",
      );
    } else {
      app.log.info(
        { repeatablesCleared: schedule.repeatablesCleared },
        "reminder schedule disabled; repeatables cleared",
      );
    }
  } catch (err) {
    app.log.error({ err }, "failed to configure reminder schedule");
  }
}

main().catch((e) => {
  app.log.error(e);
  process.exit(1);
});
