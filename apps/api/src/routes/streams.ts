import type { FastifyInstance } from "fastify";
import { redisConnection } from "../queue.js";

export async function streamRoutes(app: FastifyInstance) {
  const sseAuth = async (req: any, reply: any) => {
    const qs = (req.query as { token?: string }) ?? {};
    if (qs.token && !req.headers.authorization) {
      req.headers.authorization = `Bearer ${qs.token}`;
    }
    try {
      await req.jwtVerify();
    } catch {
      return reply.code(401).send({ error: "unauthorized" });
    }
  };

  app.get("/streams/stats", { preHandler: [sseAuth] }, async (req, reply) => {
    reply.raw.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    });
    reply.raw.write(`: connected\n\n`);

    const sub = redisConnection.duplicate();
    await sub.subscribe("stats.updated");
    sub.on("message", (_chan: string, msg: string) => {
      reply.raw.write(`event: stats\ndata: ${msg}\n\n`);
    });

    const ping = setInterval(() => reply.raw.write(`: ping\n\n`), 15000);

    req.raw.on("close", () => {
      clearInterval(ping);
      sub.disconnect();
    });
  });
}
