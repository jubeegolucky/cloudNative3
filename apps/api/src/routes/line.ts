import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { prisma } from "@nc/db";
import { env } from "../env.js";
import { replyLineText, verifyLineSignature } from "../lib/line.js";

const lineWebhookSchema = z
  .object({
    events: z
      .array(
        z
          .object({
            type: z.string(),
            replyToken: z.string().optional(),
            source: z
              .object({
                type: z.string().optional(),
                userId: z.string().optional(),
              })
              .passthrough()
              .optional(),
            message: z
              .object({
                type: z.string().optional(),
                text: z.string().optional(),
              })
              .passthrough()
              .optional(),
          })
          .passthrough(),
      )
      .default([]),
  })
  .passthrough();

function extractBindingEmail(text: string | undefined): string | null {
  if (!text) return null;
  const trimmed = text.trim();
  const firstSpace = trimmed.indexOf(" ");
  if (firstSpace <= 0) return null;
  const command = trimmed.slice(0, firstSpace).toLowerCase();
  if (!["綁定", "绑定", "bind"].includes(command)) return null;
  const email = trimmed
    .slice(firstSpace + 1)
    .trim()
    .toLowerCase();
  if (!email || email.includes(" ") || !email.includes("@")) return null;
  return email;
}

async function safeReply(app: FastifyInstance, replyToken: string | undefined, text: string) {
  if (!replyToken) return;
  try {
    await replyLineText(replyToken, text);
  } catch (err) {
    app.log.warn({ err }, "line webhook reply failed");
  }
}

export async function lineRoutes(app: FastifyInstance) {
  app.post("/line/webhook", async (req, reply) => {
    if (!env.LINE_WEBHOOK_ENABLED) {
      return reply.code(503).send({ error: "line_webhook_disabled" });
    }
    const rawBody = req.rawBody;
    if (!rawBody || !verifyLineSignature(rawBody, req.headers["x-line-signature"])) {
      return reply.code(401).send({ error: "invalid_line_signature" });
    }

    const parsed = lineWebhookSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: "invalid_body", details: parsed.error.flatten() });
    }

    let bound = 0;
    for (const event of parsed.data.events) {
      const lineUserId = event.source?.userId;
      if (!lineUserId) continue;

      if (event.type === "follow") {
        await safeReply(
          app,
          event.replyToken,
          "已加入 NC Safety。請傳「綁定 你的公司信箱」完成 LINE 推播綁定，例如：綁定 be1@demo.local",
        );
        continue;
      }

      if (event.message?.type !== "text") continue;
      const email = extractBindingEmail(event.message.text);
      if (!email) {
        await safeReply(
          app,
          event.replyToken,
          "請傳「綁定 你的公司信箱」完成綁定，例如：綁定 be1@demo.local",
        );
        continue;
      }

      const employee = await prisma.employee.findUnique({
        where: { email },
        select: { id: true, name: true, email: true, active: true },
      });
      if (!employee || !employee.active) {
        await safeReply(app, event.replyToken, `找不到可綁定的員工帳號：${email}`);
        continue;
      }

      const existing = await prisma.employee.findUnique({
        where: { lineUserId },
        select: { id: true, email: true },
      });
      if (existing && existing.id !== employee.id) {
        await safeReply(app, event.replyToken, `這個 LINE 已綁定 ${existing.email}`);
        continue;
      }

      await prisma.employee.update({
        where: { id: employee.id },
        data: { lineUserId },
      });
      bound++;
      await prisma.auditLog.create({
        data: {
          actorId: employee.id,
          action: "line.bind",
          target: employee.id,
          metadata: { email: employee.email, source: "line_webhook" },
        },
      });
      await safeReply(app, event.replyToken, `${employee.name} 已完成 LINE 推播綁定。`);
    }

    return { ok: true, events: parsed.data.events.length, bound };
  });
}
