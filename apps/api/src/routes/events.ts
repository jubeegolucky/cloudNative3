import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  eventVisibleToWorkArea,
  eventWorkAreaIds,
  normalizeEventScopeForActor,
  prisma,
  type Prisma,
} from "@nc/db";
import { env } from "../env.js";
import { reportQueue, triggerReminderScanNow, type ReportJob } from "../queue.js";
import { isLineConfigured, LineApiError, pushLineText } from "../lib/line.js";

const createEventSchema = z.object({
  type: z.enum(["EARTHQUAKE", "TYPHOON", "FIRE", "SECURITY", "OTHER"]),
  severity: z.enum(["LOW", "MEDIUM", "HIGH", "CRITICAL"]).default("MEDIUM"),
  title: z.string().min(1),
  scope: z.record(z.any()).default({ all: true }),
  description: z.string().max(1000).optional().nullable(),
  startedAt: z.coerce.date().optional(),
});

const patchEventSchema = z.object({
  closed: z.boolean(),
});

const createReportSchema = z.object({
  status: z.enum(["SAFE", "NEED_HELP", "INJURED"]),
  message: z.string().max(500).optional(),
  location: z.string().max(200).optional(),
});

const escalationSchema = z.object({
  outcome: z.enum(["CONTACTED", "ACKNOWLEDGED", "DISPATCHED", "RESOLVED"]),
  channel: z.enum(["PHONE", "SMS", "LINE", "ON_SITE", "OTHER"]).default("PHONE"),
  note: z.string().max(500).optional().nullable(),
});

type DashboardUser = {
  sub: string;
  role: "EMPLOYEE" | "MANAGER" | "ADMIN";
  companyId: string;
  deptId: string;
  workAreaId?: string | null;
};

type EventForScope = { companyId: string; scope: Prisma.JsonValue };

function metadataRecord(value: Prisma.JsonValue | null): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function requireRole(roles: string[]) {
  return async (req: any, reply: any) => {
    const u = req.user as { role: string };
    if (!roles.includes(u.role)) return reply.code(403).send({ error: "forbidden" });
  };
}

/** Dashboard table: admins first, then managers, then employees; tie-break by email. */
const DASHBOARD_ROLE_ORDER: Record<string, number> = { ADMIN: 0, MANAGER: 1, EMPLOYEE: 2 };

function sortEmployeesForDashboard<T extends { role: string; email: string }>(emps: T[]): T[] {
  return [...emps].sort((a, b) => {
    const ra = DASHBOARD_ROLE_ORDER[a.role] ?? 99;
    const rb = DASHBOARD_ROLE_ORDER[b.role] ?? 99;
    if (ra !== rb) return ra - rb;
    return a.email.localeCompare(b.email);
  });
}

const REPORT_STATUS_LABELS: Record<string, string> = {
  SAFE: "安全",
  NEED_HELP: "需要協助",
  INJURED: "受傷",
  UNREPORTED: "未回報",
};

function buildLinePushMessage(input: {
  eventId: string;
  eventTitle: string;
  eventSeverity?: string | null;
  eventDescription?: string | null;
  employeeName: string;
  status: string;
  location?: string | null;
  message?: string | null;
}) {
  const heading =
    input.status === "UNREPORTED" ? "【NC Safety 新事件通知】" : "【NC Safety 安否確認】";
  const lines = [
    heading,
    `事件：${input.eventTitle}`,
    ...(input.eventSeverity ? [`嚴重度：${input.eventSeverity}`] : []),
    `對象：${input.employeeName}`,
    `目前狀態：${REPORT_STATUS_LABELS[input.status] ?? input.status}`,
  ];
  if (input.eventDescription) lines.push(`說明：${compactForLine(input.eventDescription, 180)}`);
  if (input.location) lines.push(`位置：${input.location}`);
  if (input.message) lines.push(`備註：${input.message}`);
  lines.push(`系統連結：${eventLink(input.eventId)}`);
  lines.push("請立即進入系統完成或更新安否回報；如需協助，請留在安全地點等待主管聯繫。");
  return lines.join("\n");
}

