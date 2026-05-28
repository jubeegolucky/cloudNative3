const BASE = "/api";

export const API_BASE = BASE;

function tokenHeader(): Record<string, string> {
  const t = localStorage.getItem("token");
  return t ? { Authorization: `Bearer ${t}` } : {};
}

async function req<T = any>(path: string, init: RequestInit = {}): Promise<T> {
  const hasBody = init.body !== undefined && init.body !== null;
  const res = await fetch(`${BASE}${path}`, {
    ...init,
    headers: {
      ...(hasBody ? { "Content-Type": "application/json" } : {}),
      ...tokenHeader(),
      ...(init.headers ?? {}),
    },
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: res.statusText }));
    throw new Error(err.error || `HTTP ${res.status}`);
  }
  if (res.status === 204 || res.headers.get("content-length") === "0") {
    return undefined as T;
  }
  return res.json();
}

export type User = {
  id: string;
  email: string;
  name: string;
  role: "EMPLOYEE" | "MANAGER" | "ADMIN";
  deptId: string;
  deptName: string;
  lang: string;
  workAreaId?: string | null;
  /** Seed `WorkArea.code` (e.g. us-ca, jp-yokohama) */
  workAreaCode?: string | null;
};

export type EventRow = {
  id: string;
  type: string;
  severity: string;
  title: string;
  description?: string | null;
  scope?: unknown;
  closed: boolean;
  startedAt: string;
};

export type StatsRow = {
  empId: string;
  name: string;
  email: string;
  phone: string | null;
  lineLinked: boolean;
  deptId: string;
  status: "SAFE" | "NEED_HELP" | "INJURED" | "UNREPORTED";
  message: string | null;
  location: string | null;
  reportedAt: string | null;
  escalation: {
    outcome: "CONTACTED" | "ACKNOWLEDGED" | "DISPATCHED" | "RESOLVED";
    channel: "PHONE" | "SMS" | "LINE" | "ON_SITE" | "OTHER";
    note: string | null;
    updatedAt: string;
    actorName: string;
  } | null;
};

export type StatsResponse = {
  event: {
    id: string;
    title: string;
    type: string;
    severity: string;
    closed: boolean;
    description?: string | null;
  };
  total: number;
  safe: number;
  needHelp: number;
  injured: number;
  unreported: number;
  percentReported: number;
  rows: StatsRow[];
};

export type DisasterNewsItem = {
  title: string;
  link: string;
  publishedAt: string;
  source: string;
  summary: string;
};

export type EmployeeRow = {
  id: string;
  email: string;
  name: string;
  phone: string | null;
  role: "EMPLOYEE" | "MANAGER" | "ADMIN";
  deptId: string;
  deptName?: string;
  active: boolean;
  createdAt?: string;
  workAreaId?: string | null;
  workAreaCode?: string | null;
  workAreaName?: string | null;
  countryCode?: string | null;
};

export type EmployeeListParams = Partial<{
  q: string;
  country: string;
  workAreaId: string;
  deptTeam: string;
  role: "ALL" | "EMPLOYEE" | "MANAGER" | "ADMIN";
  status: "ALL" | "ACTIVE" | "INACTIVE";
  sort: "NAME_ASC" | "NAME_DESC" | "ROLE" | "WORK_AREA" | "DEPT" | "NEWEST" | "OLDEST";
  page: number;
  pageSize: number;
}>;

export type EmployeeListResponse = {
  rows: EmployeeRow[];
  total: number;
  page: number;
  pageSize: number;
  filterOptions: {
    countries: string[];
    workAreas: Array<[string, string]>;
    teams: string[];
  };
};

export type DepartmentRow = {
  id: string;
  name: string;
  parentId: string | null;
};

export type ReminderActivityResponse = {
  summary: Array<{ channel: string; status: string; count: number }>;
  recent: Array<{
    id: string;
    channel: string;
    status: string;
    createdAt: string;
    employee: { name: string; email: string; role: string };
  }>;
};

