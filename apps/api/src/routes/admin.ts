import type { FastifyInstance } from "fastify";
import { randomBytes } from "node:crypto";
import bcrypt from "bcrypt";
import { z } from "zod";
import {
  EventSeverity,
  EventType,
  eventVisibleToWorkArea,
  eventWorkAreaIds,
  prisma,
  type Prisma,
} from "@nc/db";
import { env } from "../env.js";
import {
  configureReminderSchedule,
  getReminderScheduleStatus,
  redisConnection,
  reminderQueue,
  reportQueue,
} from "../queue.js";
import {
  disasterNewsCacheKey,
  mergeRegionNewsConfig,
  type DisasterNewsItem,
  type EarthquakeBox,
  type RegionNewsConfig,
} from "../lib/workAreaDisasterNews.js";

const NEWS_TTL_MS = 5 * 60 * 1000;
const newsCache = new Map<string, { expiresAt: number; items: DisasterNewsItem[] }>();
const RECENT_NOTIFICATION_WINDOW_MS = 24 * 60 * 60 * 1000;
const MIN_REMINDER_INTERVAL_MS = 60_000;
const MAX_REMINDER_INTERVAL_MS = 24 * 60 * 60 * 1000;
const QUEUE_COUNT_TYPES = [
  "waiting",
  "active",
  "delayed",
  "completed",
  "failed",
  "paused",
  "prioritized",
  "waiting-children",
] as const;
type QueueCountType = (typeof QUEUE_COUNT_TYPES)[number];

function requireRole(roles: string[]) {
  return async (req: any, reply: any) => {
    const u = req.user as { role: string };
    if (!roles.includes(u.role)) return reply.code(403).send({ error: "forbidden" });
  };
}

function makeTemporaryPassword(): string {
  return `Temp-${randomBytes(5).toString("hex")}`;
}

function normalizeQueueCounts(counts: Record<string, number>): Record<QueueCountType, number> {
  return Object.fromEntries(QUEUE_COUNT_TYPES.map((type) => [type, counts[type] ?? 0])) as Record<
    QueueCountType,
    number
  >;
}

async function queueCounts(queue: Pick<typeof reportQueue, "getJobCounts" | "getRepeatableJobs">) {
  const [counts, repeatables] = await Promise.all([
    queue.getJobCounts(...QUEUE_COUNT_TYPES),
    queue.getRepeatableJobs(),
  ]);
  return { ...normalizeQueueCounts(counts), repeatable: repeatables.length };
}

function decodeHtml(text: string): string {
  return text
    .replaceAll("&amp;", "&")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&#39;", "'");
}

function extractTag(block: string, tag: string): string {
  const matched = block.match(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, "i"));
  return decodeHtml((matched?.[1] ?? "").trim());
}

function parseRss(xml: string, source: string): DisasterNewsItem[] {
  const items = Array.from(xml.matchAll(/<item>([\s\S]*?)<\/item>/gi));
  const entries = Array.from(xml.matchAll(/<entry>([\s\S]*?)<\/entry>/gi));
  const rssItems = items
    .map((m) => m[1])
    .map((raw) => ({
      title: extractTag(raw, "title"),
      link: extractTag(raw, "link"),
      publishedAt: extractTag(raw, "pubDate"),
      summary: extractTag(raw, "description")
        .replace(/<[^>]+>/g, "") // eslint-disable-line sonarjs/slow-regex -- bounded char class
        .trim(),
      source,
    }))
    .filter((item) => item.title && item.link);
  const atomItems = entries
    .map((m) => m[1])
    .map((raw) => {
      const href = raw.match(/<link[^>]*href="([^"]+)"[^>]*\/?>/i)?.[1] ?? "";
      return {
        title: extractTag(raw, "title"),
        link: decodeHtml(href.trim()),
        publishedAt: extractTag(raw, "updated"),
        summary: extractTag(raw, "summary")
          .replace(/<[^>]+>/g, "") // eslint-disable-line sonarjs/slow-regex -- bounded char class
          .trim(),
        source,
      };
    })
    .filter((item) => item.title && item.link);
  return [...rssItems, ...atomItems];
}

async function fetchEarthquakesInBox(box: EarthquakeBox): Promise<DisasterNewsItem[]> {
  const now = new Date();
  const start = new Date(now.getTime() - 24 * 60 * 60 * 1000);
  const url = new URL("https://earthquake.usgs.gov/fdsnws/event/1/query");
  url.searchParams.set("format", "geojson");
  url.searchParams.set("starttime", start.toISOString().slice(0, 10));
  url.searchParams.set("endtime", now.toISOString().slice(0, 10));
  url.searchParams.set("minmagnitude", "3");
  url.searchParams.set("minlatitude", String(box.minLat));
  url.searchParams.set("maxlatitude", String(box.maxLat));
  url.searchParams.set("minlongitude", String(box.minLon));
  url.searchParams.set("maxlongitude", String(box.maxLon));

  const res = await fetch(url);
  if (!res.ok) throw new Error(`fetch_failed_${res.status}`);
  const data = (await res.json()) as {
    features?: Array<{
      properties?: { title?: string; url?: string; time?: number };
    }>;
  };
  return (data.features ?? [])
    .map((f) => ({
      title: f.properties?.title ?? "Earthquake",
      link: f.properties?.url ?? "https://earthquake.usgs.gov/",
      publishedAt: new Date(f.properties?.time ?? Date.now()).toISOString(),
      source: box.label,
      summary: "Magnitude 3+ events in this region (last 24h, USGS).",
    }))
    .slice(0, 10);
}