function compactForLine(text: string, maxLength: number): string {
  const normalized = text.replace(/\s+/g, " ").trim();
  return normalized.length > maxLength ? `${normalized.slice(0, maxLength - 3)}...` : normalized;
}

function trimTrailingSlashes(value: string): string {
  let end = value.length;
  while (end > 0 && value[end - 1] === "/") end--;
  return value.slice(0, end);
}

function eventLink(eventId: string): string {
  const base = trimTrailingSlashes(env.PUBLIC_APP_URL || `${"http"}://161.33.203.246`);
  return `${base}/?eventId=${encodeURIComponent(eventId)}`;
}

async function autoPushLineForCreatedEvent(
  app: FastifyInstance,
  actorId: string,
  event: {
    id: string;
    companyId: string;
    title: string;
    severity: string;
    description: string | null;
    scope: Prisma.JsonValue;
  },
) {
  if (!env.LINE_AUTO_PUSH_ON_EVENT_CREATE || !isLineConfigured()) return;

  const targetWhere: Prisma.EmployeeWhereInput = {
    companyId: event.companyId,
    active: true,
    role: { not: "ADMIN" },
    lineUserId: { not: null },
  };
  const workAreaIds = eventWorkAreaIds(event.scope);
  if (workAreaIds && workAreaIds.length > 0) {
    targetWhere.workAreaId = { in: workAreaIds };
  }

  const targets = await prisma.employee.findMany({
    where: targetWhere,
    select: { id: true, name: true, email: true, lineUserId: true },
    orderBy: { email: "asc" },
  });
  if (targets.length === 0) return;

  const settled = await Promise.allSettled(
    targets.map(async (target) => {
      if (!target.lineUserId) throw new Error("LINE account is not bound");
      const message = buildLinePushMessage({
        eventId: event.id,
        eventTitle: event.title,
        eventSeverity: event.severity,
        eventDescription: event.description,
        employeeName: target.name,
        status: "UNREPORTED",
      });
      return pushLineText(target.lineUserId, message);
    }),
  );

  let sent = 0;
  let failed = 0;
  await Promise.all(
    settled.map((result, index) => {
      const target = targets[index]!;
      if (result.status === "fulfilled") {
        sent++;
        return prisma.notificationLog.create({
          data: { eventId: event.id, empId: target.id, channel: "LINE", status: "SENT" },
        });
      }
      failed++;
      const message = result.reason instanceof Error ? result.reason.message : "LINE push failed";
      return prisma.notificationLog.create({
        data: {
          eventId: event.id,
          empId: target.id,
          channel: "LINE",
          status: "FAILED",
          lastError: message,
        },
      });
    }),
  );
  await prisma.auditLog.create({
    data: {
      actorId,
      action: "event.line_auto_push",
      target: event.id,
      metadata: { attempted: targets.length, sent, failed, appUrl: env.PUBLIC_APP_URL },
    },
  });
  if (failed > 0) {
    app.log.warn({ eventId: event.id, sent, failed }, "event LINE auto-push had failures");
  }
}

/**
 * Tiny in-memory cache for "is this event open + in my company".
 * Cuts the per-/reports Neon round-trip (Tokyo↔Singapore ~70ms) out of the hot path
 * so 削峰設計 actually benefits from being non-DB. Event lifecycle (open/close) is
 * minutes-to-hours, 30s TTL is more than enough freshness.
 */
type CachedEvent = { companyId: string; closed: boolean; scope: unknown };
const eventCache = new Map<string, { expiresAt: number; value: CachedEvent | null }>();
const EVENT_CACHE_TTL_MS = 30_000;

async function getEventCached(eventId: string): Promise<CachedEvent | null> {
  const hit = eventCache.get(eventId);
  if (hit && hit.expiresAt > Date.now()) return hit.value;
  const event = await prisma.event.findUnique({
    where: { id: eventId },
    select: { companyId: true, closed: true, scope: true },
  });
  eventCache.set(eventId, { expiresAt: Date.now() + EVENT_CACHE_TTL_MS, value: event });
  return event;
}