export type IncidentTimelineRow = {
  id: string;
  kind: "audit" | "report" | "notification";
  title: string;
  detail: Record<string, unknown> | null;
  actorName: string;
  createdAt: string;
};

export type AuditLogRow = {
  id: string;
  action: string;
  target: string | null;
  metadata: unknown;
  createdAt: string;
  actor: { name: string; email: string; role: string };
};

export type DemoResetResponse = {
  ok: boolean;
  workArea: { id: string; code: string; name: string };
  accounts: {
    admin: string;
    employee: string;
    manager: string;
    superAdmin: string;
    password: string;
  };
  events: {
    unreported: { id: string; title: string; severity: string };
    reported: { id: string; title: string; severity: string; employeeStatus: string };
  };
  line: { be1Bound: boolean };
};

export type DemoLoadTestResponse = {
  ok: boolean;
  mode: "queue_surge";
  event: { id: string; title: string };
  requested: number;
  accepted: number;
  failed: number;
  employeesTargeted: number;
  enqueueDurationMs: number;
  latencyMs: {
    min: number;
    avg: number;
    p50: number;
    p95: number;
    p99: number;
    max: number;
  };
  queue: {
    before: Record<string, number>;
    after: Record<string, number>;
    drained: boolean;
    drainWaitMs: number;
    settledCounts: Record<string, number>;
  };
};

export type SystemStatusResponse = {
  api: {
    ok: boolean;
    now: string;
    uptimeSeconds: number;
    env?: string;
    commit?: string | null;
    version?: string | null;
    reminderScheduleEnabled?: boolean;
    reminderIntervalMs?: number;
  };
  scope?: {
    mode: "GLOBAL" | "WORK_AREA";
    workAreaId: string | null;
    label: string | null;
  };
  reminderSchedule?: {
    enabled: boolean;
    intervalMs: number;
    repeatableKey: string | null;
    nextRunAt: string | null;
  };
  deps: {
    db: { ok: boolean; latencyMs?: number; error?: string };
    redis: { ok: boolean; latencyMs?: number; error?: string };
  };
  queues: {
    report: Record<string, number>;
    reminder: Record<string, number>;
  };
  counts: {
    events: { open: number; closed: number };
    employees: { active: number };
    workAreas?: {
      total: number;
      rows: Array<{
        code: string;
        name: string;
        countryCode: string;
        activeEmployees: number;
      }>;
    };
    notifications24h: number;
  };
  latestReminderAt: string | null;
};

export type WorkAreaRow = {
  id: string;
  code: string;
  name: string;
  countryCode: string;
  activeEmployees: number;
};

export type EmployeeCreatePayload = {
  email: string;
  name: string;
  phone?: string;
  deptId: string;
  role: "EMPLOYEE" | "MANAGER" | "ADMIN";
  password?: string;
};

export type EmployeePatchPayload = Partial<{
  name: string;
  phone: string | null;
  deptId: string;
  role: "EMPLOYEE" | "MANAGER" | "ADMIN";
  active: boolean;
  password: string;
}>;

