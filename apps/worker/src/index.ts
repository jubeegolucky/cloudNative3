import dotenv from "dotenv";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Worker, type Job } from "bullmq";
import { Redis as IORedis } from "ioredis";
import pino from "pino";
import { eventWorkAreaIds, prisma, ReportStatus } from "@nc/db";
import { pushReminderSummary, type ReminderSummary } from "./lineNotify.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, "../../../.env") });
dotenv.config({ path: path.resolve(__dirname, "../../.env"), override: true });

const log = pino({
  transport: process.env.NODE_ENV === "production" ? undefined : { target: "pino-pretty" },
});

const REDIS_URL = process.env.REDIS_URL ?? "redis://localhost:6379";
const connection = new IORedis(REDIS_URL, { maxRetriesPerRequest: null });
const pub = new IORedis(REDIS_URL); // separate conn for publish

type ReportJob = {
  eventId: string;
  empId: string;
  status: keyof typeof ReportStatus;
  message?: string;
  location?: string;
  reportedAt: string;
};

type ReminderScanJob = {
  actorId?: string;
  companyId?: string;
  workAreaId?: string | null;
};

async function processReport(job: Job<ReportJob>) {
  const { eventId, empId, status, message, location, reportedAt } = job.data;

  const event = await prisma.event.findUnique({
    where: { id: eventId },
    select: { closed: true },
  });
  if (!event || event.closed) {
    log.warn({ eventId, empId }, "report ignored because event is closed or missing");
    return;
  }

  // Idempotent upsert on (eventId, empId)
  await prisma.report.upsert({
    where: { eventId_empId: { eventId, empId } },
    create: {
      eventId,
      empId,
      status: status as ReportStatus,
      message,
      location,
      reportedAt: new Date(reportedAt),
    },
    update: {
      status: status as ReportStatus,
      message,
      location,
      reportedAt: new Date(reportedAt),
    },
  });

  // Update Redis live-stats (sorted by status)
  const statsKey = `stats:event:${eventId}`;
  await pub.hincrby(statsKey, status, 1);
  await pub.expire(statsKey, 60 * 60 * 24);

  // Notify dashboards via pub/sub
  await pub.publish(
    "stats.updated",
    JSON.stringify({ eventId, empId, status, at: new Date().toISOString() }),
  );

  log.info({ eventId, empId, status }, "report persisted");
}

const worker = new Worker<ReportJob>("report.new", processReport, {
  connection,
  concurrency: 10,
});

worker.on("completed", (job) => log.debug({ id: job.id }, "job done"));
worker.on("failed", (job, err) => log.error({ id: job?.id, err }, "job failed"));

log.info("Report worker started, waiting for jobs…");

/**
 * Reminder scan — runs from either the env-controlled schedule or the admin demo trigger.
 *
 * Job:
 *   1. Iterate every open Event.
 *   2. For each event, find Employees in scope who do NOT have a Report yet.
 *   3. Insert NotificationLog rows with channel=FCM, status=SENT (simulated).
 *   4. Also nudge each Manager whose subordinate(s) are unreported (channel=EMAIL).
 *
 * Dedupe: a NotificationLog within the past hour for (eventId, empId, channel) blocks a new one.
 */
const REMINDER_DEDUPE_MS = 60 * 60 * 1000;

