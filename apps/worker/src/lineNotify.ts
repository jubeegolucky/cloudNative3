import pino from "pino";

const log = pino({
  transport: process.env.NODE_ENV === "production" ? undefined : { target: "pino-pretty" },
});

/**
 * LINE Messaging API push.
 *
 * Why aggregate, not per-employee?
 *   LINE free tier = 200 push messages / month / channel.
 *   24 unreported employees × 12 scans/hr = 288/hr → quota dies in <1hr.
 *   One summary message per scan = 288 messages/day max → quota lasts ~17h.
 *   For demo this is fine; flip LINE_NOTIFY_ENABLED off when not demoing.
 */
export type ReminderSummary = {
  eventsScanned: number;
  totalUnreported: number;
  employeesNotified: number;
  managersNotified: number;
  topEvents: Array<{ title: string; unreported: number }>;
};

const TOKEN = process.env.LINE_CHANNEL_TOKEN;
const TO_USER_ID = process.env.LINE_NOTIFY_TO_USER_ID;
const ENABLED = process.env.LINE_NOTIFY_ENABLED === "true";
// eslint-disable-next-line sonarjs/no-clear-text-protocols -- LB doesn't have HTTPS yet (homework demo)
const DASHBOARD_URL = process.env.LINE_NOTIFY_DASHBOARD_URL ?? "http://161.33.203.246";

export async function pushReminderSummary(summary: ReminderSummary): Promise<void> {
  if (!ENABLED) return;
  if (!TOKEN || !TO_USER_ID) {
    log.warn("LINE push enabled but LINE_CHANNEL_TOKEN or LINE_NOTIFY_TO_USER_ID missing");
    return;
  }
  if (summary.totalUnreported === 0) return; // No unreported = nothing to nag about

  const topEventsText = summary.topEvents
    .slice(0, 3)
    .map((e, i) => `${i + 1}. ${e.title} (${e.unreported} 人未回報)`)
    .join("\n");

  const text = [
    "🚨 nc-safety 災害提醒",
    "",
    `掃描了 ${summary.eventsScanned} 個進行中事件`,
    `未回報員工:${summary.totalUnreported} 人`,
    `已寄發提醒:${summary.employeesNotified} 名員工 / ${summary.managersNotified} 名主管`,
    "",
    topEventsText ? `📌 主要事件:\n${topEventsText}` : "",
    "",
    `Dashboard:${DASHBOARD_URL}`,
  ]
    .filter(Boolean)
    .join("\n");

  try {
    const res = await fetch("https://api.line.me/v2/bot/message/push", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${TOKEN}`,
      },
      body: JSON.stringify({
        to: TO_USER_ID,
        messages: [{ type: "text", text }],
      }),
    });
    if (!res.ok) {
      const body = await res.text();
      log.error({ status: res.status, body }, "LINE push failed");
      return;
    }
    log.info({ totalUnreported: summary.totalUnreported }, "LINE summary pushed");
  } catch (err) {
    log.error({ err }, "LINE push threw");
  }
}
