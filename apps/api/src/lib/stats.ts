// Pure functions — unit-testable without DB
export type ReportStatus = "SAFE" | "NEED_HELP" | "INJURED" | "UNREPORTED";

export type StatsInput = {
  empIds: string[];
  reports: { empId: string; status: "SAFE" | "NEED_HELP" | "INJURED" }[];
};

export type StatsOutput = {
  total: number;
  safe: number;
  needHelp: number;
  injured: number;
  unreported: number;
  percentReported: number;
};

export function computeStats({ empIds, reports }: StatsInput): StatsOutput {
  const map = new Map(reports.map((r) => [r.empId, r.status]));
  let safe = 0,
    needHelp = 0,
    injured = 0,
    unreported = 0;
  for (const id of empIds) {
    const s = map.get(id);
    if (!s) unreported++;
    else if (s === "SAFE") safe++;
    else if (s === "NEED_HELP") needHelp++;
    else if (s === "INJURED") injured++;
  }
  const total = empIds.length;
  return {
    total,
    safe,
    needHelp,
    injured,
    unreported,
    percentReported: total === 0 ? 0 : Math.round(((total - unreported) / total) * 1000) / 10,
  };
}

// Role-based visibility: which emp IDs can a requester see?
export type Role = "EMPLOYEE" | "MANAGER" | "ADMIN";

export function scopeVisibleEmpIds(params: {
  requesterRole: Role;
  requesterId: string;
  requesterDeptId: string;
  /** When set, ADMIN only sees employees in this work area. */
  requesterWorkAreaId?: string | null;
  allEmployees: { id: string; deptId: string; workAreaId?: string | null }[];
  deptDescendants: Record<string, string[]>; // deptId -> [descendant dept ids incl self]
}): string[] {
  const {
    requesterRole,
    requesterId,
    requesterDeptId,
    requesterWorkAreaId,
    allEmployees,
    deptDescendants,
  } = params;
  if (requesterRole === "EMPLOYEE") return [requesterId];
  if (requesterRole === "ADMIN") {
    // Super-admin (no WorkArea) → company-wide. Region admin → own WorkArea only.
    if (requesterWorkAreaId == null) return allEmployees.map((e) => e.id);
    return allEmployees.filter((e) => e.workAreaId === requesterWorkAreaId).map((e) => e.id);
  }
  // MANAGER — everyone in their dept subtree
  const subtree = new Set(deptDescendants[requesterDeptId] ?? [requesterDeptId]);
  return allEmployees.filter((e) => subtree.has(e.deptId)).map((e) => e.id);
}