async function processReminderScan(job: Job<ReminderScanJob>) {
  const scanScope = job.data ?? {};
  const openEvents = await prisma.event.findMany({
    where: {
      closed: false,
      ...(scanScope.companyId ? { companyId: scanScope.companyId } : {}),
    },
    select: { id: true, companyId: true, scope: true },
  });
  if (openEvents.length === 0) {
    log.debug("reminder scan: no open events");
    return { events: 0, employeeReminders: 0, managerReminders: 0 };
  }

  let employeeReminders = 0;
  let managerReminders = 0;
  let totalUnreported = 0;
  const eventStats: Array<{ title: string; unreported: number }> = [];
  const since = new Date(Date.now() - REMINDER_DEDUPE_MS);

  for (const ev of openEvents) {
    const fullEvent = await prisma.event.findUnique({
      where: { id: ev.id },
      select: { title: true },
    });
    const eventWorkAreas = eventWorkAreaIds(ev.scope);
    if (eventWorkAreas && scanScope.workAreaId && !eventWorkAreas.includes(scanScope.workAreaId)) {
      continue;
    }
    let workAreaWhere: string | { in: string[] } | undefined;
    if (scanScope.workAreaId) {
      workAreaWhere = scanScope.workAreaId;
    } else if (eventWorkAreas && eventWorkAreas.length > 0) {
      workAreaWhere = { in: eventWorkAreas };
    }
    const allEmps = await prisma.employee.findMany({
      where: {
        companyId: ev.companyId,
        active: true,
        ...(workAreaWhere ? { workAreaId: workAreaWhere } : {}),
      },
      select: { id: true, role: true, deptId: true },
    });
    const reports = await prisma.report.findMany({
      where: { eventId: ev.id, empId: { in: allEmps.map((e) => e.id) } },
      select: { empId: true },
    });
    const reportedIds = new Set(reports.map((r) => r.empId));
    const unreported = allEmps.filter((e) => !reportedIds.has(e.id));
    if (unreported.length === 0) continue;

    totalUnreported += unreported.length;
    eventStats.push({ title: fullEvent?.title ?? ev.id, unreported: unreported.length });

    // ─ Employee reminders ───────────────────────────────────────────
    const empIdsToRemind = unreported.map((e) => e.id);
    const recentEmpLogs = await prisma.notificationLog.findMany({
      where: {
        eventId: ev.id,
        empId: { in: empIdsToRemind },
        channel: "FCM",
        createdAt: { gte: since },
      },
      select: { empId: true },
    });
    const recentEmpLogged = new Set(recentEmpLogs.map((l) => l.empId));
    const empPayload = empIdsToRemind
      .filter((id) => !recentEmpLogged.has(id))
      .map((empId) => ({
        eventId: ev.id,
        empId,
        channel: "FCM" as const,
        status: "SENT" as const,
      }));
    if (empPayload.length > 0) {
      await prisma.notificationLog.createMany({ data: empPayload });
      employeeReminders += empPayload.length;
    }

    // ─ Manager reminders (one per manager whose dept tree has any unreported) ──
    const unreportedDeptIds = new Set(unreported.map((e) => e.deptId));
    const managers = allEmps.filter((e) => e.role === "MANAGER" && unreportedDeptIds.has(e.deptId));
    if (managers.length === 0) continue;
    const managerIds = managers.map((m) => m.id);
    const recentMgrLogs = await prisma.notificationLog.findMany({
      where: {
        eventId: ev.id,
        empId: { in: managerIds },
        channel: "EMAIL",
        createdAt: { gte: since },
      },
      select: { empId: true },
    });
    const recentMgrLogged = new Set(recentMgrLogs.map((l) => l.empId));
    const mgrPayload = managerIds
      .filter((id) => !recentMgrLogged.has(id))
      .map((empId) => ({
        eventId: ev.id,
        empId,
        channel: "EMAIL" as const,
        status: "SENT" as const,
      }));
    if (mgrPayload.length > 0) {
      await prisma.notificationLog.createMany({ data: mgrPayload });
      managerReminders += mgrPayload.length;
    }
  }

  log.info(
    { events: openEvents.length, employeeReminders, managerReminders, totalUnreported },
    "reminder scan finished",
  );

  // Best-effort LINE push (no-op if LINE_NOTIFY_ENABLED != "true")
  const summary: ReminderSummary = {
    eventsScanned: openEvents.length,
    totalUnreported,
    employeesNotified: employeeReminders,
    managersNotified: managerReminders,
    topEvents: eventStats.sort((a, b) => b.unreported - a.unreported),
  };
  await pushReminderSummary(summary);

  return { events: openEvents.length, employeeReminders, managerReminders };
}

const reminderWorker = new Worker("reminder.scan", processReminderScan, {
  connection,
  concurrency: 1,
});
reminderWorker.on("failed", (job, err) => log.error({ id: job?.id, err }, "reminder scan failed"));

log.info("Reminder worker started, waiting for reminder scan jobs…");

async function shutdown() {
  log.info("Shutting down worker…");
  await worker.close();
  await reminderWorker.close();
  await connection.quit();
  await pub.quit();
  await prisma.$disconnect();
  process.exit(0);
}
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