async function fetchDisasterNews(
  cacheKey: string,
  config: RegionNewsConfig,
): Promise<DisasterNewsItem[]> {
  const cached = newsCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) return cached.items;

  const settled = await Promise.allSettled(
    config.feeds.map(async (feed) => {
      const res = await fetch(feed.url);
      if (!res.ok) throw new Error(`fetch_failed_${res.status}`);
      const xml = await res.text();
      return parseRss(xml, feed.source);
    }),
  );

  let usgsItems: DisasterNewsItem[] = [];
  if (config.earthquakes) {
    const usgsSettled = await Promise.allSettled([fetchEarthquakesInBox(config.earthquakes)]);
    usgsItems = usgsSettled.flatMap((s) => (s.status === "fulfilled" ? s.value : []));
  }

  const allItems = settled.flatMap((s) => (s.status === "fulfilled" ? s.value : []));

  let merged: DisasterNewsItem[];
  if (config.keywordFilter) {
    const filtered = [...allItems, ...usgsItems].filter((item) =>
      config.keywordFilter!.test(`${item.title} ${item.summary}`),
    );
    merged = filtered.length > 0 ? filtered : [...allItems, ...usgsItems];
  } else {
    merged = [...allItems, ...usgsItems];
  }

  const sorted = merged
    .sort((a, b) => new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime())
    .slice(0, 12);

  newsCache.set(cacheKey, { expiresAt: Date.now() + NEWS_TTL_MS, items: sorted });
  return sorted;
}

async function resolveAdminNewsRegion(
  user: { sub: string; workAreaId?: string | null },
  requestedWorkAreaId?: string | null,
): Promise<{
  cacheKey: string;
  countryCode: string;
  workAreaCode: string | null;
  workAreaName: string | null;
}> {
  let workAreaId = user.workAreaId;
  if (workAreaId === undefined) {
    const actor = await prisma.employee.findUnique({
      where: { id: user.sub },
      select: { workAreaId: true },
    });
    workAreaId = actor?.workAreaId ?? null;
  }
  if (!workAreaId && requestedWorkAreaId) {
    workAreaId = requestedWorkAreaId;
  }
  if (!workAreaId) {
    return { cacheKey: "tw", countryCode: "tw", workAreaCode: null, workAreaName: null };
  }
  const area = await prisma.workArea.findUnique({
    where: { id: workAreaId },
    select: { countryCode: true, name: true, code: true },
  });
  const cc = (area?.countryCode ?? "tw").toLowerCase();
  const workAreaCode = area?.code ?? null;
  const cacheKey = disasterNewsCacheKey(workAreaCode, cc);
  return { cacheKey, countryCode: cc, workAreaCode, workAreaName: area?.name ?? null };
}

async function dbSystemSnapshot(companyId: string, workAreaId: string | null) {
  const since = new Date(Date.now() - RECENT_NOTIFICATION_WINDOW_MS);
  const pingStarted = Date.now();
  await prisma.$queryRaw`SELECT 1`;
  const latencyMs = Date.now() - pingStarted;
  const employeeWhere: Prisma.EmployeeWhereInput = { companyId, active: true };
  if (workAreaId) employeeWhere.workAreaId = workAreaId;
  const notificationWhere: Prisma.NotificationLogWhereInput = {
    event: { companyId },
    createdAt: { gte: since },
  };
  if (workAreaId) notificationWhere.employee = { workAreaId };
  const [events, activeEmployees, recentNotifications, latestReminder, workAreas] =
    await Promise.all([
      prisma.event.findMany({
        where: { companyId },
        select: { closed: true, scope: true },
      }),
      prisma.employee.count({ where: employeeWhere }),
      prisma.notificationLog.groupBy({
        by: ["channel", "status"],
        where: notificationWhere,
        _count: { _all: true },
      }),
      prisma.notificationLog.findFirst({
        where: workAreaId
          ? { event: { companyId }, employee: { workAreaId } }
          : { event: { companyId } },
        select: { createdAt: true },
        orderBy: { createdAt: "desc" },
      }),
      prisma.workArea.findMany({
        where: workAreaId
          ? { id: workAreaId }
          : { employees: { some: { companyId, active: true } } },
        select: {
          id: true,
          code: true,
          name: true,
          countryCode: true,
          _count: { select: { employees: { where: { companyId, active: true } } } },
        },
        orderBy: [{ countryCode: "asc" }, { code: "asc" }],
      }),
    ]);
  const visibleEvents = workAreaId
    ? events.filter((event) => eventVisibleToWorkArea(event.scope, workAreaId))
    : events;
  const notificationCounts = recentNotifications.map((n) => ({
    channel: n.channel,
    status: n.status,
    count: n._count._all,
  }));

  return {
    ready: true,
    latencyMs,
    scope: {
      mode: workAreaId ? "WORK_AREA" : "GLOBAL",
      workAreaId,
      label: workAreaId ? (workAreas[0]?.name ?? null) : "All work areas",
    },
    events: {
      open: visibleEvents.filter((event) => !event.closed).length,
      closed: visibleEvents.filter((event) => event.closed).length,
    },
    employees: { active: activeEmployees },
    workAreas: {
      total: workAreas.length,
      rows: workAreas.map((area) => ({
        code: area.code,
        name: area.name,
        countryCode: area.countryCode,
        activeEmployees: area._count.employees,
      })),
    },
    notifications: {
      recentWindowMs: RECENT_NOTIFICATION_WINDOW_MS,
      since: since.toISOString(),
      total: notificationCounts.reduce((sum, row) => sum + row.count, 0),
      counts: notificationCounts,
      latestReminderAt: latestReminder?.createdAt.toISOString() ?? null,
    },
  };
}