async function resolveActorWorkArea(
  actorId: string,
  cachedWorkAreaId?: string | null,
): Promise<string | null> {
  if (cachedWorkAreaId !== undefined) return cachedWorkAreaId;
  const actor = await prisma.employee.findUnique({
    where: { id: actorId },
    select: { workAreaId: true },
  });
  return actor?.workAreaId ?? null;
}

async function validateWorkAreasExist(workAreaIds: string[]): Promise<boolean> {
  if (workAreaIds.length === 0) return true;
  const count = await prisma.workArea.count({ where: { id: { in: workAreaIds } } });
  return count === new Set(workAreaIds).size;
}

async function descendantDeptIds(rootId: string): Promise<string[]> {
  const ids: string[] = [rootId];
  let frontier = [rootId];
  while (frontier.length) {
    const kids = await prisma.department.findMany({
      where: { parentId: { in: frontier } },
      select: { id: true },
    });
    const kidIds = kids.map((k) => k.id);
    if (kidIds.length === 0) break;
    ids.push(...kidIds);
    frontier = kidIds;
  }
  return ids;
}

async function scopedEmployeeWhereForEvent(
  user: DashboardUser,
  event: EventForScope,
): Promise<Prisma.EmployeeWhereInput> {
  const empWhere: Prisma.EmployeeWhereInput = { companyId: user.companyId, active: true };
  const scopedWorkAreaIds = eventWorkAreaIds(event.scope);
  if (scopedWorkAreaIds && scopedWorkAreaIds.length > 0) {
    empWhere.workAreaId = { in: scopedWorkAreaIds };
  }
  if (user.role === "EMPLOYEE") {
    empWhere.id = user.sub;
  } else if (user.role === "MANAGER") {
    const deptIds = await descendantDeptIds(user.deptId);
    empWhere.deptId = { in: deptIds };
  } else if (user.role === "ADMIN") {
    let workAreaId = user.workAreaId;
    if (workAreaId === undefined) {
      const actor = await prisma.employee.findUnique({
        where: { id: user.sub },
        select: { workAreaId: true },
      });
      workAreaId = actor?.workAreaId ?? null;
    }
    if (workAreaId) {
      empWhere.workAreaId = workAreaId;
    }
  }
  return empWhere;
}

