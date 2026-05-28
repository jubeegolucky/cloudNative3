// Load test: simulate a disaster surge where many employees hit POST /events/:id/reports at once.
//
// Story under test (削峰設計):
//   - report endpoint is JWT-verify + enqueue only, must respond < 200ms p95
//   - Worker absorbs the write load asynchronously
//
// Usage:
//   k6 run -e API=http://localhost:4100 -e USERS=500 -e DURATION=30s loadtest/report-surge.js
// Or via docker (no host install):
//   docker run --rm --network host -i -v $PWD/loadtest:/scripts grafana/k6 run \
//     -e API=http://localhost:4100 -e USERS=500 /scripts/report-surge.js

import http from "k6/http";
import { check, sleep } from "k6";
import { Trend, Counter } from "k6/metrics";

// API base. When hitting LB / prod nginx, set API_PREFIX=/api to match nginx proxy.
const API = __ENV.API || "http://localhost:4100";
const API_PREFIX = __ENV.API_PREFIX || "";
const URL = (path) => `${API}${API_PREFIX}${path}`;
const USERS = parseInt(__ENV.USERS || "200", 10);
const DURATION = __ENV.DURATION || "30s";
const P95_THRESHOLD_MS = parseInt(__ENV.P95_THRESHOLD_MS || "200", 10);
const P99_THRESHOLD_MS = parseInt(__ENV.P99_THRESHOLD_MS || "500", 10);

const loginLatency = new Trend("login_latency", true);
const reportLatency = new Trend("report_latency", true);
const accepted = new Counter("reports_accepted");

// Seeded accounts from packages/db/prisma/seed.ts
const ACCOUNTS = [
  ...["be1", "be2", "be3", "be4", "be5"],
  ...["fe1", "fe2", "fe3", "fe4", "fe5"],
  ...["ops1", "ops2", "ops3"],
].map((u) => ({ email: `${u}@demo.local`, password: "password123" }));

// MODE=rps  → constant-arrival-rate, 目標 RPS = USERS,可控壓力(找最大持續吞吐用)
// MODE=vu   → ramping VU,模擬突發(USERS = 同時連線人數)
const MODE = __ENV.MODE || "rps";

export const options = {
  scenarios: {
    surge:
      MODE === "rps"
        ? {
            executor: "constant-arrival-rate",
            rate: USERS, // 目標 rps
            timeUnit: "1s",
            duration: DURATION,
            preAllocatedVUs: Math.max(50, Math.ceil(USERS / 5)),
            maxVUs: Math.max(100, USERS * 2),
          }
        : {
            executor: "ramping-vus",
            startVUs: 0,
            stages: [
              { duration: "5s", target: USERS },
              { duration: DURATION, target: USERS },
              { duration: "5s", target: 0 },
            ],
            gracefulRampDown: "5s",
          },
  },
  thresholds: {
    report_latency: [`p(95)<${P95_THRESHOLD_MS}`, `p(99)<${P99_THRESHOLD_MS}`],
    "http_req_failed{endpoint:report}": ["rate<0.01"],
    checks: ["rate>0.99"],
  },
};

// Pre-login all demo accounts in setup so the surge phase only stresses /report
// (otherwise bcrypt on 1 OCPU serializes 200 simultaneous logins to ~20s p95)
export function setup() {
  const tokens = ACCOUNTS.map((acct) => {
    const res = http.post(URL("/sessions"), JSON.stringify(acct), {
      headers: { "Content-Type": "application/json" },
    });
    return res.json("token");
  }).filter(Boolean);
  if (tokens.length === 0) throw new Error("All logins failed in setup");

  const ev = http.get(URL("/events?closed=false"), {
    headers: { Authorization: `Bearer ${tokens[0]}` },
  });
  const eventId = ev.json("0.id");
  if (!eventId) throw new Error("No open event in DB — run db:seed first");
  return { eventId, tokens };
}

const STATUSES = ["SAFE", "SAFE", "SAFE", "NEED_HELP", "INJURED"]; // realistic skew

// Surge function: each iteration = 1 report (real disaster click).
// Tokens pre-fetched in setup so we exclusively stress /report.
export default function (data) {
  const token = data.tokens[__VU % data.tokens.length];
  const status = STATUSES[Math.floor(Math.random() * STATUSES.length)];

  const t1 = Date.now();
  const res = http.post(
    URL(`/events/${data.eventId}/reports`),
    JSON.stringify({
      status,
      message: `k6 vu=${__VU} iter=${__ITER}`,
      location: "TW",
    }),
    {
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      tags: { endpoint: "report" },
    },
  );
  reportLatency.add(Date.now() - t1);
  const ok = check(res, {
    "report 202": (r) => r.status === 202,
    "accepted=true": (r) => r.json("accepted") === true,
  });
  if (ok) accepted.add(1);
  // In constant-arrival-rate mode k6 paces requests itself; sleep would slow throughput.
  if (MODE !== "rps") sleep(0.05 + Math.random() * 0.1);
}