async function redisSystemSnapshot() {
  const pingStarted = Date.now();
  const pong = await redisConnection.ping();
  if (pong !== "PONG") throw new Error(`unexpected reply: ${pong}`);
  const latencyMs = Date.now() - pingStarted;
  const [reportNew, reminderScan, reminderSchedule] = await Promise.all([
    queueCounts(reportQueue),
    queueCounts(reminderQueue),
    getReminderScheduleStatus(),
  ]);
  return {
    ready: true,
    latencyMs,
    queues: {
      "report.new": reportNew,
      "reminder.scan": reminderScan,
    },
    reminderSchedule,
  };
}

const reminderScheduleSchema = z.object({
  enabled: z.boolean(),
  intervalMs: z
    .number()
    .int()
    .min(MIN_REMINDER_INTERVAL_MS)
    .max(MAX_REMINDER_INTERVAL_MS)
    .optional(),
});

const demoLoadTestSchema = z
  .object({
    requests: z.number().int().min(1).max(2_000).default(300),
  })
  .default({ requests: 300 });

function percentile(values: number[], pct: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.ceil((pct / 100) * sorted.length) - 1);
  return sorted[index] ?? 0;
}

async function waitForReportQueueDrain(beforeInFlight: number, timeoutMs = 5_000) {
  const started = Date.now();
  let current = await reportQueue.getJobCounts(
    "waiting",
    "active",
    "delayed",
    "failed",
    "completed",
  );
  while (Date.now() - started < timeoutMs) {
    const inFlight = (current.waiting ?? 0) + (current.active ?? 0) + (current.delayed ?? 0);
    if (inFlight <= beforeInFlight) {
      return {
        drained: true,
        waitedMs: Date.now() - started,
        counts: normalizeQueueCounts(current),
      };
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
    current = await reportQueue.getJobCounts("waiting", "active", "delayed", "failed", "completed");
  }
  return {
    drained: false,
    waitedMs: Date.now() - started,
    counts: normalizeQueueCounts(current),
  };
}

async function runDemoLoadTest(input: {
  actorId: string;
  companyId: string;
  workAreaId?: string | null;
  requests: number;
}) {
  const visibleEvents = (
    await prisma.event.findMany({
      where: { companyId: input.companyId, closed: false },
      select: { id: true, title: true, scope: true },
      orderBy: { startedAt: "desc" },
      take: 20,
    })
  ).filter((event) =>
    input.workAreaId ? eventVisibleToWorkArea(event.scope, input.workAreaId) : true,
  );
  const event = visibleEvents[0];
  if (!event) throw new Error("demo_load_test_no_open_event");

  const workAreaIds = eventWorkAreaIds(event.scope);
  const employeeWhere: Prisma.EmployeeWhereInput = {
    companyId: input.companyId,
    active: true,
    role: { not: "ADMIN" },
  };
  if (input.workAreaId) {
    employeeWhere.workAreaId = input.workAreaId;
  } else if (workAreaIds && workAreaIds.length > 0) {
    employeeWhere.workAreaId = { in: workAreaIds };
  }

  const [employeesTargeted, employees] = await Promise.all([
    prisma.employee.count({ where: employeeWhere }),
    prisma.employee.findMany({
      where: employeeWhere,
      select: { id: true },
      orderBy: { email: "asc" },
      take: Math.min(input.requests, 5_000),
    }),
  ]);
  if (employeesTargeted === 0 || employees.length === 0) {
    throw new Error("demo_load_test_no_employees");
  }

  const before = await queueCounts(reportQueue);
  const beforeInFlight = before.waiting + before.active + before.delayed;
  const statuses = ["SAFE", "SAFE", "SAFE", "NEED_HELP", "INJURED"] as const;
  const started = Date.now();
  const latencies: number[] = [];
  let accepted = 0;
  let failed = 0;

  await Promise.all(
    Array.from({ length: input.requests }, async (_, index) => {
      const employee = employees[index % employees.length];
      const status = statuses[index % statuses.length];
      const itemStarted = Date.now();
      try {
        await reportQueue.add("create", {
          eventId: event.id,
          empId: employee.id,
          status,
          message: `ui demo load test ${index + 1}/${input.requests}`,
          location: "Oracle LB demo",
          reportedAt: new Date().toISOString(),
        });
        latencies.push(Date.now() - itemStarted);
        accepted++;
      } catch {
        failed++;
      }
    }),
  );

  const enqueueDurationMs = Date.now() - started;
  const drain = await waitForReportQueueDrain(beforeInFlight);
  const after = await queueCounts(reportQueue);
  await prisma.auditLog.create({
    data: {
      actorId: input.actorId,
      action: "demo.load_test",
      target: event.id,
      metadata: {
        requested: input.requests,
        accepted,
        failed,
        eventTitle: event.title,
        employeesTargeted,
        enqueueDurationMs,
        drainWaitMs: drain.waitedMs,
        drained: drain.drained,
      },
    },
  });

  const totalLatency = latencies.reduce((sum, value) => sum + value, 0);
  return {
    ok: failed === 0,
    mode: "queue_surge",
    event: { id: event.id, title: event.title },
    requested: input.requests,
    accepted,
    failed,
    employeesTargeted,
    enqueueDurationMs,
    latencyMs: {
      min: latencies.length ? Math.min(...latencies) : 0,
      avg: latencies.length ? Math.round(totalLatency / latencies.length) : 0,
      p50: percentile(latencies, 50),
      p95: percentile(latencies, 95),
      p99: percentile(latencies, 99),
      max: latencies.length ? Math.max(...latencies) : 0,
    },
    queue: {
      before,
      after,
      drained: drain.drained,
      drainWaitMs: drain.waitedMs,
      settledCounts: drain.counts,
    },
  };
}

const DEMO_EVENT_TITLES = {
  reported: "台灣新竹廠區地震安否確認",
  unreported: "新竹廠區消防演練",
};

async function resetDemoState(actor: { sub: string; companyId: string }) {
  const [admin, be1, twArea] = await Promise.all([
    prisma.employee.findUnique({
      where: { email: "admin@demo.local" },
      select: { id: true, companyId: true },
    }),
    prisma.employee.findUnique({
      where: { email: "be1@demo.local" },
      select: { id: true, email: true, companyId: true, lineUserId: true },
    }),
    prisma.workArea.findUnique({
      where: { code: "tw" },
      select: { id: true, name: true, code: true },
    }),
  ]);

  if (!admin || !be1 || !twArea || admin.companyId !== actor.companyId) {
    throw new Error("demo_seed_missing");
  }

  const existingEvents = await prisma.event.findMany({
    where: { companyId: actor.companyId, closed: false },
    select: { id: true, scope: true },
  });
  const resetEventIds = existingEvents
    .filter((event) => eventVisibleToWorkArea(event.scope, twArea.id))
    .map((event) => event.id);

  if (resetEventIds.length > 0) {
    await prisma.$transaction([
      prisma.notificationLog.deleteMany({ where: { eventId: { in: resetEventIds } } }),
      prisma.report.deleteMany({ where: { eventId: { in: resetEventIds } } }),
      prisma.event.deleteMany({ where: { id: { in: resetEventIds } } }),
    ]);
  }

  const now = new Date();
  const reportedStartedAt = new Date(now.getTime() - 60 * 60 * 1000);
  const [reportedEvent, unreportedEvent] = await prisma.$transaction([
    prisma.event.create({
      data: {
        companyId: actor.companyId,
        type: EventType.EARTHQUAKE,
        severity: EventSeverity.HIGH,
        title: DEMO_EVENT_TITLES.reported,
        description: "新竹廠區震度達通報門檻，請所有同仁完成安否回報並留在安全區域。",
        scope: { workAreaIds: [twArea.id] },
        createdBy: admin.id,
        startedAt: reportedStartedAt,
      },
    }),
    prisma.event.create({
      data: {
        companyId: actor.companyId,
        type: EventType.FIRE,
        severity: EventSeverity.MEDIUM,
        title: DEMO_EVENT_TITLES.unreported,
        description: "例行消防演練，請同仁完成安否回報並依現場指示移動。",
        scope: { workAreaIds: [twArea.id] },
        createdBy: admin.id,
        startedAt: now,
      },
    }),
  ]);

  await prisma.report.create({
    data: {
      eventId: reportedEvent.id,
      empId: be1.id,
      status: "SAFE",
      location: "新竹廠區 B1 安全集合區",
      message: "已到安全區，等待主管下一步指示。",
      reportedAt: new Date(now.getTime() + 1000),
    },
  });

  await prisma.auditLog.create({
    data: {
      actorId: actor.sub,
      action: "demo.reset",
      target: reportedEvent.id,
      metadata: {
        reportedEventId: reportedEvent.id,
        unreportedEventId: unreportedEvent.id,
        be1LineBound: Boolean(be1.lineUserId),
      },
    },
  });

  return {
    ok: true,
    workArea: { id: twArea.id, code: twArea.code, name: twArea.name },
    accounts: {
      admin: "admin@demo.local",
      employee: be1.email,
      manager: "mgr.be@demo.local",
      superAdmin: "super@demo.local",
      password: "password123",
    },
    events: {
      unreported: {
        id: unreportedEvent.id,
        title: unreportedEvent.title,
        severity: unreportedEvent.severity,
      },
      reported: {
        id: reportedEvent.id,
        title: reportedEvent.title,
        severity: reportedEvent.severity,
        employeeStatus: "SAFE",
      },
    },
    line: { be1Bound: Boolean(be1.lineUserId) },
  };
}

export async function adminRoutes(app: FastifyInstance) {
  const systemStatusHandler = async (req: any) => {
    const u = req.user as { sub: string; companyId: string; workAreaId?: string | null };
    let workAreaId = u.workAreaId;
    if (workAreaId === undefined) {
      const actor = await prisma.employee.findUnique({
        where: { id: u.sub },
        select: { workAreaId: true },
      });
      workAreaId = actor?.workAreaId ?? null;
    }
    const [dbResult, redisResult] = await Promise.allSettled([
      dbSystemSnapshot(u.companyId, workAreaId),
      redisSystemSnapshot(),
    ]);

    if (dbResult.status === "rejected") {
      app.log.warn({ err: dbResult.reason }, "system status: db snapshot failed");
    }
    if (redisResult.status === "rejected") {
      app.log.warn({ err: redisResult.reason }, "system status: redis snapshot failed");
    }

    const db =
      dbResult.status === "fulfilled"
        ? dbResult.value
        : {
            ready: false,
            latencyMs: undefined,
            scope: {
              mode: workAreaId ? "WORK_AREA" : "GLOBAL",
              workAreaId,
              label: null,
            },
            events: { open: 0, closed: 0 },
            employees: { active: 0 },
            workAreas: { total: 0, rows: [] },
            notifications: {
              recentWindowMs: RECENT_NOTIFICATION_WINDOW_MS,
              since: null,
              total: 0,
              counts: [],
              latestReminderAt: null,
            },
          };
    const redis =
      redisResult.status === "fulfilled"
        ? redisResult.value
        : {
            ready: false,
            latencyMs: undefined,
            queues: { "report.new": null, "reminder.scan": null },
            reminderSchedule: {
              enabled: false,
              intervalMs: env.REMINDER_INTERVAL_MS,
              repeatableKey: null,
              nextRunAt: null,
            },
          };

    return {
      api: {
        ok: true,
        now: new Date().toISOString(),
        uptimeSeconds: process.uptime(),
        env: env.NODE_ENV,
        commit: env.COMMIT_SHA,
        version: process.env.npm_package_version ?? "0.1.0",
        reminderScheduleEnabled: env.REMINDER_SCHEDULE_ENABLED,
        reminderIntervalMs: env.REMINDER_INTERVAL_MS,
      },
      reminderSchedule: redis.reminderSchedule,
      deps: {
        db: {
          ok: db.ready,
          latencyMs: db.latencyMs,
          error: dbResult.status === "rejected" ? "db_snapshot_failed" : undefined,
        },
        redis: {
          ok: redis.ready,
          latencyMs: redis.latencyMs,
          error: redisResult.status === "rejected" ? "redis_snapshot_failed" : undefined,
        },
      },
      queues: {
        report: redis.queues["report.new"],
        reminder: redis.queues["reminder.scan"],
        "report.new": redis.queues["report.new"],
        "reminder.scan": redis.queues["reminder.scan"],
      },
      scope: db.scope,
      counts: {
        events: db.events,
        employees: db.employees,
        workAreas: db.workAreas,
        notifications24h: db.notifications.total,
        notificationLogs: {
          recentWindowMs: db.notifications.recentWindowMs,
          since: db.notifications.since,
          total: db.notifications.total,
          byChannelStatus: db.notifications.counts,
        },
      },
      latestReminderAt: db.notifications.latestReminderAt,
    };
  };

  app.get(
    "/system-status",
    { preHandler: [app.authenticate, requireRole(["ADMIN"])] },
    systemStatusHandler,
  );
  app.get(
    "/system/status",
    { preHandler: [app.authenticate, requireRole(["ADMIN"])] },
    systemStatusHandler,
  );

  app.get(
    "/audit-logs",
    { preHandler: [app.authenticate, requireRole(["ADMIN"])] },
    async (req) => {
      const u = req.user as { companyId: string };
      const limit = Math.min(Number((req.query as { limit?: string }).limit ?? 20), 50);
      const rows = await prisma.auditLog.findMany({
        where: { actor: { companyId: u.companyId } },
        select: {
          id: true,
          action: true,
          target: true,
          metadata: true,
          createdAt: true,
          actor: { select: { name: true, email: true, role: true } },
        },
        orderBy: { createdAt: "desc" },
        take: Number.isFinite(limit) && limit > 0 ? limit : 20,
      });
      return rows.map((row) => ({
        id: row.id,
        action: row.action,
        target: row.target,
        metadata: row.metadata,
        createdAt: row.createdAt.toISOString(),
        actor: row.actor,
      }));
    },
  );

  app.post(
    "/demo/reset",
    { preHandler: [app.authenticate, requireRole(["ADMIN"])] },
    async (req, reply) => {
      if (!env.DEMO_TOOLS_ENABLED) {
        return reply.code(404).send({ error: "demo_tools_disabled" });
      }
      const user = req.user as { sub: string; companyId: string };
      try {
        return await resetDemoState(user);
      } catch (err) {
        const message = err instanceof Error ? err.message : "demo_reset_failed";
        app.log.error({ err }, "demo reset failed");
        return reply.code(500).send({ error: message });
      }
    },
  );

  app.post(
    "/demo/load-test",
    { preHandler: [app.authenticate, requireRole(["ADMIN"])] },
    async (req, reply) => {
      if (!env.DEMO_TOOLS_ENABLED) {
        return reply.code(404).send({ error: "demo_tools_disabled" });
      }
      const parsed = demoLoadTestSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        return reply.code(400).send({ error: "invalid_body", details: parsed.error.flatten() });
      }

      const user = req.user as { sub: string; companyId: string; workAreaId?: string | null };
      try {
        return await runDemoLoadTest({
          actorId: user.sub,
          companyId: user.companyId,
          workAreaId: user.workAreaId,
          requests: parsed.data.requests,
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : "demo_load_test_failed";
        if (
          message === "demo_load_test_no_open_event" ||
          message === "demo_load_test_no_employees"
        ) {
          return reply.code(409).send({ error: message });
        }
        app.log.error({ err }, "demo load test failed");
        return reply.code(500).send({ error: message });
      }
    },
  );

  app.get(
    "/work-areas",
    { preHandler: [app.authenticate, requireRole(["ADMIN"])] },
    async (req) => {
      const u = req.user as { companyId: string; workAreaId?: string | null };
      const rows = await prisma.workArea.findMany({
        where:
          u.workAreaId !== undefined && u.workAreaId !== null
            ? { id: u.workAreaId }
            : { employees: { some: { companyId: u.companyId, active: true } } },
        select: {
          id: true,
          code: true,
          name: true,
          countryCode: true,
          _count: { select: { employees: { where: { companyId: u.companyId, active: true } } } },
        },
        orderBy: [{ countryCode: "asc" }, { code: "asc" }],
      });
      return rows.map((row) => ({
        id: row.id,
        code: row.code,
        name: row.name,
        countryCode: row.countryCode,
        activeEmployees: row._count.employees,
      }));
    },
  );

  app.post(
    "/reminders/schedule",
    { preHandler: [app.authenticate, requireRole(["ADMIN"])] },
    async (req, reply) => {
      const parsed = reminderScheduleSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: "invalid_body", details: parsed.error.flatten() });
      }
      const u = req.user as { sub: string };
      const intervalMs = parsed.data.intervalMs ?? env.REMINDER_INTERVAL_MS;
      await configureReminderSchedule(parsed.data.enabled, intervalMs);
      const status = await getReminderScheduleStatus();
      await prisma.auditLog.create({
        data: {
          actorId: u.sub,
          action: parsed.data.enabled ? "reminder.schedule_enable" : "reminder.schedule_disable",
          metadata: { intervalMs, status },
        },
      });
      return status;
    },
  );

  app.get(
    "/feeds/disaster-news",
    { preHandler: [app.authenticate, requireRole(["ADMIN"])] },
    async (req, reply) => {
      const jwt = req.user as { sub: string; workAreaId?: string | null };
      const requestedWorkAreaId =
        typeof (req.query as { workAreaId?: unknown }).workAreaId === "string"
          ? ((req.query as { workAreaId?: string }).workAreaId ?? null)
          : null;
      const region = await resolveAdminNewsRegion(jwt, requestedWorkAreaId);
      const config = mergeRegionNewsConfig(region.workAreaCode, region.countryCode);
      const items = await fetchDisasterNews(region.cacheKey, config);
      if (items.length === 0) {
        return reply.code(503).send({ error: "news_source_unavailable" });
      }
      return {
        items,
        fetchedAt: new Date().toISOString(),
        region: {
          countryCode: region.countryCode,
          workAreaCode: region.workAreaCode,
          workAreaName: region.workAreaName,
        },
      };
    },
  );

  const employeeListQuerySchema = z.object({
    q: z.string().trim().max(120).optional().default(""),
    country: z.string().optional().default("ALL"),
    workAreaId: z.string().optional().default("ALL"),
    deptTeam: z.string().optional().default("ALL"),
    role: z.enum(["ALL", "EMPLOYEE", "MANAGER", "ADMIN"]).optional().default("ALL"),
    status: z.enum(["ALL", "ACTIVE", "INACTIVE"]).optional().default("ALL"),
    sort: z
      .enum(["NAME_ASC", "NAME_DESC", "ROLE", "WORK_AREA", "DEPT", "NEWEST", "OLDEST"])
      .optional()
      .default("NAME_ASC"),
    page: z.coerce.number().int().min(1).optional().default(1),
    pageSize: z.coerce.number().int().min(10).max(100).optional().default(50),
  });

  function employeeSort(
    sort: z.infer<typeof employeeListQuerySchema>["sort"],
  ): Prisma.EmployeeOrderByWithRelationInput[] {
    switch (sort) {
      case "NAME_DESC":
        return [{ name: "desc" }, { email: "asc" }];
      case "ROLE":
        return [{ role: "asc" }, { name: "asc" }];
      case "WORK_AREA":
        return [{ workArea: { name: "asc" } }, { name: "asc" }];
      case "DEPT":
        return [{ department: { name: "asc" } }, { name: "asc" }];
      case "NEWEST":
        return [{ createdAt: "desc" }, { name: "asc" }];
      case "OLDEST":
        return [{ createdAt: "asc" }, { name: "asc" }];
      case "NAME_ASC":
      default:
        return [{ name: "asc" }, { email: "asc" }];
    }
  }

  function teamFromDepartmentName(name: string): string {
    const commandSuffix = " Command Center";
    if (name.endsWith(commandSuffix)) return "Command Center";
    const splitAt = name.lastIndexOf(" ");
    return splitAt > 0 ? name.slice(splitAt + 1) : name;
  }

  app.get(
    "/employees",
    { preHandler: [app.authenticate, requireRole(["ADMIN"])] },
    async (req, reply) => {
      const parsed = employeeListQuerySchema.safeParse(req.query ?? {});
      if (!parsed.success) {
        return reply.code(400).send({ error: "invalid_query", details: parsed.error.flatten() });
      }

      const query = parsed.data;
      const u = req.user as { sub: string; companyId: string; workAreaId?: string | null };
      let workAreaId = u.workAreaId;
      if (workAreaId === undefined) {
        const actor = await prisma.employee.findUnique({
          where: { id: u.sub },
          select: { workAreaId: true },
        });
        workAreaId = actor?.workAreaId ?? null;
      }

      // Super-admin (workAreaId null) sees company-wide; region admin filtered to own WorkArea.
      const scopeWhere = workAreaId
        ? { companyId: u.companyId, workAreaId }
        : { companyId: u.companyId };
      const where: Prisma.EmployeeWhereInput = { ...scopeWhere };

      if (query.role !== "ALL") where.role = query.role;
      if (query.status === "ACTIVE") where.active = true;
      if (query.status === "INACTIVE") where.active = false;
      if (query.workAreaId === "__none__") where.workAreaId = null;
      else if (query.workAreaId !== "ALL") where.workAreaId = query.workAreaId;
      if (query.country !== "ALL") {
        where.workArea = { is: { countryCode: query.country.toLowerCase() } };
      }
      if (query.deptTeam !== "ALL") {
        where.department = {
          is: { name: { endsWith: ` ${query.deptTeam}`, mode: "insensitive" } },
        };
      }
      if (query.q) {
        where.OR = [
          { name: { contains: query.q, mode: "insensitive" } },
          { email: { contains: query.q, mode: "insensitive" } },
          { phone: { contains: query.q, mode: "insensitive" } },
          { department: { is: { name: { contains: query.q, mode: "insensitive" } } } },
          { workArea: { is: { name: { contains: query.q, mode: "insensitive" } } } },
        ];
      }

      const skip = (query.page - 1) * query.pageSize;
      const [total, rows, workAreas, departments] = await Promise.all([
        prisma.employee.count({ where }),
        prisma.employee.findMany({
          where,
          select: {
            id: true,
            email: true,
            name: true,
            phone: true,
            role: true,
            deptId: true,
            active: true,
            createdAt: true,
            department: { select: { name: true } },
            workArea: { select: { id: true, code: true, name: true, countryCode: true } },
          },
          orderBy: employeeSort(query.sort),
          skip,
          take: query.pageSize,
        }),
        prisma.workArea.findMany({
          where: { employees: { some: scopeWhere } },
          select: { id: true, name: true, countryCode: true },
          orderBy: [{ countryCode: "asc" }, { name: "asc" }],
        }),
        prisma.department.findMany({
          where: { companyId: u.companyId },
          select: { name: true },
          orderBy: { name: "asc" },
        }),
      ]);

      const teams = Array.from(new Set(departments.map((d) => teamFromDepartmentName(d.name))))
        .filter(Boolean)
        .sort((a, b) => a.localeCompare(b, "zh-TW"));

      return {
        rows: rows.map((row) => ({
          id: row.id,
          email: row.email,
          name: row.name,
          phone: row.phone,
          role: row.role,
          deptId: row.deptId,
          deptName: row.department.name,
          active: row.active,
          createdAt: row.createdAt.toISOString(),
          workAreaId: row.workArea?.id ?? null,
          workAreaCode: row.workArea?.code ?? null,
          workAreaName: row.workArea?.name ?? null,
          countryCode: row.workArea?.countryCode ?? null,
        })),
        total,
        page: query.page,
        pageSize: query.pageSize,
        filterOptions: {
          countries: Array.from(new Set(workAreas.map((area) => area.countryCode.toLowerCase()))),
          workAreas: workAreas.map((area) => [area.id, area.name] as const),
          teams,
        },
      };
    },
  );

  // ── Employee CRUD (Admin 在自己 WorkArea 內維護員工) ─────────────────────────
  const createEmployeeSchema = z.object({
    email: z.string().email(),
    name: z.string().min(1).max(80),
    phone: z.string().max(40).optional(),
    deptId: z.string().min(1),
    role: z.enum(["EMPLOYEE", "MANAGER", "ADMIN"]).default("EMPLOYEE"),
    password: z.string().min(8).max(128).optional(),
  });

  const patchEmployeeSchema = z.object({
    name: z.string().min(1).max(80).optional(),
    phone: z.string().max(40).nullable().optional(),
    deptId: z.string().min(1).optional(),
    role: z.enum(["EMPLOYEE", "MANAGER", "ADMIN"]).optional(),
    active: z.boolean().optional(),
    // password: z.string().min(8).max(128).optional(),
  });

  async function resolveAdminWorkArea(
    sub: string,
    cachedWorkAreaId?: string | null,
  ): Promise<string | null> {
    if (cachedWorkAreaId !== undefined) return cachedWorkAreaId;
    const actor = await prisma.employee.findUnique({
      where: { id: sub },
      select: { workAreaId: true },
    });
    return actor?.workAreaId ?? null;
  }

  app.post(
    "/employees",
    { preHandler: [app.authenticate, requireRole(["ADMIN"])] },
    async (req, reply) => {
      const parsed = createEmployeeSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: "invalid_body", details: parsed.error.flatten() });
      }
      const u = req.user as { sub: string; companyId: string; workAreaId?: string | null };
      // Region admin → new employee inherits admin's WorkArea
      // Super-admin (no WorkArea) → new employee has no WorkArea (null, can be set later)
      const workAreaId = await resolveAdminWorkArea(u.sub, u.workAreaId);

      const dept = await prisma.department.findFirst({
        where: { id: parsed.data.deptId, companyId: u.companyId },
        select: { id: true },
      });
      if (!dept) return reply.code(400).send({ error: "invalid_dept" });

      const existing = await prisma.employee.findUnique({
        where: { email: parsed.data.email },
        select: { id: true },
      });
      if (existing) return reply.code(409).send({ error: "email_in_use" });

      const temporaryPassword = parsed.data.password || makeTemporaryPassword();
      const passwordHash = await bcrypt.hash(temporaryPassword, 10);
      const created = await prisma.employee.create({
        data: {
          email: parsed.data.email,
          name: parsed.data.name,
          phone: parsed.data.phone,
          role: parsed.data.role,
          deptId: parsed.data.deptId,
          companyId: u.companyId,
          workAreaId,
          passwordHash,
        },
        select: {
          id: true,
          email: true,
          name: true,
          phone: true,
          role: true,
          deptId: true,
          active: true,
        },
      });
      await prisma.auditLog.create({
        data: {
          actorId: u.sub,
          action: "employee.create",
          target: created.id,
          metadata: { email: created.email, role: created.role },
        },
      });
      return reply.code(201).send({
        ...created,
        temporaryPassword: parsed.data.password ? undefined : temporaryPassword,
      });
    },
  );

  app.patch(
    "/employees/:id",
    { preHandler: [app.authenticate, requireRole(["ADMIN"])] },
    async (req, reply) => {
      const parsed = patchEmployeeSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: "invalid_body", details: parsed.error.flatten() });
      }
      const { id } = req.params as { id: string };
      const u = req.user as { sub: string; companyId: string; workAreaId?: string | null };
      const workAreaId = await resolveAdminWorkArea(u.sub, u.workAreaId);

      // Super-admin (workAreaId null) can target any employee in the company.
      // Region admin can only target employees in their own WorkArea.
      const target = await prisma.employee.findFirst({
        where: workAreaId
          ? { id, companyId: u.companyId, workAreaId }
          : { id, companyId: u.companyId },
        select: { id: true, role: true },
      });
      if (!target) return reply.code(404).send({ error: "employee_not_found" });

      if (parsed.data.deptId) {
        const dept = await prisma.department.findFirst({
          where: { id: parsed.data.deptId, companyId: u.companyId },
          select: { id: true },
        });
        if (!dept) return reply.code(400).send({ error: "invalid_dept" });
      }

      const data: Record<string, unknown> = {};
      if (parsed.data.name !== undefined) data.name = parsed.data.name;
      if (parsed.data.phone !== undefined) data.phone = parsed.data.phone;
      if (parsed.data.deptId !== undefined) data.deptId = parsed.data.deptId;
      if (parsed.data.role !== undefined) data.role = parsed.data.role;
      if (parsed.data.active !== undefined) data.active = parsed.data.active;

      const updated = await prisma.employee.update({
        where: { id },
        data,
        select: {
          id: true,
          email: true,
          name: true,
          phone: true,
          role: true,
          deptId: true,
          active: true,
        },
      });
      await prisma.auditLog.create({
        data: {
          actorId: u.sub,
          action: "employee.update",
          target: id,
          metadata: Object.keys(parsed.data).reduce<Record<string, boolean>>((acc, k) => {
            acc[k] = true;
            return acc;
          }, {}),
        },
      });
      return updated;
    },
  );

  app.post(
    "/employees/:id/reset-password",
    { preHandler: [app.authenticate, requireRole(["ADMIN"])] },
    async (req, reply) => {
      const { id } = req.params as { id: string };
      const u = req.user as { sub: string; companyId: string; workAreaId?: string | null };
      const workAreaId = await resolveAdminWorkArea(u.sub, u.workAreaId);

      const target = await prisma.employee.findFirst({
        where: workAreaId
          ? { id, companyId: u.companyId, workAreaId }
          : { id, companyId: u.companyId },
        select: { id: true, email: true },
      });
      if (!target) return reply.code(404).send({ error: "employee_not_found" });

      const temporaryPassword = makeTemporaryPassword();
      const passwordHash = await bcrypt.hash(temporaryPassword, 10);
      await prisma.employee.update({
        where: { id },
        data: { passwordHash },
      });
      await prisma.auditLog.create({
        data: {
          actorId: u.sub,
          action: "employee.reset_password",
          target: id,
          metadata: { email: target.email },
        },
      });

      return { success: true, temporaryPassword };
    },
  );

  app.delete(
    "/employees/:id",
    { preHandler: [app.authenticate, requireRole(["ADMIN"])] },
    async (req, reply) => {
      const { id } = req.params as { id: string };
      const u = req.user as { sub: string; companyId: string; workAreaId?: string | null };
      if (id === u.sub) return reply.code(400).send({ error: "cannot_disable_self" });

      const workAreaId = await resolveAdminWorkArea(u.sub, u.workAreaId);

      const target = await prisma.employee.findFirst({
        where: workAreaId
          ? { id, companyId: u.companyId, workAreaId }
          : { id, companyId: u.companyId },
        select: { id: true },
      });
      if (!target) return reply.code(404).send({ error: "employee_not_found" });

      // Soft delete: keep audit/report trail intact, just deactivate the account.
      await prisma.employee.update({ where: { id }, data: { active: false } });
      await prisma.auditLog.create({
        data: { actorId: u.sub, action: "employee.disable", target: id },
      });
      return reply.code(204).send();
    },
  );

  app.get(
    "/departments",
    { preHandler: [app.authenticate, requireRole(["ADMIN"])] },
    async (req) => {
      const u = req.user as { companyId: string };
      return prisma.department.findMany({
        where: { companyId: u.companyId },
        select: { id: true, name: true, parentId: true },
        orderBy: { name: "asc" },
      });
    },
  );

  // Reminder activity — demonstrates the auto-reminder feature is alive
  app.get(
    "/events/:id/reminders",
    { preHandler: [app.authenticate, requireRole(["ADMIN"])] },
    async (req, reply) => {
      const { id: eventId } = req.params as { id: string };
      const u = req.user as { companyId: string };
      const event = await prisma.event.findFirst({
        where: { id: eventId, companyId: u.companyId },
        select: { id: true },
      });
      if (!event) return reply.code(404).send({ error: "event_not_found" });

      const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
      const grouped = await prisma.notificationLog.groupBy({
        by: ["channel", "status"],
        where: { eventId, createdAt: { gte: since } },
        _count: { _all: true },
      });
      const recent = await prisma.notificationLog.findMany({
        where: { eventId, createdAt: { gte: since } },
        select: {
          id: true,
          channel: true,
          status: true,
          createdAt: true,
          employee: { select: { name: true, email: true, role: true } },
        },
        orderBy: { createdAt: "desc" },
        take: 20,
      });
      return {
        summary: grouped.map((g) => ({
          channel: g.channel,
          status: g.status,
          count: g._count._all,
        })),
        recent,
      };
    },
  );

  // 員工修改個人密碼
  const changePasswordSchema = z.object({
    oldPassword: z.string().min(1),
    newPassword: z.string().min(8).max(128),
  });

  app.post("/auth/change-password", { preHandler: [app.authenticate] }, async (req, reply) => {
    const u = req.user as { sub: string };

    const parsed = changePasswordSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: "invalid_body", details: parsed.error.flatten() });
    }

    const employee = await prisma.employee.findUnique({
      where: { id: u.sub },
      select: { id: true, passwordHash: true, email: true },
    });
    if (!employee) return reply.code(404).send({ error: "user_not_found" });

    // 比對舊密碼是否正確
    const isMatch = await bcrypt.compare(parsed.data.oldPassword, employee.passwordHash);
    if (!isMatch) {
      return reply.code(400).send({ error: "incorrect_old_password" });
    }

    // 把新密碼雜湊 (Cost = 10)
    const newHash = await bcrypt.hash(parsed.data.newPassword, 10);

    // 更新進資料庫
    await prisma.employee.update({
      where: { id: u.sub },
      data: { passwordHash: newHash },
    });

    await prisma.auditLog.create({
      data: {
        actorId: u.sub,
        action: "employee.change_own_password",
        target: u.sub,
        metadata: { email: employee.email },
      },
    });

    return { success: true, message: "password_updated_successfully" };
  });
}