export async function eventRoutes(app: FastifyInstance) {
  // Register specific paths before generic /events/:id
  app.get("/events/:id/stats", { preHandler: [app.authenticate] }, async (req, reply) => {
    const user = req.user as DashboardUser;
    const { id: eventId } = req.params as { id: string };

    const event = await prisma.event.findUnique({ where: { id: eventId } });
    if (!event || event.companyId !== user.companyId) {
      return reply.code(404).send({ error: "event_not_found" });
    }
    const requesterCanSeeScopedEvent = eventVisibleToWorkArea(event.scope, user.workAreaId);
    if (!requesterCanSeeScopedEvent && (user.role !== "ADMIN" || user.workAreaId)) {
      return reply.code(404).send({ error: "event_not_found" });
    }

    const empWhere = await scopedEmployeeWhereForEvent(user, event);

    const scopedEmps = sortEmployeesForDashboard(
      await prisma.employee.findMany({
        where: empWhere,
        select: {
          id: true,
          name: true,
          email: true,
          phone: true,
          lineUserId: true,
          deptId: true,
          role: true,
        },
      }),
    );
    const empIds = scopedEmps.map((e) => e.id);

    const [reports, escalationLogs] = await Promise.all([
      prisma.report.findMany({
        where: { eventId, empId: { in: empIds } },
        select: { empId: true, status: true, reportedAt: true, message: true, location: true },
      }),
      prisma.auditLog.findMany({
        where: { target: eventId, action: "response.escalation_update" },
        select: {
          createdAt: true,
          metadata: true,
          actor: { select: { name: true, email: true } },
        },
        orderBy: { createdAt: "desc" },
        take: 500,
      }),
    ]);
    const reportMap = new Map(reports.map((r) => [r.empId, r]));
    const escalationByEmp = new Map<
      string,
      {
        outcome: string;
        channel: string;
        note: string | null;
        updatedAt: string;
        actorName: string;
      }
    >();
    for (const row of escalationLogs) {
      const metadata = metadataRecord(row.metadata);
      const empId = typeof metadata?.empId === "string" ? metadata.empId : null;
      if (!empId || escalationByEmp.has(empId)) continue;
      escalationByEmp.set(empId, {
        outcome: typeof metadata?.outcome === "string" ? metadata.outcome : "CONTACTED",
        channel: typeof metadata?.channel === "string" ? metadata.channel : "OTHER",
        note: typeof metadata?.note === "string" ? metadata.note : null,
        updatedAt: row.createdAt.toISOString(),
        actorName: row.actor.name || row.actor.email,
      });
    }

    let safe = 0,
      needHelp = 0,
      injured = 0,
      unreported = 0;
    const rows = scopedEmps.map((e) => {
      const r = reportMap.get(e.id);
      if (!r) unreported++;
      else if (r.status === "SAFE") safe++;
      else if (r.status === "NEED_HELP") needHelp++;
      else if (r.status === "INJURED") injured++;
      return {
        empId: e.id,
        name: e.name,
        email: e.email,
        phone: e.phone,
        lineLinked: Boolean(e.lineUserId),
        deptId: e.deptId,
        status: r?.status ?? "UNREPORTED",
        message: r?.message ?? null,
        location: r?.location ?? null,
        reportedAt: r?.reportedAt ?? null,
        escalation: escalationByEmp.get(e.id) ?? null,
      };
    });

    const total = scopedEmps.length;
    const reported = total - unreported;
    return {
      event: {
        id: event.id,
        title: event.title,
        type: event.type,
        severity: event.severity,
        closed: event.closed,
        description: event.description ?? null,
      },
      total,
      safe,
      needHelp,
      injured,
      unreported,
      percentReported: total === 0 ? 0 : Math.round((reported / total) * 10000) / 100,
      rows,
    };
  });

  app.post(
    "/events/:eventId/escalations/:empId",
    { preHandler: [app.authenticate, requireRole(["MANAGER", "ADMIN"])] },
    async (req, reply) => {
      const parsed = escalationSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: "invalid_body", details: parsed.error.flatten() });
      }
      const { eventId, empId } = req.params as { eventId: string; empId: string };
      const user = req.user as DashboardUser;
      const event = await prisma.event.findUnique({ where: { id: eventId } });
      if (!event || event.companyId !== user.companyId) {
        return reply.code(404).send({ error: "event_not_found" });
      }
      if (
        !eventVisibleToWorkArea(event.scope, user.workAreaId) &&
        (user.role !== "ADMIN" || user.workAreaId)
      ) {
        return reply.code(404).send({ error: "event_not_found" });
      }

      const empWhere = await scopedEmployeeWhereForEvent(user, event);
      const target = await prisma.employee.findFirst({
        where: { ...empWhere, id: empId },
        select: { id: true },
      });
      if (!target) return reply.code(404).send({ error: "employee_not_found" });

      const log = await prisma.auditLog.create({
        data: {
          actorId: user.sub,
          action: "response.escalation_update",
          target: eventId,
          metadata: {
            eventId,
            empId,
            outcome: parsed.data.outcome,
            channel: parsed.data.channel,
            note: parsed.data.note ?? null,
          },
        },
        select: {
          id: true,
          createdAt: true,
          metadata: true,
          actor: { select: { name: true, email: true } },
        },
      });
      return {
        id: log.id,
        createdAt: log.createdAt.toISOString(),
        actorName: log.actor.name || log.actor.email,
        ...parsed.data,
      };
    },
  );

  app.post(
    "/events/:eventId/line/:empId",
    { preHandler: [app.authenticate, requireRole(["MANAGER", "ADMIN"])] },
    async (req, reply) => {
      if (!isLineConfigured()) {
        return reply.code(503).send({ error: "line_not_configured" });
      }

      const { eventId, empId } = req.params as { eventId: string; empId: string };
      const user = req.user as DashboardUser;
      const event = await prisma.event.findUnique({ where: { id: eventId } });
      if (!event || event.companyId !== user.companyId) {
        return reply.code(404).send({ error: "event_not_found" });
      }
      if (
        !eventVisibleToWorkArea(event.scope, user.workAreaId) &&
        (user.role !== "ADMIN" || user.workAreaId)
      ) {
        return reply.code(404).send({ error: "event_not_found" });
      }

      const empWhere = await scopedEmployeeWhereForEvent(user, event);
      const target = await prisma.employee.findFirst({
        where: { ...empWhere, id: empId },
        select: { id: true, name: true, email: true, lineUserId: true },
      });
      if (!target) return reply.code(404).send({ error: "employee_not_found" });

      const report = await prisma.report.findUnique({
        where: { eventId_empId: { eventId, empId } },
        select: { status: true, location: true, message: true },
      });
      const message = buildLinePushMessage({
        eventId,
        eventTitle: event.title,
        eventSeverity: event.severity,
        eventDescription: event.description,
        employeeName: target.name,
        status: report?.status ?? "UNREPORTED",
        location: report?.location,
        message: report?.message,
      });

      if (!target.lineUserId) {
        await prisma.notificationLog.create({
          data: {
            eventId,
            empId,
            channel: "LINE",
            status: "FAILED",
            lastError: "LINE account is not bound",
          },
        });
        return reply.code(409).send({ error: "line_not_bound" });
      }

      try {
        const lineResult = await pushLineText(target.lineUserId, message);
        const [notification] = await Promise.all([
          prisma.notificationLog.create({
            data: { eventId, empId, channel: "LINE", status: "SENT" },
            select: { id: true, createdAt: true },
          }),
          prisma.auditLog.create({
            data: {
              actorId: user.sub,
              action: "response.escalation_update",
              target: eventId,
              metadata: {
                eventId,
                empId,
                outcome: "CONTACTED",
                channel: "LINE",
                note: "LINE push sent",
                lineRequestId: lineResult.requestId,
              },
            },
          }),
        ]);

        return {
          sent: true,
          channel: "LINE",
          requestId: lineResult.requestId,
          notificationId: notification.id,
          createdAt: notification.createdAt.toISOString(),
        };
      } catch (err) {
        const message = err instanceof Error ? err.message : "LINE push failed";
        await prisma.notificationLog.create({
          data: {
            eventId,
            empId,
            channel: "LINE",
            status: "FAILED",
            lastError: message,
          },
        });
        if (err instanceof LineApiError) {
          return reply.code(502).send({
            error: "line_push_failed",
            status: err.status,
            requestId: err.requestId,
            message: err.message,
          });
        }
        return reply.code(502).send({ error: "line_push_failed", message });
      }
    },
  );

  app.get(
    "/events/:id/timeline",
    { preHandler: [app.authenticate, requireRole(["MANAGER", "ADMIN"])] },
    async (req, reply) => {
      const user = req.user as DashboardUser;
      const { id: eventId } = req.params as { id: string };
      const event = await prisma.event.findUnique({ where: { id: eventId } });
      if (!event || event.companyId !== user.companyId) {
        return reply.code(404).send({ error: "event_not_found" });
      }
      if (
        !eventVisibleToWorkArea(event.scope, user.workAreaId) &&
        (user.role !== "ADMIN" || user.workAreaId)
      ) {
        return reply.code(404).send({ error: "event_not_found" });
      }

      const empWhere = await scopedEmployeeWhereForEvent(user, event);
      const scopedEmps = await prisma.employee.findMany({
        where: empWhere,
        select: { id: true },
      });
      const empIds = scopedEmps.map((emp) => emp.id);
      const [audits, reports, notifications] = await Promise.all([
        prisma.auditLog.findMany({
          where: { target: eventId },
          select: {
            id: true,
            action: true,
            metadata: true,
            createdAt: true,
            actor: { select: { name: true, email: true } },
          },
          orderBy: { createdAt: "desc" },
          take: 30,
        }),
        prisma.report.findMany({
          where: { eventId, empId: { in: empIds } },
          select: {
            id: true,
            status: true,
            location: true,
            message: true,
            reportedAt: true,
            employee: { select: { name: true, email: true } },
          },
          orderBy: { reportedAt: "desc" },
          take: 30,
        }),
        prisma.notificationLog.findMany({
          where: { eventId, empId: { in: empIds } },
          select: {
            id: true,
            channel: true,
            status: true,
            createdAt: true,
            employee: { select: { name: true, email: true } },
          },
          orderBy: { createdAt: "desc" },
          take: 30,
        }),
      ]);

      const auditEntries = audits.map((row) => ({
        id: `audit-${row.id}`,
        kind: "audit",
        title: row.action,
        detail: metadataRecord(row.metadata),
        actorName: row.actor.name || row.actor.email,
        createdAt: row.createdAt.toISOString(),
      }));
      const reportEntries = reports.map((row) => ({
        id: `report-${row.id}`,
        kind: "report",
        title: `${row.employee.name} 回報 ${row.status}`,
        detail: { location: row.location, message: row.message },
        actorName: row.employee.name || row.employee.email,
        createdAt: row.reportedAt.toISOString(),
      }));
      const notificationEntries = notifications.map((row) => ({
        id: `notification-${row.id}`,
        kind: "notification",
        title: `${row.channel} ${row.status}`,
        detail: { employee: row.employee.name || row.employee.email },
        actorName: row.employee.name || row.employee.email,
        createdAt: row.createdAt.toISOString(),
      }));

      return [...auditEntries, ...reportEntries, ...notificationEntries]
        .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
        .slice(0, 25);
    },
  );

  app.post("/events/:eventId/reports", { preHandler: [app.authenticate] }, async (req, reply) => {
    const parsed = createReportSchema.safeParse(req.body);
    if (!parsed.success) {
      return reply.code(400).send({ error: "invalid_body", details: parsed.error.flatten() });
    }
    const { eventId } = req.params as { eventId: string };
    const user = req.user as { sub: string; companyId: string; workAreaId?: string | null };
    const cached = await getEventCached(eventId);
    if (!cached || cached.companyId !== user.companyId || cached.closed) {
      return reply.code(404).send({ error: "event_not_found" });
    }
    if (!eventVisibleToWorkArea(cached.scope, user.workAreaId)) {
      return reply.code(404).send({ error: "event_not_found" });
    }
    const job: ReportJob = {
      eventId,
      empId: user.sub,
      status: parsed.data.status,
      message: parsed.data.message,
      location: parsed.data.location,
      reportedAt: new Date().toISOString(),
    };
    await reportQueue.add("report", job);
    return reply.code(202).send({ accepted: true });
  });

  app.get("/events", { preHandler: [app.authenticate] }, async (req, reply) => {
    const user = req.user as { role: string; companyId: string; workAreaId?: string | null };
    const closedParam = (req.query as { closed?: string }).closed;

    if (user.role !== "ADMIN") {
      if (closedParam === "true") {
        return reply.code(403).send({ error: "forbidden" });
      }
      const rows = await prisma.event.findMany({
        where: { companyId: user.companyId, closed: false },
        orderBy: { startedAt: "desc" },
      });
      return rows.filter((row) => eventVisibleToWorkArea(row.scope, user.workAreaId));
    }

    if (closedParam === undefined) {
      const rows = await prisma.event.findMany({
        where: { companyId: user.companyId },
        orderBy: { startedAt: "desc" },
      });
      return user.workAreaId
        ? rows.filter((row) => eventVisibleToWorkArea(row.scope, user.workAreaId))
        : rows;
    }
    if (closedParam !== "true" && closedParam !== "false") {
      return reply.code(400).send({ error: "invalid_query", hint: "closed must be true or false" });
    }
    const rows = await prisma.event.findMany({
      where: { companyId: user.companyId, closed: closedParam === "true" },
      orderBy: { startedAt: "desc" },
    });
    return user.workAreaId
      ? rows.filter((row) => eventVisibleToWorkArea(row.scope, user.workAreaId))
      : rows;
  });

  app.post(
    "/events",
    { preHandler: [app.authenticate, requireRole(["ADMIN"])] },
    async (req, reply) => {
      const parsed = createEventSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: "invalid_body", details: parsed.error.flatten() });
      }
      const u = req.user as { sub: string; companyId: string; workAreaId?: string | null };
      const actorWorkAreaId = await resolveActorWorkArea(u.sub, u.workAreaId);
      const scope = normalizeEventScopeForActor(parsed.data.scope, actorWorkAreaId);
      const scopedWorkAreaIds = eventWorkAreaIds(scope) ?? [];
      if (!(await validateWorkAreasExist(scopedWorkAreaIds))) {
        return reply.code(400).send({ error: "invalid_work_area_scope" });
      }

      const eventData = { ...parsed.data, scope };
      const ev = await prisma.event.create({
        data: { ...eventData, createdBy: u.sub, companyId: u.companyId },
      });
      await prisma.auditLog.create({
        data: { actorId: u.sub, action: "event.create", target: ev.id, metadata: eventData },
      });
      try {
        await autoPushLineForCreatedEvent(app, u.sub, ev);
      } catch (err) {
        app.log.warn({ err, eventId: ev.id }, "event LINE auto-push failed");
      }
      return reply.code(201).send(ev);
    },
  );

  app.patch(
    "/events/:id",
    { preHandler: [app.authenticate, requireRole(["ADMIN"])] },
    async (req, reply) => {
      const parsed = patchEventSchema.safeParse(req.body);
      if (!parsed.success) {
        return reply.code(400).send({ error: "invalid_body", details: parsed.error.flatten() });
      }
      const { id } = req.params as { id: string };
      const u = req.user as { sub: string; companyId: string };
      const target = await prisma.event.findFirst({ where: { id, companyId: u.companyId } });
      if (!target) return reply.code(404).send({ error: "event_not_found" });

      const { closed } = parsed.data;
      const ev = await prisma.event.update({
        where: { id },
        data: closed ? { closed: true, endedAt: new Date() } : { closed: false, endedAt: null },
      });
      eventCache.delete(id);
      await prisma.auditLog.create({
        data: {
          actorId: u.sub,
          action: closed ? "event.close" : "event.reopen",
          target: id,
        },
      });
      return ev;
    },
  );

  // Manual demo trigger for reminder.scan. Region admins scan their own work area;
  // super-admins scan the whole company. The env-controlled schedule can run globally.
  app.post(
    "/reminders/trigger",
    { preHandler: [app.authenticate, requireRole(["ADMIN"])] },
    async (req, reply) => {
      const u = req.user as { sub: string; companyId: string; workAreaId?: string | null };
      let workAreaId = u.workAreaId;
      if (workAreaId === undefined) {
        const actor = await prisma.employee.findUnique({
          where: { id: u.sub },
          select: { workAreaId: true },
        });
        workAreaId = actor?.workAreaId ?? null;
      }
      const jobId = await triggerReminderScanNow({
        actorId: u.sub,
        companyId: u.companyId,
        workAreaId,
      });
      await prisma.auditLog.create({
        data: {
          actorId: u.sub,
          action: "reminder.trigger",
          target: jobId,
          metadata: { companyId: u.companyId, workAreaId },
        },
      });
      return reply.code(202).send({ accepted: true, jobId });
    },
  );
}
