import { describe, it, expect } from "vitest";
import { eventVisibleToWorkArea, eventWorkAreaIds, normalizeEventScopeForActor } from "@nc/db";
import { computeStats, scopeVisibleEmpIds } from "../src/lib/stats";

describe("computeStats", () => {
  it("all unreported when no reports", () => {
    const r = computeStats({ empIds: ["a", "b", "c"], reports: [] });
    expect(r).toMatchObject({ total: 3, unreported: 3, percentReported: 0 });
  });

  it("counts each status bucket", () => {
    const r = computeStats({
      empIds: ["a", "b", "c", "d"],
      reports: [
        { empId: "a", status: "SAFE" },
        { empId: "b", status: "NEED_HELP" },
        { empId: "c", status: "INJURED" },
      ],
    });
    expect(r).toMatchObject({
      total: 4,
      safe: 1,
      needHelp: 1,
      injured: 1,
      unreported: 1,
      percentReported: 75,
    });
  });

  it("empty list yields 0% (no div-by-zero)", () => {
    expect(computeStats({ empIds: [], reports: [] })).toMatchObject({
      total: 0,
      percentReported: 0,
    });
  });

  it("ignores reports for employees not in scope", () => {
    const r = computeStats({
      empIds: ["a"],
      reports: [
        { empId: "a", status: "SAFE" },
        { empId: "zzz", status: "INJURED" },
      ],
    });
    expect(r).toMatchObject({ total: 1, safe: 1, injured: 0, unreported: 0 });
  });

  it("rounds to one decimal", () => {
    const r = computeStats({
      empIds: ["a", "b", "c"],
      reports: [{ empId: "a", status: "SAFE" }],
    });
    expect(r.percentReported).toBe(33.3);
  });
});

describe("scopeVisibleEmpIds", () => {
  const employees = [
    { id: "mgr-be", deptId: "be", workAreaId: "tw" },
    { id: "emp1", deptId: "be", workAreaId: "tw" },
    { id: "emp2", deptId: "be", workAreaId: "tw" },
    { id: "mgr-fe", deptId: "fe", workAreaId: "tw" },
    { id: "emp3", deptId: "fe", workAreaId: "tw" },
    { id: "admin", deptId: "hq", workAreaId: "tw" },
    { id: "emp-us", deptId: "be-us", workAreaId: "us" },
  ];
  // HQ > (Engineering > Backend, Frontend), Operations
  const tree: Record<string, string[]> = {
    hq: ["hq", "eng", "be", "fe", "ops"],
    eng: ["eng", "be", "fe"],
    be: ["be"],
    fe: ["fe"],
    ops: ["ops"],
  };

  it("EMPLOYEE sees only self", () => {
    const ids = scopeVisibleEmpIds({
      requesterRole: "EMPLOYEE",
      requesterId: "emp1",
      requesterDeptId: "be",
      allEmployees: employees,
      deptDescendants: tree,
    });
    expect(ids).toEqual(["emp1"]);
  });

  it("MANAGER of Backend sees only Backend people", () => {
    const ids = scopeVisibleEmpIds({
      requesterRole: "MANAGER",
      requesterId: "mgr-be",
      requesterDeptId: "be",
      allEmployees: employees,
      deptDescendants: tree,
    });
    expect(ids.sort()).toEqual(["emp1", "emp2", "mgr-be"].sort());
  });

  it("MANAGER at Engineering level sees Backend + Frontend", () => {
    const ids = scopeVisibleEmpIds({
      requesterRole: "MANAGER",
      requesterId: "mgr-eng",
      requesterDeptId: "eng",
      allEmployees: employees,
      deptDescendants: tree,
    });
    expect(ids.sort()).toEqual(["emp1", "emp2", "emp3", "mgr-be", "mgr-fe"].sort());
  });

  it("ADMIN with a work area sees only employees in that work area", () => {
    const ids = scopeVisibleEmpIds({
      requesterRole: "ADMIN",
      requesterId: "admin",
      requesterDeptId: "hq",
      requesterWorkAreaId: "tw",
      allEmployees: employees,
      deptDescendants: tree,
    });
    expect(ids.sort()).toEqual(["mgr-be", "emp1", "emp2", "mgr-fe", "emp3", "admin"].sort());
  });

  it("ADMIN with NO work area (super-admin) sees the whole company", () => {
    const ids = scopeVisibleEmpIds({
      requesterRole: "ADMIN",
      requesterId: "admin",
      requesterDeptId: "hq",
      requesterWorkAreaId: null,
      allEmployees: employees,
      deptDescendants: tree,
    });
    expect(ids.sort()).toEqual(employees.map((e) => e.id).sort());
  });
});

describe("event scope helpers", () => {
  it("treats all/missing scope as company-wide", () => {
    expect(eventWorkAreaIds({ all: true })).toBeNull();
    expect(eventVisibleToWorkArea({ all: true }, "tw")).toBe(true);
    expect(eventVisibleToWorkArea({}, "tw")).toBe(true);
  });

  it("supports workAreaIds and legacy siteIds", () => {
    expect(eventWorkAreaIds({ workAreaIds: ["tw", "us-ca", "tw"] })).toEqual(["tw", "us-ca"]);
    expect(eventWorkAreaIds({ siteIds: ["jp-yokohama"] })).toEqual(["jp-yokohama"]);
    expect(eventVisibleToWorkArea({ workAreaIds: ["tw"] }, "us-ca")).toBe(false);
  });

  it("forces regional admins into their own work area", () => {
    expect(normalizeEventScopeForActor({ all: true }, "tw")).toEqual({ workAreaIds: ["tw"] });
    expect(normalizeEventScopeForActor({ workAreaIds: ["jp-yokohama"] }, null)).toEqual({
      workAreaIds: ["jp-yokohama"],
    });
  });
});
