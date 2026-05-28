import { createHmac, timingSafeEqual } from "node:crypto";
import { env } from "../env.js";

const LINE_API_BASE = "https://api.line.me/v2/bot";

export class LineApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly requestId: string | null,
    public readonly details: unknown,
  ) {
    super(message);
    this.name = "LineApiError";
  }
}

export function isLineConfigured(): boolean {
  return Boolean(env.LINE_CHANNEL_SECRET && env.LINE_CHANNEL_ACCESS_TOKEN);
}

export function verifyLineSignature(
  rawBody: Buffer,
  signatureHeader: string | string[] | undefined,
): boolean {
  if (!env.LINE_CHANNEL_SECRET) return false;
  const signature = Array.isArray(signatureHeader) ? signatureHeader[0] : signatureHeader;
  if (!signature) return false;

  const expected = createHmac("sha256", env.LINE_CHANNEL_SECRET).update(rawBody).digest("base64");
  const expectedBuffer = Buffer.from(expected);
  const actualBuffer = Buffer.from(signature);
  return (
    expectedBuffer.length === actualBuffer.length && timingSafeEqual(expectedBuffer, actualBuffer)
  );
}

async function linePost(path: string, body: unknown): Promise<{ requestId: string | null }> {
  if (!isLineConfigured()) {
    throw new LineApiError("LINE is not configured", 503, null, { error: "line_not_configured" });
  }

  const res = await fetch(`${LINE_API_BASE}${path}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${env.LINE_CHANNEL_ACCESS_TOKEN}`,
    },
    body: JSON.stringify(body),
  });
  const requestId = res.headers.get("x-line-request-id");
  const text = await res.text();
  const details = text ? safeJson(text) : null;

  if (!res.ok) {
    const message =
      details && typeof details === "object" && "message" in details
        ? String((details as { message?: unknown }).message)
        : `LINE API request failed (${res.status})`;
    throw new LineApiError(message, res.status, requestId, details);
  }

  return { requestId };
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

export async function pushLineText(
  to: string,
  text: string,
): Promise<{ requestId: string | null }> {
  return linePost("/message/push", {
    to,
    messages: [{ type: "text", text }],
  });
}

export async function replyLineText(
  replyToken: string,
  text: string,
): Promise<{ requestId: string | null }> {
  return linePost("/message/reply", {
    replyToken,
    messages: [{ type: "text", text }],
  });
}
