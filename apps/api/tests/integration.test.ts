// Integration tests — exercise API -> Queue -> Worker -> DB for real.
//
// Requires the full stack running (either dev or prod mode) before `npm test`:
//   docker-compose up -d  (plus npm run dev:api + dev:worker)
//   OR
//   docker-compose -f docker-compose.prod.yml up -d
//
// Default-skipped: set RUN_INTEGRATION=1 to opt in. This keeps `npm test`
// fast and self-contained in CI while still providing a real E2E hammer
// locally.

import { describe, it, expect, beforeAll } from "vitest";

const RUN = process.env.RUN_INTEGRATION === "1";
const API = process.env.INTEGRATION_API ?? "http://localhost:4100";

const d = RUN ? describe : describe.skip;

type LoginResp = { token: string; user: { id: string; role: string } };
type EventRow = { id: string; title: string; closed: boolean };
type WorkAreaRow = { id: string; code: string; name: string };

async function login(email: string, password = "password123"): Promise<LoginResp> {
  const res = await fetch(`${API}/sessions`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  expect(res.status, `login ${email}`).toBe(200);
  return res.json();
}

async function waitFor<T>(fn: () => Promise<T | null>, timeoutMs = 5000, stepMs = 100): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const v = await fn();
    if (v != null) return v;
    await new Promise((r) => setTimeout(r, stepMs));
  }
  throw new Error(`waitFor timed out after ${timeoutMs}ms`);
}

