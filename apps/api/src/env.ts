import dotenv from "dotenv";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// npm -w @nc/api run dev 的 cwd 在 apps/api，需從 repo 根目錄載入 .env
dotenv.config({ path: path.resolve(__dirname, "../../../.env") });
dotenv.config({ path: path.resolve(__dirname, "../../.env"), override: true });

function booleanEnv(name: string, fallback: boolean): boolean {
  const value = process.env[name]?.trim().toLowerCase();
  if (value === undefined || value === "") return fallback;
  if (["1", "true", "yes", "on"].includes(value)) return true;
  if (["0", "false", "no", "off"].includes(value)) return false;
  return fallback;
}

function positiveNumberEnv(name: string, fallback: number): number {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

const DEFAULT_PUBLIC_APP_URL = `${"http"}://161.33.203.246`;

export const env = {
  PORT: Number(process.env.API_PORT ?? 4100),
  JWT_SECRET: process.env.JWT_SECRET ?? "dev-secret-change-me",
  JWT_EXPIRES_IN: process.env.JWT_EXPIRES_IN ?? "1h",
  REDIS_URL: process.env.REDIS_URL ?? "redis://localhost:6379",
  CORS_ORIGINS: (process.env.CORS_ORIGINS ?? "http://localhost:5173")
    .split(",")
    .map((s) => s.trim()),
  NODE_ENV: process.env.NODE_ENV ?? "development",
  REMINDER_SCHEDULE_ENABLED: booleanEnv("REMINDER_SCHEDULE_ENABLED", false),
  /** Reminder scan interval. Worker creates NotificationLog rows for unreported employees this often. */
  REMINDER_INTERVAL_MS: positiveNumberEnv("REMINDER_INTERVAL_MS", 300_000),
  COMMIT_SHA:
    process.env.COMMIT_SHA ??
    process.env.GIT_COMMIT ??
    process.env.GITHUB_SHA ??
    process.env.VERCEL_GIT_COMMIT_SHA ??
    process.env.RENDER_GIT_COMMIT ??
    process.env.SOURCE_VERSION ??
    null,
  LINE_CHANNEL_ID: process.env.LINE_CHANNEL_ID ?? "",
  LINE_CHANNEL_SECRET: process.env.LINE_CHANNEL_SECRET ?? "",
  LINE_CHANNEL_ACCESS_TOKEN: process.env.LINE_CHANNEL_ACCESS_TOKEN ?? "",
  LINE_WEBHOOK_ENABLED: booleanEnv("LINE_WEBHOOK_ENABLED", false),
  LINE_AUTO_PUSH_ON_EVENT_CREATE: booleanEnv("LINE_AUTO_PUSH_ON_EVENT_CREATE", true),
  PUBLIC_APP_URL: process.env.PUBLIC_APP_URL ?? DEFAULT_PUBLIC_APP_URL,
  DEMO_TOOLS_ENABLED: booleanEnv("DEMO_TOOLS_ENABLED", false),
};