export const api = {
  login: (email: string, password: string) =>
    req<{ token: string; user: User }>("/sessions", {
      method: "POST",
      body: JSON.stringify({ email, password }),
    }),
  me: () => req<User>("/me"),
  openEvents: () => req<EventRow[]>("/events?closed=false"),
  submitReport: (eventId: string, status: string, message?: string, location?: string) =>
    req<{ accepted: boolean }>(`/events/${eventId}/reports`, {
      method: "POST",
      body: JSON.stringify({ status, message, location }),
    }),
  stats: (eventId: string) => req<StatsResponse>(`/events/${eventId}/stats`),
  updateEscalation: (
    eventId: string,
    empId: string,
    data: {
      outcome: "CONTACTED" | "ACKNOWLEDGED" | "DISPATCHED" | "RESOLVED";
      channel?: "PHONE" | "SMS" | "LINE" | "ON_SITE" | "OTHER";
      note?: string | null;
    },
  ) =>
    req(`/events/${eventId}/escalations/${empId}`, {
      method: "POST",
      body: JSON.stringify(data),
    }),
  sendLinePush: (eventId: string, empId: string) =>
    req<{
      sent: boolean;
      channel: "LINE";
      requestId: string | null;
      notificationId: string;
      createdAt: string;
    }>(`/events/${eventId}/line/${empId}`, { method: "POST" }),
  eventTimeline: (eventId: string) => req<IncidentTimelineRow[]>(`/events/${eventId}/timeline`),
  myReports: () => req<any[]>("/me/reports"),
  adminEvents: () => req<EventRow[]>("/events"),
  createEvent: (data: {
    type: string;
    severity: string;
    title: string;
    description?: string;
    startedAt?: string;
    scope?: any;
  }) =>
    req<EventRow>("/events", {
      method: "POST",
      body: JSON.stringify({ scope: { all: true }, ...data }),
    }),
  closeEvent: (id: string) =>
    req(`/events/${id}`, { method: "PATCH", body: JSON.stringify({ closed: true }) }),
  reopenEvent: (id: string) =>
    req(`/events/${id}`, { method: "PATCH", body: JSON.stringify({ closed: false }) }),
  adminDisasterNews: (workAreaId?: string) => {
    const suffix =
      workAreaId && workAreaId !== "ALL" ? `?workAreaId=${encodeURIComponent(workAreaId)}` : "";
    return req<{
      items: DisasterNewsItem[];
      fetchedAt: string;
      region?: { countryCode: string; workAreaCode: string | null; workAreaName: string | null };
    }>(`/feeds/disaster-news${suffix}`);
  },
  adminWorkAreas: () => req<WorkAreaRow[]>("/work-areas"),
  adminEmployees: (params: EmployeeListParams = {}) => {
    const qs = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) {
      if (value === undefined || value === null || value === "") continue;
      qs.set(key, String(value));
    }
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return req<EmployeeListResponse>(`/employees${suffix}`);
  },
  adminDepartments: () => req<DepartmentRow[]>("/departments"),
  adminCreateEmployee: (data: EmployeeCreatePayload) =>
    req<EmployeeRow & { temporaryPassword?: string }>("/employees", {
      method: "POST",
      body: JSON.stringify(data),
    }),
  adminUpdateEmployee: (id: string, data: EmployeePatchPayload) =>
    req<EmployeeRow>(`/employees/${id}`, { method: "PATCH", body: JSON.stringify(data) }),
  adminResetPassword: (id: string) =>
    req<{ success: boolean; temporaryPassword: string }>(`/employees/${id}/reset-password`, {
      method: "POST",
    }),
  adminDisableEmployee: (id: string) => req<void>(`/employees/${id}`, { method: "DELETE" }),
  adminTriggerReminders: () =>
    req<{ accepted: boolean; jobId: string }>("/reminders/trigger", { method: "POST" }),
  adminSetReminderSchedule: (data: { enabled: boolean; intervalMs?: number }) =>
    req<NonNullable<SystemStatusResponse["reminderSchedule"]>>("/reminders/schedule", {
      method: "POST",
      body: JSON.stringify(data),
    }),
  adminReminders: (eventId: string) =>
    req<ReminderActivityResponse>(`/events/${eventId}/reminders`),
  adminSystemStatus: () => req<SystemStatusResponse>("/system-status"),
  adminAuditLogs: () => req<AuditLogRow[]>("/audit-logs?limit=20"),
  adminResetDemo: () => req<DemoResetResponse>("/demo/reset", { method: "POST" }),
  adminRunDemoLoadTest: (requests = 300) =>
    req<DemoLoadTestResponse>("/demo/load-test", {
      method: "POST",
      body: JSON.stringify({ requests }),
    }),
};