d("integration: full report pipeline", () => {
  let empToken: string;
  let mgrToken: string;
  let adminToken: string;
  let superToken: string;
  let eventId: string;
  let empId: string;

  beforeAll(async () => {
    // Probe — if the API isn't there, fail fast with a useful message.
    const health = await fetch(`${API}/healthz`).catch(() => null);
    if (!health || !health.ok) {
      throw new Error(
        `Integration API unreachable at ${API}. Start stack: docker-compose up -d && npm run dev:api`,
      );
    }

    const emp = await login("be1@demo.local");
    empToken = emp.token;
    empId = emp.user.id;
    expect(emp.user.role).toBe("EMPLOYEE");

    const mgr = await login("mgr.be@demo.local");
    mgrToken = mgr.token;
    expect(mgr.user.role).toBe("MANAGER");

    const admin = await login("admin@demo.local");
    adminToken = admin.token;
    expect(admin.user.role).toBe("ADMIN");

    const superAdmin = await login("super@demo.local");
    superToken = superAdmin.token;
    expect(superAdmin.user.role).toBe("ADMIN");

    const evRes = await fetch(`${API}/events?closed=false`, {
      headers: { Authorization: `Bearer ${empToken}` },
    });
    const events = (await evRes.json()) as EventRow[];
    expect(events.length).toBeGreaterThan(0);
    eventId = events[0].id;
  });

  it("rejects unauthenticated report", async () => {
    const res = await fetch(`${API}/events/${eventId}/reports`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status: "SAFE" }),
    });
    expect(res.status).toBe(401);
  });

  it("accepts report (202), worker persists, dashboard reflects it", async () => {
    const submit = await fetch(`${API}/events/${eventId}/reports`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${empToken}`,
      },
      body: JSON.stringify({
        status: "SAFE",
        message: `integration-test ${Date.now()}`,
        location: "TW/Office",
      }),
    });
    expect(submit.status).toBe(202);
    const body = await submit.json();
    expect(body.accepted).toBe(true);

    // Poll stats (admin scope) until the worker has drained the job.
    const row = await waitFor(async () => {
      const res = await fetch(`${API}/events/${eventId}/stats`, {
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      if (!res.ok) return null;
      const stats = await res.json();
      return stats.rows.find((r: any) => r.empId === empId && r.status === "SAFE") ?? null;
    }, 8000);
    expect(row.status).toBe("SAFE");
    expect(row.location).toBe("TW/Office");
  });

  it("is idempotent on (eventId, empId) — re-submit updates, not inserts", async () => {
    // Submit twice with different status and verify only the latest wins.
    await fetch(`${API}/events/${eventId}/reports`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${empToken}` },
      body: JSON.stringify({ status: "NEED_HELP", message: "first" }),
    });
    await new Promise((r) => setTimeout(r, 200));
    await fetch(`${API}/events/${eventId}/reports`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${empToken}` },
      body: JSON.stringify({ status: "INJURED", message: "second" }),
    });

    const row = await waitFor(async () => {
      const res = await fetch(`${API}/events/${eventId}/stats`, {
        headers: { Authorization: `Bearer ${adminToken}` },
      });
      const stats = await res.json();
      const r = stats.rows.find((x: any) => x.empId === empId);
      return r && r.status === "INJURED" ? r : null;
    }, 8000);
    expect(row.message).toBe("second");

    const mineRes = await fetch(`${API}/me/reports`, {
      headers: { Authorization: `Bearer ${empToken}` },
    });
    const mine = await mineRes.json();
    // One row per (eventId, empId) — upsert, not append.
    const forThisEvent = mine.filter((r: any) => r.eventId === eventId);
    expect(forThisEvent.length).toBe(1);
  });

  it("scopes dashboard by role: manager sees their dept only", async () => {
    const res = await fetch(`${API}/events/${eventId}/stats`, {
      headers: { Authorization: `Bearer ${mgrToken}` },
    });
    expect(res.status).toBe(200);
    const stats = await res.json();
    // Backend manager should see Backend subtree only (not Frontend)
    const emails = stats.rows.map((r: any) => r.email);
    expect(emails).toContain("be1@demo.local");
    expect(emails).not.toContain("fe1@demo.local");
  });

  it("scopes dashboard by role: employee sees only themselves", async () => {
    const res = await fetch(`${API}/events/${eventId}/stats`, {
      headers: { Authorization: `Bearer ${empToken}` },
    });
    const stats = await res.json();
    expect(stats.rows.length).toBe(1);
    expect(stats.rows[0].empId).toBe(empId);
  });

  it("admin can create and close an event", async () => {
    const create = await fetch(`${API}/events`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({
        type: "EARTHQUAKE",
        severity: "MEDIUM",
        title: `integration-test ${Date.now()}`,
      }),
    });
    expect([200, 201]).toContain(create.status);
    const ev = await create.json();
    expect(ev.closed).toBe(false);

    const close = await fetch(`${API}/events/${ev.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ closed: true }),
    });
    expect([200, 201]).toContain(close.status);
  });

  it("scopes system status: regional admin sees one area, super admin sees global", async () => {
    const adminRes = await fetch(`${API}/system-status`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    expect(adminRes.status).toBe(200);
    const adminStatus = await adminRes.json();
    expect(adminStatus.scope.mode).toBe("WORK_AREA");
    expect(adminStatus.counts.workAreas.total).toBe(1);

    const superRes = await fetch(`${API}/system-status`, {
      headers: { Authorization: `Bearer ${superToken}` },
    });
    expect(superRes.status).toBe(200);
    const superStatus = await superRes.json();
    expect(superStatus.scope.mode).toBe("GLOBAL");
    expect(superStatus.counts.workAreas.total).toBeGreaterThan(1);
    expect(superStatus.counts.employees.active).toBeGreaterThan(
      adminStatus.counts.employees.active,
    );
  });

  it("super admin can target one work area and unrelated employees cannot report", async () => {
    const areasRes = await fetch(`${API}/work-areas`, {
      headers: { Authorization: `Bearer ${superToken}` },
    });
    expect(areasRes.status).toBe(200);
    const areas = (await areasRes.json()) as WorkAreaRow[];
    const target = areas.find((area) => area.code !== "tw");
    expect(target, "seed should include a non-Taiwan work area").toBeTruthy();

    const create = await fetch(`${API}/events`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${superToken}` },
      body: JSON.stringify({
        type: "OTHER",
        severity: "LOW",
        title: `scoped-event ${Date.now()}`,
        scope: { workAreaIds: [target!.id] },
      }),
    });
    expect([200, 201]).toContain(create.status);
    const ev = await create.json();

    const visibleToTwEmployee = await fetch(`${API}/events?closed=false`, {
      headers: { Authorization: `Bearer ${empToken}` },
    });
    const events = (await visibleToTwEmployee.json()) as EventRow[];
    expect(events.some((row) => row.id === ev.id)).toBe(false);

    const report = await fetch(`${API}/events/${ev.id}/reports`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${empToken}` },
      body: JSON.stringify({ status: "SAFE" }),
    });
    expect(report.status).toBe(404);

    const close = await fetch(`${API}/events/${ev.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${superToken}` },
      body: JSON.stringify({ closed: true }),
    });
    expect([200, 201]).toContain(close.status);
  });

  it("non-admin cannot create events", async () => {
    const res = await fetch(`${API}/events`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${empToken}` },
      body: JSON.stringify({ type: "EARTHQUAKE", severity: "LOW", title: "should fail" }),
    });
    expect([401, 403]).toContain(res.status);
  });
});
