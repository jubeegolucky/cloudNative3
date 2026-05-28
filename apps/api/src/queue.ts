import { Queue } from "bullmq";
import { Redis as IORedis } from "ioredis";
import { env } from "./env.js";

export const redisConnection = new IORedis(env.REDIS_URL, {
  maxRetriesPerRequest: null,
});

export const reportQueue = new Queue("report.new", {
  connection: redisConnection,
  defaultJobOptions: {
    attempts: 3,
    backoff: { type: "exponential", delay: 1000 },
    removeOnComplete: 10000,
    removeOnFail: 5000,
  },
});

/** Reminder scan: worker iterates open events, creates NotificationLog rows for unreported employees. */
export const reminderQueue = new Queue("reminder.scan", {
  connection: redisConnection,
  defaultJobOptions: {
    attempts: 1,
    removeOnComplete: 100,
    removeOnFail: 100,
  },
});

export type ReportJob = {
  eventId: string;
  empId: string;
  status: "SAFE" | "NEED_HELP" | "INJURED";
  message?: string;
  location?: string;
  reportedAt: string;
};

export type ReminderScanJob = {
  triggeredAt?: string;
  scheduled?: boolean;
  configuredAt?: string;
  actorId?: string;
  companyId?: string;
  workAreaId?: string | null;
};

/** Remove any pre-existing repeatable reminder.scan jobs from Redis. */
export async function clearReminderSchedule(): Promise<number> {
  const existing = await reminderQueue.getRepeatableJobs();
  let removed = 0;
  for (const j of existing) {
    if (j.name === "scan") {
      if (await reminderQueue.removeRepeatableByKey(j.key)) {
        removed++;
      }
    }
  }
  return removed;
}

export async function configureReminderSchedule(
  enabled: boolean,
  intervalMs: number,
): Promise<{ enabled: boolean; repeatablesCleared: number; jobId?: string }> {
  const repeatablesCleared = await clearReminderSchedule();
  if (!enabled) {
    return { enabled: false, repeatablesCleared };
  }

  const job = await reminderQueue.add(
    "scan",
    { scheduled: true, configuredAt: new Date().toISOString() },
    { jobId: "reminder-scan", repeat: { every: intervalMs } },
  );
  return { enabled: true, repeatablesCleared, jobId: job.id };
}

export async function getReminderScheduleStatus(): Promise<{
  enabled: boolean;
  intervalMs: number;
  repeatableKey: string | null;
  nextRunAt: string | null;
}> {
  const repeatables = await reminderQueue.getRepeatableJobs();
  const scan = repeatables.find((job) => job.name === "scan");
  const every = Number((scan as { every?: unknown } | undefined)?.every);
  const next = Number((scan as { next?: unknown } | undefined)?.next);
  return {
    enabled: Boolean(scan),
    intervalMs: Number.isFinite(every) && every > 0 ? every : env.REMINDER_INTERVAL_MS,
    repeatableKey: scan?.key ?? null,
    nextRunAt: Number.isFinite(next) && next > 0 ? new Date(next).toISOString() : null,
  };
}

/** Enqueue a one-shot reminder.scan job (used by the manual trigger endpoint). */
export async function triggerReminderScanNow(
  data: Omit<ReminderScanJob, "triggeredAt"> = {},
): Promise<string> {
  const job = await reminderQueue.add("scan", { ...data, triggeredAt: new Date().toISOString() });
  return job.id ?? "";
}
