import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  api,
  type AuditLogRow,
  type DemoLoadTestResponse,
  type DisasterNewsItem,
  type EventRow,
  type ReminderActivityResponse,
  type SystemStatusResponse,
  type WorkAreaRow,
} from "../api";
import { useAuth } from "../auth";
import { eventPresetsForWorkArea } from "../workAreaEventPresets";
import EmployeeManagement from "./EmployeeManagement";

export type AdminView = "create" | "events" | "employees" | "system";

function chooseReminderEventId(rows: EventRow[], current: string): string {
  for (const row of rows) {
    if (row.id === current) return current;
  }
  for (const row of rows) {
    if (!row.closed) return row.id;
  }
  return rows[0]?.id ?? "";
}

const DEMO_LOAD_RESULT_STORAGE_KEY = "nc-safety:last-demo-load-result";

function reportQueueInFlight(status: SystemStatusResponse): number {
  const reportQueue = status.queues.report;
  return (reportQueue.waiting ?? 0) + (reportQueue.active ?? 0) + (reportQueue.delayed ?? 0);
}

function formatDemoQueueState(result: DemoLoadTestResponse): string {
  if (!result.queue.drained) return "draining...";
  if (result.queue.drainWaitMs <= 0) return "drained";
  return `drained ${result.queue.drainWaitMs} ms`;
}

function readStoredDemoLoadResult(): DemoLoadTestResponse | null {
  const raw = window.sessionStorage.getItem(DEMO_LOAD_RESULT_STORAGE_KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as DemoLoadTestResponse;
  } catch {
    window.sessionStorage.removeItem(DEMO_LOAD_RESULT_STORAGE_KEY);
    return null;
  }
}

export default function Admin({ view }: { view: AdminView }) {
  const { t, i18n } = useTranslation();
  const { user } = useAuth();
  const [events, setEvents] = useState<EventRow[]>([]);
  const [type, setType] = useState("EARTHQUAKE");
  const [severity, setSeverity] = useState("MEDIUM");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [presetId, setPresetId] = useState<string>("");
  const [news, setNews] = useState<DisasterNewsItem[]>([]);
  const [newsRegion, setNewsRegion] = useState<{
    countryCode: string;
    workAreaCode: string | null;
    workAreaName: string | null;
  } | null>(null);
  const [newsLoading, setNewsLoading] = useState(false);
  const [newsError, setNewsError] = useState("");
  const [showAllNews, setShowAllNews] = useState(false);
  const [workAreas, setWorkAreas] = useState<WorkAreaRow[]>([]);
  const [targetWorkAreaId, setTargetWorkAreaId] = useState("ALL");

  const canChooseWorkArea = !user?.workAreaId;
  const selectedWorkArea = useMemo(
    () => workAreas.find((area) => area.id === targetWorkAreaId) ?? null,
    [targetWorkAreaId, workAreas],
  );
  const activeWorkAreaCode = selectedWorkArea?.code ?? user?.workAreaCode ?? null;
  const presets = useMemo(() => eventPresetsForWorkArea(activeWorkAreaCode), [activeWorkAreaCode]);

  // 提醒功能狀態
  const [reminderBusy, setReminderBusy] = useState(false);
  const [reminderToast, setReminderToast] = useState<{ kind: "ok" | "err"; text: string } | null>(
    null,
  );
  const [selectedReminderEventId, setSelectedReminderEventId] = useState("");
  const [reminderActivity, setReminderActivity] = useState<ReminderActivityResponse | null>(null);
  const [reminderActivityBusy, setReminderActivityBusy] = useState(false);
  const [reminderActivityError, setReminderActivityError] = useState("");

  const [systemStatus, setSystemStatus] = useState<SystemStatusResponse | null>(null);
  const [systemStatusBusy, setSystemStatusBusy] = useState(false);
  const [systemStatusError, setSystemStatusError] = useState("");
  const [auditLogs, setAuditLogs] = useState<AuditLogRow[]>([]);
  const [scheduleBusy, setScheduleBusy] = useState(false);
  const [scheduleIntervalMs, setScheduleIntervalMs] = useState(300_000);
  const [scheduleToast, setScheduleToast] = useState<{ kind: "ok" | "err"; text: string } | null>(
    null,
  );
  const [demoResetBusy, setDemoResetBusy] = useState(false);
  const [demoResetToast, setDemoResetToast] = useState<{ kind: "ok" | "err"; text: string } | null>(
    null,
  );
  const [demoLoadBusy, setDemoLoadBusy] = useState(false);
  const [demoLoadRequests, setDemoLoadRequests] = useState(300);
  const [demoLoadResult, setDemoLoadResult] = useState<DemoLoadTestResponse | null>(
    readStoredDemoLoadResult,
  );
  const [demoLoadToast, setDemoLoadToast] = useState<{ kind: "ok" | "err"; text: string } | null>(
    null,
  );

  // 事件建立忙碌狀態控制
  const [createBusy, setCreateBusy] = useState(false);

  // 維運管理篩選與排序 State
  const [statusFilter, setStatusFilter] = useState<"OPEN" | "CLOSED" | "ALL">("OPEN");
  const [timeFilter, setTimeFilter] = useState<"3DAYS" | "7DAYS" | "30DAYS" | "ALL">("7DAYS");
  // 擴充排序類型的 State 型別
  const [sortBy, setSortBy] = useState<
    "NEWEST" | "OLDEST" | "SEVERITY_HIGH" | "SEVERITY_LOW" | "TYPE"
  >("NEWEST");
  const [showAllEvents, setShowAllEvents] = useState(false);

  useEffect(() => {
    if (!demoLoadResult) {
      window.sessionStorage.removeItem(DEMO_LOAD_RESULT_STORAGE_KEY);
      return;
    }
    window.sessionStorage.setItem(DEMO_LOAD_RESULT_STORAGE_KEY, JSON.stringify(demoLoadResult));
  }, [demoLoadResult]);

  function reconcileDemoLoadResultWithStatus(status: SystemStatusResponse) {
    if (reportQueueInFlight(status) > 0) return;
    setDemoLoadResult((current) => {
      if (!current || current.queue.drained) return current;
      return {
        ...current,
        queue: {
          ...current.queue,
          after: status.queues.report,
          settledCounts: status.queues.report,
          drained: true,
          drainWaitMs: current.queue.drainWaitMs,
        },
      };
    });
  }

  async function loadReminderActivity(eventId = selectedReminderEventId) {
    if (!eventId) return;
    setReminderActivityBusy(true);
    setReminderActivityError("");
    try {
      setReminderActivity(await api.adminReminders(eventId));
    } catch (err) {
      setReminderActivityError((err as Error).message);
    } finally {
      setReminderActivityBusy(false);
    }
  }

  async function loadSystemStatus(options: { busy?: boolean } = {}) {
    const showBusy = options.busy ?? true;
    if (showBusy) setSystemStatusBusy(true);
    setSystemStatusError("");
    try {
      const [status, logs] = await Promise.all([api.adminSystemStatus(), api.adminAuditLogs()]);
      setSystemStatus(status);
      reconcileDemoLoadResultWithStatus(status);
      setAuditLogs(logs);
      setScheduleIntervalMs(
        status.reminderSchedule?.intervalMs ?? status.api.reminderIntervalMs ?? 300_000,
      );
    } catch (err) {
      setSystemStatusError((err as Error).message);
    } finally {
      if (showBusy) setSystemStatusBusy(false);
    }
  }

  async function updateReminderSchedule(enabled: boolean) {
    if (scheduleBusy) return;
    setScheduleBusy(true);
    setScheduleToast(null);
    try {
      await api.adminSetReminderSchedule({ enabled, intervalMs: scheduleIntervalMs });
      await loadSystemStatus();
      setScheduleToast({
        kind: "ok",
        text: enabled ? "自動提醒排程已啟用" : "自動提醒排程已停用",
      });
    } catch (err) {
      setScheduleToast({ kind: "err", text: (err as Error).message });
    } finally {
      setScheduleBusy(false);
      setTimeout(() => setScheduleToast(null), 5000);
    }
  }

  async function triggerReminder() {
    if (reminderBusy) return;
    setReminderBusy(true);
    setReminderToast(null);
    try {
      const result = await api.adminTriggerReminders();
      setReminderToast({ kind: "ok", text: t("adminTriggerReminderSent") });
      window.setTimeout(() => loadReminderActivity(), 1200);
      if (result.jobId) window.setTimeout(loadSystemStatus, 1200);
    } catch (err) {
      setReminderToast({
        kind: "err",
        text: `${t("adminTriggerReminderFailed")}: ${(err as Error).message}`,
      });
    } finally {
      setReminderBusy(false);
      setTimeout(() => setReminderToast(null), 5000);
    }
  }

  useEffect(() => {
    const list = eventPresetsForWorkArea(activeWorkAreaCode);
    const first = list[0];
    if (!first) return;
    setPresetId(first.id);
    setType(first.type);
    setTitle(i18n.t(first.titleKey));
  }, [activeWorkAreaCode, i18n]);

  useEffect(() => {
    if (!presetId) return;
    const row = presets.find((p) => p.id === presetId);
    if (row) {
      setType(row.type);
      setTitle(i18n.t(row.titleKey));
    }
  }, [i18n.language, presetId, presets, i18n]);

  const load = () =>
    api.adminEvents().then((rows) => {
      setEvents(rows);
      setSelectedReminderEventId((current) => chooseReminderEventId(rows, current));
    });
  const loadNews = async (workAreaId = targetWorkAreaId) => {
    setNewsLoading(true);
    setNewsError("");
    try {
      const payload = await api.adminDisasterNews(workAreaId);
      setNews(payload.items);
      setNewsRegion(payload.region ?? null);
      setShowAllNews(false);
    } catch {
      setNewsError(t("adminNewsLoadFailed"));
    } finally {
      setNewsLoading(false);
    }
  };

  async function resetDemoFromSystem() {
    if (demoResetBusy) return;
    if (!window.confirm("重置 demo 狀態？會重建兩個新竹事件並保留 LINE 綁定狀態。")) {
      return;
    }
    setDemoResetBusy(true);
    setDemoResetToast(null);
    try {
      const result = await api.adminResetDemo();
      await Promise.all([load(), loadSystemStatus()]);
      setDemoLoadResult(null);
      setDemoResetToast({
        kind: "ok",
        text: result.line.be1Bound
          ? "Demo 已重置，be1 LINE 已綁定。"
          : "Demo 已重置，be1 LINE 未綁定。",
      });
    } catch (err) {
      setDemoResetToast({ kind: "err", text: (err as Error).message });
    } finally {
      setDemoResetBusy(false);
      window.setTimeout(() => setDemoResetToast(null), 6000);
    }
  }

  async function runDemoLoadTestFromSystem() {
    if (demoLoadBusy) return;
    if (
      !window.confirm(
        `執行 ${demoLoadRequests} 筆回報突增測試？會寫入目前最新開啟事件，跑完可重置 demo 狀態。`,
      )
    ) {
      return;
    }
    setDemoLoadBusy(true);
    setDemoLoadToast(null);
    try {
      const result = await api.adminRunDemoLoadTest(demoLoadRequests);
      setDemoLoadResult(result);
      await loadSystemStatus();
      window.setTimeout(loadSystemStatus, 1500);
      setDemoLoadToast({
        kind: result.ok ? "ok" : "err",
        text: `${result.accepted}/${result.requested} accepted · p95 ${result.latencyMs.p95} ms · queue ${result.queue.drained ? "drained" : "draining"}`,
      });
    } catch (err) {
      setDemoLoadToast({ kind: "err", text: (err as Error).message });
    } finally {
      setDemoLoadBusy(false);
      window.setTimeout(() => setDemoLoadToast(null), 8000);
    }
  }

  useEffect(() => {
    load();
    loadNews();
  }, []);

  useEffect(() => {
    if (!user || user.role !== "ADMIN") return;
    api
      .adminWorkAreas()
      .then((rows) => setWorkAreas(rows))
      .catch(() => setWorkAreas([]));
  }, [user?.id, user?.role]);

  useEffect(() => {
    if (!user || user.role !== "ADMIN") return;
    loadSystemStatus();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- prefetch keeps the system tab ready for demo
  }, [user?.id, user?.role]);

  useEffect(() => {
    if (view === "create") {
      loadNews(targetWorkAreaId);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- selected work area changes the regional feed
  }, [targetWorkAreaId, view]);

  useEffect(() => {
    if (view === "events" && selectedReminderEventId) {
      loadReminderActivity(selectedReminderEventId);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reload when the selected event changes
  }, [view, selectedReminderEventId]);

  useEffect(() => {
    if (view === "system") {
      loadSystemStatus();
    }
  }, [view]);

  useEffect(() => {
    if (view !== "system" || !demoLoadResult || demoLoadResult.queue.drained) return;
    const pollId = window.setInterval(() => {
      loadSystemStatus({ busy: false });
    }, 1200);
    return () => window.clearInterval(pollId);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- short-lived demo poller reconciles queue drain state
  }, [view, demoLoadResult?.event.id, demoLoadResult?.queue.drained]);

  const onPresetChange = (id: string) => {
    setPresetId(id);
    const row = presets.find((p) => p.id === id);
    if (row) {
      setType(row.type);
      setTitle(i18n.t(row.titleKey));
    }
  };

  const getLocalISOString = () => {
    const now = new Date();
    const tzoffset = now.getTimezoneOffset() * 60000;
    return new Date(now.getTime() - tzoffset).toISOString().slice(0, 16);
  };

  const [eventDate, setEventDate] = useState<string>(getLocalISOString());

  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title || createBusy) return;

    setCreateBusy(true);

    try {
      await api.createEvent({
        type,
        severity,
        title,
        description,
        startedAt: new Date(eventDate).toISOString(),
        scope:
          canChooseWorkArea && targetWorkAreaId !== "ALL"
            ? { workAreaIds: [targetWorkAreaId] }
            : { all: true },
      });

      window.alert("事件建立成功！已綁定 LINE 的員工會收到推播通知。");

      setTitle("");
      setDescription("");
      setEventDate(getLocalISOString());

      const row = presets.find((p) => p.id === presetId) ?? presets[0];
      if (row) setTitle(i18n.t(row.titleKey));

      await load();
    } catch (err) {
      window.alert(`建立失敗: ${(err as Error).message}`);
    } finally {
      setCreateBusy(false);
    }
  };

  const toggleEvent = async (ev: EventRow) => {
    const actionText = ev.closed ? "重新開啟" : "結案關閉";

    // 系統原生雙重確認彈窗
    if (!window.confirm(`確定要${actionText}此事件嗎？`)) {
      return;
    }

    try {
      if (ev.closed) {
        await api.reopenEvent(ev.id);
      } else {
        await api.closeEvent(ev.id);
      }
      window.alert(`事件已成功${actionText}！`);
      load();
    } catch (err) {
      window.alert(`操作失敗: ${(err as Error).message}`);
    }
  };

  const applyNewsItem = (item: DisasterNewsItem) => {
    setTitle(item.title);
    setDescription(
      [
        item.summary ? item.summary.slice(0, 500) : "",
        `Source: ${item.source}`,
        `Link: ${item.link}`,
      ]
        .filter(Boolean)
        .join("\n"),
    );
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const visibleNews = showAllNews ? news : news.slice(0, 5);

  // 時間篩選過濾
  const timeFilteredEvents = useMemo(() => {
    let result = [...events];
    const nowTime = new Date().getTime();
    if (timeFilter === "3DAYS") {
      const boundary = nowTime - 3 * 24 * 60 * 60 * 1000;
      result = result.filter((ev) => new Date(ev.startedAt).getTime() >= boundary);
    } else if (timeFilter === "7DAYS") {
      const boundary = nowTime - 7 * 24 * 60 * 60 * 1000;
      result = result.filter((ev) => new Date(ev.startedAt).getTime() >= boundary);
    } else if (timeFilter === "30DAYS") {
      const boundary = nowTime - 30 * 24 * 60 * 60 * 1000;
      result = result.filter((ev) => new Date(ev.startedAt).getTime() >= boundary);
    }
    return result;
  }, [events, timeFilter]);

  // 動態統計數量
  const tabCounts = useMemo(() => {
    return {
      OPEN: timeFilteredEvents.filter((ev) => !ev.closed).length,
      CLOSED: timeFilteredEvents.filter((ev) => ev.closed).length,
      ALL: timeFilteredEvents.length,
    };
  }, [timeFilteredEvents]);

  const filteredAndSortedEvents = useMemo(() => {
    let result = [...timeFilteredEvents];

    if (statusFilter === "OPEN") {
      result = result.filter((ev) => !ev.closed);
    } else if (statusFilter === "CLOSED") {
      result = result.filter((ev) => ev.closed);
    }

    // 依據選擇的排序種類進行矩陣排列
    if (sortBy === "NEWEST") {
      result.sort((a, b) => new Date(b.startedAt).getTime() - new Date(a.startedAt).getTime());
    } else if (sortBy === "OLDEST") {
      result.sort((a, b) => new Date(a.startedAt).getTime() - new Date(b.startedAt).getTime());
    } else if (sortBy === "SEVERITY_HIGH") {
      const weights: Record<string, number> = { CRITICAL: 4, HIGH: 3, MEDIUM: 2, LOW: 1 };
      result.sort((a, b) => (weights[b.severity] || 0) - (weights[a.severity] || 0));
    } else if (sortBy === "SEVERITY_LOW") {
      const weights: Record<string, number> = { CRITICAL: 4, HIGH: 3, MEDIUM: 2, LOW: 1 };
      result.sort((a, b) => (weights[a.severity] || 0) - (weights[b.severity] || 0)); // 低到高排序
    } else if (sortBy === "TYPE") {
      result.sort((a, b) => a.type.localeCompare(b.type)); // 依照類型字母排序
    }

    return result;
  }, [timeFilteredEvents, statusFilter, sortBy]);

  // 控制分頁顯示數量
  const visibleEvents = showAllEvents
    ? filteredAndSortedEvents
    : filteredAndSortedEvents.slice(0, 10);
  const systemScopeIsGlobal = systemStatus?.scope?.mode === "GLOBAL";
  const systemScopeName =
    systemStatus?.scope?.label ?? (systemScopeIsGlobal ? "全域" : "目前工作區");
  const visibleWorkAreaCount = systemStatus?.counts.workAreas?.total ?? 0;
  let systemStatusDescription = "檢查 API、資料庫、Redis、佇列、提醒排程與營運資料量。";
  if (systemStatus) {
    systemStatusDescription = systemScopeIsGlobal
      ? "檢查全域 API、資料庫、Redis、佇列、提醒排程與營運資料量。"
      : `檢查 ${systemScopeName} 的 API、資料庫、Redis、佇列、提醒排程與營運資料量。`;
  }

  const getSeverityBadgeStyle = (sev: string) => {
    const base = {
      padding: "4px 8px",
      borderRadius: "12px",
      fontSize: "12px",
      fontWeight: 600,
      display: "inline-block",
    };
    if (sev === "CRITICAL")
      return { ...base, backgroundColor: "#fef2f2", color: "#991b1b", border: "1px solid #fca5a5" };
    if (sev === "HIGH")
      return { ...base, backgroundColor: "#fff7ed", color: "#c2410c", border: "1px solid #fed7aa" };
    if (sev === "MEDIUM")
      return { ...base, backgroundColor: "#fefce8", color: "#854d0e", border: "1px solid #fef08a" };
    return { ...base, backgroundColor: "#f0f9ff", color: "#0369a1", border: "1px solid #bae6fd" };
  };

  return (
    <div>
      {view === "create" && (
        <>
          <div className="card">
            <h2>{t("createEvent")}</h2>
            <div
              style={{
                display: "flex",
                gap: 8,
                flexWrap: "wrap",
                marginBottom: 14,
              }}
            >
              <span
                style={{
                  border: "1px solid #cbd5e1",
                  borderRadius: 999,
                  padding: "5px 10px",
                  fontSize: 12,
                  color: "#334155",
                  background: "#f8fafc",
                  fontWeight: 700,
                }}
              >
                發送範圍:{" "}
                {selectedWorkArea?.name ??
                  newsRegion?.workAreaName ??
                  user?.workAreaCode ??
                  "全部工作區"}
              </span>
              <span
                style={{
                  border: "1px solid #cbd5e1",
                  borderRadius: 999,
                  padding: "5px 10px",
                  fontSize: 12,
                  color: "#334155",
                  background: "#f8fafc",
                  fontWeight: 700,
                }}
              >
                {presets.length} 個在地災害預設
              </span>
            </div>
            <form className="event-form" onSubmit={create}>
              <div
                className="full"
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
                  gap: 10,
                  alignItems: "end",
                }}
              >
                {canChooseWorkArea && (
                  <div>
                    <label
                      style={{ display: "block", fontSize: 13, color: "#475569", marginBottom: 4 }}
                    >
                      目標工作區
                    </label>
                    <select
                      value={targetWorkAreaId}
                      onChange={(e) => setTargetWorkAreaId(e.target.value)}
                      aria-label="目標工作區"
                    >
                      <option value="ALL">全部工作區</option>
                      {workAreas.map((area) => (
                        <option key={area.id} value={area.id}>
                          {area.name} ({area.countryCode.toUpperCase()}) · {area.activeEmployees}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
                <div>
                  <label
                    style={{ display: "block", fontSize: 13, color: "#475569", marginBottom: 4 }}
                  >
                    {t("adminDisasterPreset")}
                  </label>
                  <select
                    value={presetId}
                    onChange={(e) => onPresetChange(e.target.value)}
                    aria-label={t("adminDisasterPreset")}
                  >
                    {presets.map((row) => (
                      <option key={row.id} value={row.id}>
                        {t(row.titleKey)}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label
                    style={{ display: "block", fontSize: 13, color: "#475569", marginBottom: 4 }}
                  >
                    {t("severity")}
                  </label>
                  <select
                    value={severity}
                    onChange={(e) => setSeverity(e.target.value)}
                    aria-label={t("severity")}
                  >
                    {["LOW", "MEDIUM", "HIGH", "CRITICAL"].map((o) => (
                      <option key={o}>{o}</option>
                    ))}
                  </select>
                </div>
              </div>
              <p className="full" style={{ margin: "4px 0 0", fontSize: 12, color: "#64748b" }}>
                {t("adminTitleEditableHint")}
              </p>
              <input
                className="full"
                placeholder={t("title")}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                disabled={createBusy}
              />

              {/* 事件補充說明欄位 */}
              <div className="full" style={{ marginBottom: "6px", marginTop: "10px" }}>
                <label
                  style={{ display: "block", fontSize: 13, color: "#475569", marginBottom: 4 }}
                >
                  事件補充說明
                </label>
                <textarea
                  placeholder="請輸入事件的詳細補充或目前狀況描述（例如：請同事務必待在安全區域避難、特定廠區疏散進度等），讓員工通報時更了解"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  disabled={createBusy}
                  style={{
                    width: "100%",
                    padding: "8px 12px",
                    borderRadius: 6,
                    border: "1px solid #cbd5e1",
                    fontSize: "14px",
                    boxSizing: "border-box",
                    minHeight: "85px",
                    resize: "vertical",
                    fontFamily: "inherit",
                    lineHeight: "1.5",
                  }}
                />
              </div>

              {/* 自訂事件日期與時間選擇器 */}
              <div className="full" style={{ marginBottom: "6px" }}>
                <label
                  style={{ display: "block", fontSize: 13, color: "#475569", marginBottom: 4 }}
                >
                  事件日期與時間
                </label>
                <input
                  type="datetime-local"
                  value={eventDate}
                  onChange={(e) => setEventDate(e.target.value)}
                  disabled={createBusy}
                  style={{
                    width: "100%",
                    padding: "8px 12px",
                    borderRadius: 6,
                    border: "1px solid #cbd5e1",
                    fontSize: "14px",
                    boxSizing: "border-box",
                  }}
                  required
                />
              </div>

              <div className="full" style={{ marginTop: "4px" }}>
                <button
                  type="submit"
                  className="btn-primary full"
                  disabled={createBusy}
                  style={{
                    background: createBusy ? "#94a3b8" : undefined,
                    cursor: createBusy ? "not-allowed" : "pointer",
                  }}
                >
                  {createBusy ? "建立中..." : t("createEvent")}
                </button>
              </div>
            </form>
          </div>

          <div className="card">
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <h2 style={{ marginBottom: 8 }}>{t("adminLiveInfo")}</h2>
              <button
                onClick={() => loadNews()}
                style={{ border: 0, background: "transparent", color: "#2563eb" }}
              >
                {t("refresh")}
              </button>
            </div>
            <p style={{ marginTop: 0, color: "#64748b", fontSize: 14 }}>{t("adminLiveInfoHint")}</p>
            {newsRegion && (
              <p style={{ marginTop: 6, color: "#475569", fontSize: 13 }}>
                {t("adminLiveInfoRegion", {
                  name: newsRegion.workAreaName ?? newsRegion.countryCode.toUpperCase(),
                })}
              </p>
            )}
            {newsLoading && <p>{t("loading")}</p>}
            {!!newsError && <p className="err">{newsError}</p>}
            {!newsLoading && !newsError && news.length === 0 && <p>{t("noNews")}</p>}
            {(() => {
              const now = new Date();
              const groups: { [key: string]: typeof visibleNews } = {
                today: [],
                yesterday: [],
                older: [],
              };

              const processedNews = visibleNews.map((item) => {
                const newsDate = new Date(item.publishedAt);
                const diffInMinutes = Math.floor(
                  (now.getTime() - newsDate.getTime()) / (1000 * 60),
                );

                const isToday =
                  newsDate.getFullYear() === now.getFullYear() &&
                  newsDate.getMonth() === now.getMonth() &&
                  newsDate.getDate() === now.getDate();

                const yesterdayDate = new Date(now);
                yesterdayDate.setDate(now.getDate() - 1);
                const isYesterday =
                  newsDate.getFullYear() === yesterdayDate.getFullYear() &&
                  newsDate.getMonth() === yesterdayDate.getMonth() &&
                  newsDate.getDate() === yesterdayDate.getDate();

                let groupKey = "older";
                if (isToday) groupKey = "today";
                else if (isYesterday) groupKey = "yesterday";

                let relativeTime = "";
                let isBreaking = false;

                if (diffInMinutes >= 0 && diffInMinutes < 60) {
                  relativeTime = `[${diffInMinutes} 分鐘前] `;
                  isBreaking = true;
                } else if (diffInMinutes < 1440) {
                  relativeTime = `[${Math.floor(diffInMinutes / 60)} 小時前] `;
                } else {
                  relativeTime = `[${Math.floor(diffInMinutes / 1440)} 天前] `;
                }

                const timeOptions: Intl.DateTimeFormatOptions = {
                  hour: "numeric",
                  minute: "2-digit",
                  hour12: true,
                };
                const displayOriginalTime = `${newsDate.getFullYear()}/${newsDate.getMonth() + 1}/${newsDate.getDate()} ${newsDate.toLocaleTimeString("zh-TW", timeOptions)}`;

                return {
                  ...item,
                  groupKey,
                  relativeTime,
                  isBreaking,
                  displayOriginalTime,
                };
              });

              processedNews.forEach((item) => {
                groups[item.groupKey].push(item);
              });

              const groupTitles: { [key: string]: string } = {
                today: "今天",
                yesterday: "昨天",
                older: "更早以前",
              };

              return (
                <div>
                  {["today", "yesterday", "older"].map((key) => {
                    const groupItems = groups[key];
                    if (groupItems.length === 0) return null;

                    return (
                      <div key={key} style={{ marginTop: "24px" }}>
                        <div
                          style={{ display: "flex", alignItems: "center", margin: "36px 0 20px 0" }}
                        >
                          <div style={{ flex: 1, height: "1px", backgroundColor: "#e2e8f0" }}></div>
                          <span
                            style={{
                              fontSize: "13px",
                              fontWeight: 600,
                              color: "#64748b",
                              margin: "0 16px",
                              letterSpacing: "0.05em",
                            }}
                          >
                            {groupTitles[key]}
                          </span>
                          <div style={{ flex: 1, height: "1px", backgroundColor: "#e2e8f0" }}></div>
                        </div>

                        {groupItems.map((item: any) => (
                          <div
                            key={`${item.source}-${item.link}`}
                            style={{
                              display: "block",
                              padding: "14px 8px",
                              borderBottom: "1px solid #f1f5f9",
                              transition: "background-color 0.2s",
                            }}
                          >
                            <div
                              style={{
                                display: "flex",
                                justifyContent: "space-between",
                                gap: 12,
                                alignItems: "flex-start",
                              }}
                            >
                              <a
                                href={item.link}
                                target="_blank"
                                rel="noreferrer"
                                style={{ textDecoration: "none", flex: 1 }}
                              >
                                <div
                                  style={{ fontSize: "15px", color: "#1a2332", lineHeight: "1.4" }}
                                >
                                  {item.isBreaking && (
                                    <span
                                      style={{
                                        backgroundColor: "#fee2e2",
                                        color: "#dc2626",
                                        fontWeight: 800,
                                        fontSize: "11px",
                                        padding: "2px 6px",
                                        borderRadius: "4px",
                                        border: "1px solid #fca5a5",
                                        marginRight: "6px",
                                        display: "inline-block",
                                        verticalAlign: "middle",
                                      }}
                                    >
                                      突發最新
                                    </span>
                                  )}
                                  <span
                                    style={{
                                      fontWeight: 700,
                                      color: item.isBreaking ? "#dc2626" : "#2563eb",
                                      marginRight: "4px",
                                    }}
                                  >
                                    {item.relativeTime}
                                  </span>
                                  <span style={{ fontWeight: 600 }}>{item.title}</span>
                                </div>
                              </a>
                              <button
                                type="button"
                                onClick={applyNewsItem.bind(null, item)}
                                style={{
                                  border: "1px solid #cbd5e1",
                                  background: "white",
                                  color: "#0f172a",
                                  borderRadius: 6,
                                  padding: "5px 9px",
                                  fontSize: 12,
                                  fontWeight: 700,
                                  whiteSpace: "nowrap",
                                }}
                              >
                                建立事件
                              </button>
                            </div>

                            <div
                              style={{
                                fontSize: "12px",
                                color: "#64748b",
                                marginTop: 6,
                                display: "flex",
                                gap: "8px",
                              }}
                            >
                              <span style={{ fontWeight: 500, color: "#475569" }}>
                                {item.source}
                              </span>
                              <span>·</span>
                              <span>發布於：{item.displayOriginalTime}</span>
                            </div>

                            {item.summary && (
                              <div
                                style={{
                                  marginTop: 8,
                                  color: "#475569",
                                  fontSize: "13px",
                                  lineHeight: "1.5",
                                }}
                              >
                                {item.summary.slice(0, 120)}
                                {item.summary.length > 120 ? "..." : ""}
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    );
                  })}
                </div>
              );
            })()}

            {!newsLoading && !newsError && news.length > 5 && (
              <button
                onClick={() => setShowAllNews((v) => !v)}
                style={{
                  marginTop: 12,
                  border: 0,
                  background: "transparent",
                  color: "#2563eb",
                  padding: 0,
                }}
              >
                {showAllNews ? t("showLess") : t("showMore")}
              </button>
            )}
          </div>
        </>
      )}

      {view === "events" && (
        <div className="card">
          <h2>{t("adminEventManagement")}</h2>

          {/* 發送提醒區塊 */}
          <div
            style={{
              display: "flex",
              alignItems: "center",
              gap: 12,
              flexWrap: "wrap",
              margin: "4px 0 20px",
            }}
          >
            <button
              type="button"
              onClick={triggerReminder}
              disabled={reminderBusy}
              style={{
                background: reminderBusy ? "#94a3b8" : "#16a34a",
                color: "white",
                border: 0,
                padding: "8px 14px",
                borderRadius: 6,
                cursor: reminderBusy ? "not-allowed" : "pointer",
                fontWeight: 600,
              }}
            >
              {t("adminTriggerReminder")}
            </button>
            <span style={{ fontSize: 12, color: "#64748b" }}>{t("adminTriggerReminderHint")}</span>
            {reminderToast && (
              <span
                style={{
                  fontSize: 13,
                  color: reminderToast.kind === "ok" ? "#15803d" : "#b91c1c",
                  fontWeight: 500,
                }}
              >
                {reminderToast.text}
              </span>
            )}
          </div>

          <div
            style={{
              border: "1px solid #e2e8f0",
              borderRadius: 8,
              padding: 14,
              marginBottom: 18,
              background: "#f8fafc",
            }}
          >
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                gap: 12,
                flexWrap: "wrap",
                marginBottom: 10,
              }}
            >
              <div>
                <h3 style={{ margin: 0, fontSize: 16, color: "#0f172a" }}>
                  {t("reminderHistory")}
                </h3>
                <p style={{ margin: "4px 0 0", fontSize: 12, color: "#64748b" }}>
                  {t("reminderHistoryHint")}
                </p>
              </div>
              <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                <select
                  value={selectedReminderEventId}
                  onChange={(e) => setSelectedReminderEventId(e.target.value)}
                  style={{
                    border: "1px solid #cbd5e1",
                    borderRadius: 6,
                    padding: "7px 10px",
                    minWidth: 260,
                    background: "white",
                  }}
                >
                  {events.map((ev) => (
                    <option key={ev.id} value={ev.id}>
                      {ev.title} {ev.closed ? "(已結案)" : "(進行中)"}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => loadReminderActivity()}
                  disabled={!selectedReminderEventId || reminderActivityBusy}
                  style={{
                    border: 0,
                    borderRadius: 6,
                    background: "#0f172a",
                    color: "white",
                    padding: "7px 12px",
                    fontWeight: 700,
                  }}
                >
                  {reminderActivityBusy ? t("loading") : t("loadReminderHistory")}
                </button>
              </div>
            </div>

            {reminderActivityError && <p className="err">{reminderActivityError}</p>}
            {reminderActivity && (
              <>
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 10 }}>
                  {reminderActivity.summary.length === 0 ? (
                    <span style={{ fontSize: 13, color: "#64748b" }}>{t("noReminderHistory")}</span>
                  ) : (
                    reminderActivity.summary.map((row) => (
                      <span
                        key={`${row.channel}-${row.status}`}
                        style={{
                          display: "inline-flex",
                          alignItems: "center",
                          gap: 6,
                          border: "1px solid #cbd5e1",
                          borderRadius: 999,
                          background: "white",
                          padding: "5px 10px",
                          fontSize: 12,
                          fontWeight: 700,
                          color: "#334155",
                        }}
                      >
                        {row.channel} / {row.status}
                        <strong style={{ color: "#0f172a" }}>{row.count}</strong>
                      </span>
                    ))
                  )}
                </div>
                {reminderActivity.recent.length > 0 && (
                  <div style={{ overflowX: "auto" }}>
                    <table style={{ width: "100%", background: "white" }}>
                      <thead>
                        <tr>
                          <th>對象</th>
                          <th>角色</th>
                          <th>通道</th>
                          <th>狀態</th>
                          <th>時間</th>
                        </tr>
                      </thead>
                      <tbody>
                        {reminderActivity.recent.map((row) => (
                          <tr key={row.id}>
                            <td>
                              <div style={{ fontWeight: 700 }}>{row.employee.name}</div>
                              <div style={{ fontSize: 11, color: "#64748b" }}>
                                {row.employee.email}
                              </div>
                            </td>
                            <td>{row.employee.role}</td>
                            <td>{row.channel}</td>
                            <td>{row.status}</td>
                            <td>{new Date(row.createdAt).toLocaleString()}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </>
            )}
          </div>

          {/* 控制面板工具列 */}
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              gap: 16,
              flexWrap: "wrap",
              borderBottom: "1px solid #e2e8f0",
              paddingBottom: "0px",
              marginBottom: "16px",
            }}
          >
            <div style={{ display: "flex", gap: "24px", margin: 0, padding: 0 }}>
              {[
                { key: "OPEN", label: "開啟中", count: tabCounts.OPEN },
                { key: "CLOSED", label: "已關閉", count: tabCounts.CLOSED },
                { key: "ALL", label: "全部", count: tabCounts.ALL },
              ].map((tab) => {
                const isActive = statusFilter === tab.key;
                return (
                  <button
                    key={tab.key}
                    type="button"
                    onClick={() => {
                      setStatusFilter(tab.key as any);
                      setShowAllEvents(false);
                    }}
                    style={{
                      background: "transparent",
                      color: isActive ? "#2563eb" : "#64748b",
                      border: "none",
                      borderBottom: isActive ? "2px solid #2563eb" : "2px solid transparent",
                      padding: "12px 4px",
                      fontSize: "14px",
                      fontWeight: isActive ? 600 : 500,
                      cursor: "pointer",
                      marginBottom: "-1px",
                      transition: "all 0.15s",
                      display: "flex",
                      alignItems: "center",
                      gap: "4px",
                    }}
                  >
                    <span>{tab.label}</span>
                    <span
                      style={{
                        fontSize: "12px",
                        color: isActive ? "#2563eb" : "#94a3b8",
                        fontWeight: 400,
                      }}
                    >
                      ({tab.count})
                    </span>
                  </button>
                );
              })}
            </div>

            {/* 右側：時間範圍篩選 + 排序選單 */}
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: "16px",
                flexWrap: "wrap",
                paddingBottom: "10px",
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                <span style={{ fontSize: "13px", color: "#64748b", fontWeight: 500 }}>
                  時間範圍:
                </span>
                <select
                  value={timeFilter}
                  onChange={(e) => {
                    setTimeFilter(e.target.value as any);
                    setShowAllEvents(false);
                  }}
                  style={{
                    padding: "6px 10px",
                    borderRadius: "6px",
                    border: "1px solid #cbd5e1",
                    fontSize: "13px",
                    color: "#1e293b",
                    background: "white",
                  }}
                >
                  <option value="3DAYS">近 3 天</option>
                  <option value="7DAYS">近 7 天</option>
                  <option value="30DAYS">近 30 天</option>
                  <option value="ALL">全部歷史時間</option>
                </select>
              </div>

              {/* 排序選擇項目 */}
              <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                <span style={{ fontSize: "13px", color: "#64748b", fontWeight: 500 }}>
                  排序方式:
                </span>
                <select
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value as any)}
                  style={{
                    padding: "6px 10px",
                    borderRadius: "6px",
                    border: "1px solid #cbd5e1",
                    fontSize: "13px",
                    color: "#1e293b",
                    background: "white",
                  }}
                >
                  <option value="NEWEST">建立時間：最新到最舊</option>
                  <option value="OLDEST">建立時間：最舊到最新</option>
                  <option value="SEVERITY_HIGH">嚴重程度：由高到低</option>
                  <option value="SEVERITY_LOW">嚴重程度：由低到高</option>
                  <option value="TYPE">依照類型名稱排序</option>
                </select>
              </div>
            </div>
          </div>

          {/* 表格容器 */}
          <div style={{ overflowX: "auto", width: "100%" }}>
            <table
              style={{
                width: "100%",
                borderCollapse: "collapse",
                marginTop: "4px",
                textAlign: "left",
              }}
            >
              <thead>
                <tr style={{ backgroundColor: "#f8fafc", borderBottom: "2px solid #e2e8f0" }}>
                  <th
                    style={{
                      padding: "12px 8px",
                      fontSize: "13px",
                      fontWeight: 600,
                      color: "#64748b",
                      width: "45%",
                    }}
                  >
                    事件名稱與說明
                  </th>
                  <th
                    style={{
                      padding: "12px 8px",
                      fontSize: "13px",
                      fontWeight: 600,
                      color: "#64748b",
                    }}
                  >
                    類型
                  </th>
                  <th
                    style={{
                      padding: "12px 8px",
                      fontSize: "13px",
                      fontWeight: 600,
                      color: "#64748b",
                    }}
                  >
                    層級
                  </th>
                  <th
                    style={{
                      padding: "12px 8px",
                      fontSize: "13px",
                      fontWeight: 600,
                      color: "#64748b",
                    }}
                  >
                    建立時間 (相對)
                  </th>
                  <th
                    style={{
                      padding: "12px 8px",
                      fontSize: "13px",
                      fontWeight: 600,
                      color: "#64748b",
                      textAlign: "right",
                    }}
                  >
                    操作
                  </th>
                </tr>
              </thead>
              <tbody>
                {filteredAndSortedEvents.length === 0 ? (
                  <tr>
                    <td
                      colSpan={5}
                      style={{
                        padding: "32px 0",
                        color: "#64748b",
                        fontSize: "14px",
                        textAlign: "center",
                      }}
                    >
                      當前篩選條件下，無任何事件紀錄。
                    </td>
                  </tr>
                ) : (
                  visibleEvents.map((ev) => {
                    const currentNow = new Date();
                    const eventDateObj = new Date(ev.startedAt);
                    const diffInEvMinutes = Math.floor(
                      (currentNow.getTime() - eventDateObj.getTime()) / (1000 * 60),
                    );

                    let evRelativeTime = "";
                    if (diffInEvMinutes >= 0 && diffInEvMinutes < 60) {
                      evRelativeTime = `${diffInEvMinutes} 分鐘前`;
                    } else if (diffInEvMinutes < 1440) {
                      evRelativeTime = `${Math.floor(diffInEvMinutes / 60)} 小時前`;
                    } else {
                      evRelativeTime = `${Math.floor(diffInEvMinutes / 1440)} 天前`;
                    }

                    const evTimeOptions: Intl.DateTimeFormatOptions = {
                      hour: "numeric",
                      minute: "2-digit",
                      hour12: false,
                    };
                    const evDisplayTime = `${eventDateObj.getFullYear()}/${eventDateObj.getMonth() + 1}/${eventDateObj.getDate()} ${eventDateObj.toLocaleTimeString("zh-TW", evTimeOptions)}`;

                    return (
                      <tr
                        key={ev.id}
                        style={{
                          borderBottom: "1px solid #e2e8f0",
                          backgroundColor: ev.closed ? "#f8fafc" : "#ffffff",
                          opacity: ev.closed ? 0.8 : 1,
                          transition: "background-color 0.2s",
                        }}
                      >
                        <td style={{ padding: "14px 8px", verticalAlign: "middle" }}>
                          <div style={{ display: "flex", alignItems: "flex-start", gap: "8px" }}>
                            <span
                              style={{
                                width: "7px",
                                height: "7px",
                                borderRadius: "50%",
                                backgroundColor: ev.closed ? "#94a3b8" : "#22c55e",
                                display: "inline-block",
                                flexShrink: 0,
                                marginTop: "6px",
                              }}
                            />
                            <div>
                              {/* 點擊事件標題跳轉去 Dashboard */}
                              <button
                                type="button"
                                title="點擊進入該事件的通報統計儀表板"
                                onClick={() => {
                                  window.location.href = `/dashboard?eventId=${ev.id}`;
                                }}
                                style={{
                                  background: "transparent",
                                  border: "none",
                                  padding: 0,
                                  margin: 0,
                                  textAlign: "left",
                                  fontWeight: ev.closed ? 500 : 600,
                                  color: ev.closed ? "#64748b" : "#2563eb",
                                  fontSize: "14px",
                                  cursor: "pointer",
                                  textDecoration: "underline transparent",
                                  transition: "all 0.15s ease",
                                  fontFamily: "inherit",
                                }}
                                onMouseOver={(e) => {
                                  if (!ev.closed) {
                                    e.currentTarget.style.textDecoration = "underline";
                                    e.currentTarget.style.color = "#1d4ed8";
                                  }
                                }}
                                onMouseOut={(e) => {
                                  e.currentTarget.style.textDecoration = "underline transparent";
                                  e.currentTarget.style.color = ev.closed ? "#64748b" : "#2563eb";
                                }}
                              >
                                {ev.title}
                              </button>

                              {/* 補充說明 */}
                              {(ev as any).description && (
                                <div
                                  style={{
                                    fontSize: "12px",
                                    color: "#64748b",
                                    marginTop: "4px",
                                    fontWeight: 400,
                                    lineHeight: "1.4",
                                  }}
                                >
                                  {(ev as any).description}
                                </div>
                              )}
                            </div>
                          </div>
                        </td>

                        {/* 類型 Badge */}
                        <td style={{ padding: "14px 8px", verticalAlign: "middle" }}>
                          <span
                            style={{
                              backgroundColor: "#e2e8f0",
                              color: "#334155",
                              padding: "4px 8px",
                              borderRadius: "6px",
                              fontSize: "12px",
                              fontWeight: 500,
                            }}
                          >
                            {ev.type}
                          </span>
                        </td>

                        {/* 層級彩色 Badge */}
                        <td style={{ padding: "14px 8px", verticalAlign: "middle" }}>
                          <span style={getSeverityBadgeStyle(ev.severity)}>{ev.severity}</span>
                        </td>

                        {/* 時間與時效性欄位 */}
                        <td
                          style={{
                            padding: "14px 8px",
                            verticalAlign: "middle",
                            color: "#475569",
                            fontSize: "13px",
                          }}
                        >
                          <div
                            style={{
                              fontWeight: ev.closed ? 400 : 600,
                              color: ev.closed ? "#64748b" : "#2563eb",
                            }}
                          >
                            {evRelativeTime}
                          </div>
                          <div style={{ fontSize: "11px", color: "#94a3b8", marginTop: "2px" }}>
                            {evDisplayTime}
                          </div>
                        </td>

                        {/* 結案、開啟按鈕 */}
                        <td
                          style={{
                            padding: "14px 8px",
                            verticalAlign: "middle",
                            textAlign: "right",
                          }}
                        >
                          <button
                            type="button"
                            onClick={() => toggleEvent(ev)}
                            style={{
                              display: "inline-flex",
                              alignItems: "center",
                              gap: "4px",
                              background: ev.closed ? "#16a34a" : "#dc2626",
                              color: "#ffffff",
                              border: "none",
                              padding: "7px 14px",
                              borderRadius: "6px",
                              fontSize: "13px",
                              fontWeight: 600,
                              cursor: "pointer",
                              boxShadow: !ev.closed
                                ? "0 1px 2px rgba(220, 38, 38, 0.2)"
                                : "0 1px 2px rgba(22, 163, 74, 0.2)",
                              transition: "all 0.2s ease",
                            }}
                            onMouseOver={(e) => {
                              e.currentTarget.style.backgroundColor = ev.closed
                                ? "#15803d"
                                : "#b91c1c";
                            }}
                            onMouseOut={(e) => {
                              e.currentTarget.style.backgroundColor = ev.closed
                                ? "#16a34a"
                                : "#dc2626";
                            }}
                          >
                            {ev.closed ? "開啟" : "關閉"}
                          </button>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {/* 效能過載保護分頁控制鈕 */}
          {filteredAndSortedEvents.length > 10 && (
            <button
              onClick={() => setShowAllEvents((v) => !v)}
              style={{
                marginTop: 16,
                border: 0,
                background: "#f1f5f9",
                color: "#2563eb",
                width: "100%",
                padding: "10px 0",
                borderRadius: "6px",
                fontSize: "13px",
                fontWeight: 600,
                cursor: "pointer",
                textAlign: "center",
                transition: "background 0.2s",
              }}
            >
              {showAllEvents
                ? "收合歷史事件"
                : `展開其餘 ${filteredAndSortedEvents.length - 10} 筆歷史紀錄`}
            </button>
          )}
        </div>
      )}

      {view === "system" && (
        <div className="card">
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              gap: 12,
              flexWrap: "wrap",
              marginBottom: 16,
            }}
          >
            <div>
              <h2 style={{ marginBottom: 4 }}>{t("systemStatus")}</h2>
              <p style={{ margin: 0, color: "#64748b", fontSize: 14 }}>{systemStatusDescription}</p>
            </div>
            <button
              type="button"
              onClick={() => loadSystemStatus()}
              disabled={systemStatusBusy}
              style={{
                border: 0,
                borderRadius: 6,
                background: "#0f172a",
                color: "white",
                padding: "8px 14px",
                fontWeight: 700,
              }}
            >
              {systemStatusBusy ? t("loading") : t("refresh")}
            </button>
          </div>

          {systemStatusError && <p className="err">{systemStatusError}</p>}
          {!systemStatus && !systemStatusError && (
            <div
              style={{
                padding: 16,
                border: "1px solid #e2e8f0",
                borderRadius: 8,
                background: "#f8fafc",
                color: "#475569",
              }}
            >
              維運檢查中，通常 1 秒內完成...
            </div>
          )}
          {systemStatus && (
            <>
              <div className="stats-grid">
                <StatusTile
                  label="API"
                  value={systemStatus.api.ok ? t("healthy") : t("degraded")}
                  tone={systemStatus.api.ok ? "good" : "bad"}
                  detail={`uptime ${Math.round(systemStatus.api.uptimeSeconds)}s`}
                />
                <StatusTile
                  label={t("database")}
                  value={systemStatus.deps.db.ok ? t("healthy") : t("degraded")}
                  tone={systemStatus.deps.db.ok ? "good" : "bad"}
                  detail={
                    systemStatus.deps.db.latencyMs !== undefined
                      ? `${systemStatus.deps.db.latencyMs} ms`
                      : systemStatus.deps.db.error
                  }
                />
                <StatusTile
                  label={t("redis")}
                  value={systemStatus.deps.redis.ok ? t("healthy") : t("degraded")}
                  tone={systemStatus.deps.redis.ok ? "good" : "bad"}
                  detail={
                    systemStatus.deps.redis.latencyMs !== undefined
                      ? `${systemStatus.deps.redis.latencyMs} ms`
                      : systemStatus.deps.redis.error
                  }
                />
                <StatusTile
                  label="開啟事件"
                  value={systemStatus.counts.events.open}
                  detail={`${systemStatus.counts.events.closed} 已關閉`}
                />
                <StatusTile
                  label="啟用員工"
                  value={systemStatus.counts.employees.active}
                  detail={systemScopeIsGlobal ? "全域名冊" : "此工作區名冊"}
                />
                <StatusTile
                  label="已設定工作區"
                  value={systemStatus.counts.workAreas?.total ?? 0}
                  detail="在地預設與災情來源"
                />
              </div>

              <div
                style={{
                  marginTop: 16,
                  padding: 14,
                  borderRadius: 8,
                  background: "#f8fafc",
                  border: "1px solid #dbe3ef",
                }}
              >
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    gap: 12,
                    flexWrap: "wrap",
                    alignItems: "center",
                    marginBottom: 12,
                  }}
                >
                  <div>
                    <h3 style={{ margin: "0 0 4px", fontSize: 15 }}>Demo 控制台</h3>
                    <div style={{ color: "#64748b", fontSize: 13 }}>
                      重置簡報狀態，或用佇列跑一波回報流量。
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={resetDemoFromSystem}
                    disabled={demoResetBusy || systemStatusBusy}
                    style={{
                      border: 0,
                      borderRadius: 6,
                      background: demoResetBusy ? "#94a3b8" : "#0f172a",
                      color: "white",
                      padding: "8px 12px",
                      fontWeight: 800,
                      cursor: demoResetBusy ? "not-allowed" : "pointer",
                    }}
                  >
                    {demoResetBusy ? "重置中..." : "重置 Demo"}
                  </button>
                </div>

                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
                    gap: 10,
                    alignItems: "end",
                  }}
                >
                  <label style={{ display: "grid", gap: 6, fontSize: 13, color: "#475569" }}>
                    突增回報數
                    <select
                      value={demoLoadRequests}
                      onChange={(e) => setDemoLoadRequests(Number(e.target.value))}
                      disabled={demoLoadBusy}
                      aria-label="突增回報數"
                    >
                      <option value={100}>100</option>
                      <option value={300}>300</option>
                      <option value={500}>500</option>
                      <option value={1000}>1000</option>
                      <option value={2000}>2000</option>
                    </select>
                  </label>
                  <button
                    type="button"
                    onClick={runDemoLoadTestFromSystem}
                    disabled={demoLoadBusy || systemStatusBusy}
                    style={{
                      border: 0,
                      borderRadius: 6,
                      background: demoLoadBusy ? "#94a3b8" : "#2563eb",
                      color: "white",
                      padding: "9px 12px",
                      fontWeight: 800,
                      cursor: demoLoadBusy ? "not-allowed" : "pointer",
                    }}
                  >
                    {demoLoadBusy ? "執行中..." : "執行 Load Test"}
                  </button>
                  <div style={{ color: "#64748b", fontSize: 13 }}>
                    結果會寫入稽核紀錄，並更新下方 queue 數字。
                  </div>
                </div>

                {(demoResetToast || demoLoadToast) && (
                  <div style={{ display: "grid", gap: 6, marginTop: 10, fontSize: 13 }}>
                    {demoResetToast && (
                      <strong
                        style={{ color: demoResetToast.kind === "ok" ? "#15803d" : "#b91c1c" }}
                      >
                        {demoResetToast.text}
                      </strong>
                    )}
                    {demoLoadToast && (
                      <strong
                        style={{ color: demoLoadToast.kind === "ok" ? "#15803d" : "#b91c1c" }}
                      >
                        {demoLoadToast.text}
                      </strong>
                    )}
                  </div>
                )}

                {demoLoadResult && (
                  <div
                    style={{
                      display: "grid",
                      gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))",
                      gap: 10,
                      marginTop: 12,
                    }}
                  >
                    <MiniMetric
                      label="accepted"
                      value={`${demoLoadResult.accepted}/${demoLoadResult.requested}`}
                    />
                    <MiniMetric label="failed" value={demoLoadResult.failed} />
                    <MiniMetric
                      label="p95 / p99"
                      value={`${demoLoadResult.latencyMs.p95} / ${demoLoadResult.latencyMs.p99} ms`}
                    />
                    <MiniMetric label="queue" value={formatDemoQueueState(demoLoadResult)} />
                    <MiniMetric label="target employees" value={demoLoadResult.employeesTargeted} />
                    <MiniMetric label="event" value={demoLoadResult.event.title} />
                  </div>
                )}
              </div>

              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))",
                  gap: 14,
                  marginTop: 16,
                }}
              >
                <ProofPanel
                  title={`${t("queue")} · report.new`}
                  rows={systemStatus.queues.report}
                />
                <ProofPanel
                  title={`${t("queue")} · reminder.scan`}
                  rows={systemStatus.queues.reminder}
                />
                {systemStatus.counts.workAreas && (
                  <div
                    style={{
                      border: "1px solid #e2e8f0",
                      borderRadius: 8,
                      padding: 14,
                      background: "#f8fafc",
                    }}
                  >
                    <h3 style={{ margin: "0 0 10px", fontSize: 15 }}>
                      {systemScopeIsGlobal
                        ? `${visibleWorkAreaCount} 個工作區設定`
                        : "目前工作區設定"}
                    </h3>
                    <div style={{ display: "grid", gap: 6, maxHeight: 260, overflow: "auto" }}>
                      {systemStatus.counts.workAreas.rows.map((area) => (
                        <div
                          key={area.code}
                          style={{
                            display: "flex",
                            justifyContent: "space-between",
                            gap: 12,
                            padding: "6px 0",
                            borderBottom: "1px solid #e2e8f0",
                            fontSize: 13,
                          }}
                        >
                          <span>
                            <strong>{area.name}</strong>{" "}
                            <span style={{ color: "#64748b" }}>({area.code})</span>
                          </span>
                          <span style={{ color: "#475569" }}>
                            {area.countryCode.toUpperCase()} · {area.activeEmployees} 啟用
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
                <div
                  style={{
                    border: "1px solid #e2e8f0",
                    borderRadius: 8,
                    padding: 14,
                    background: "#f8fafc",
                  }}
                >
                  <h3 style={{ margin: "0 0 10px", fontSize: 15 }}>提醒排程與發送紀錄</h3>
                  <div style={{ display: "grid", gap: 8, fontSize: 13 }}>
                    <div style={{ display: "flex", justifyContent: "space-between", gap: 12 }}>
                      <span style={{ color: "#64748b" }}>排程</span>
                      <strong>
                        {systemStatus.reminderSchedule?.enabled
                          ? `自動 · ${Math.round((systemStatus.reminderSchedule.intervalMs ?? 0) / 1000)} 秒`
                          : "手動觸發"}
                      </strong>
                    </div>
                    <div style={{ display: "flex", justifyContent: "space-between", gap: 12 }}>
                      <span style={{ color: "#64748b" }}>下次掃描</span>
                      <strong>
                        {systemStatus.reminderSchedule?.nextRunAt
                          ? new Date(systemStatus.reminderSchedule.nextRunAt).toLocaleTimeString()
                          : "尚未排程"}
                      </strong>
                    </div>
                    <div style={{ display: "flex", justifyContent: "space-between", gap: 12 }}>
                      <span style={{ color: "#64748b" }}>24 小時通知</span>
                      <strong>{systemStatus.counts.notifications24h}</strong>
                    </div>
                    <div style={{ display: "flex", justifyContent: "space-between", gap: 12 }}>
                      <span style={{ color: "#64748b" }}>{t("latestReminder")}</span>
                      <strong>
                        {systemStatus.latestReminderAt
                          ? new Date(systemStatus.latestReminderAt).toLocaleString()
                          : "尚無紀錄"}
                      </strong>
                    </div>
                    <div
                      style={{
                        display: "grid",
                        gridTemplateColumns: "1fr auto",
                        gap: 8,
                        alignItems: "center",
                        marginTop: 4,
                      }}
                    >
                      <select
                        value={scheduleIntervalMs}
                        onChange={(e) => setScheduleIntervalMs(Number(e.target.value))}
                        disabled={scheduleBusy}
                        aria-label="自動提醒間隔"
                      >
                        <option value={60_000}>每 1 分鐘</option>
                        <option value={300_000}>每 5 分鐘</option>
                        <option value={900_000}>每 15 分鐘</option>
                      </select>
                      <button
                        type="button"
                        onClick={() =>
                          updateReminderSchedule(!systemStatus.reminderSchedule?.enabled)
                        }
                        disabled={scheduleBusy}
                        style={{
                          border: 0,
                          borderRadius: 6,
                          background: systemStatus.reminderSchedule?.enabled
                            ? "#dc2626"
                            : "#16a34a",
                          color: "white",
                          padding: "8px 10px",
                          fontWeight: 700,
                          whiteSpace: "nowrap",
                          cursor: scheduleBusy ? "not-allowed" : "pointer",
                        }}
                      >
                        {systemStatus.reminderSchedule?.enabled ? "停用" : "啟用"}
                      </button>
                    </div>
                    {scheduleToast && (
                      <div
                        style={{
                          color: scheduleToast.kind === "ok" ? "#15803d" : "#b91c1c",
                          fontWeight: 700,
                        }}
                      >
                        {scheduleToast.text}
                      </div>
                    )}
                  </div>
                </div>
              </div>

              <div
                style={{
                  marginTop: 16,
                  padding: 14,
                  borderRadius: 8,
                  background: "#f8fafc",
                  border: "1px solid #e2e8f0",
                }}
              >
                <h3 style={{ margin: "0 0 10px", fontSize: 15 }}>最近稽核紀錄</h3>
                {auditLogs.length === 0 ? (
                  <p style={{ margin: 0, color: "#64748b", fontSize: 13 }}>尚無稽核紀錄。</p>
                ) : (
                  <div style={{ overflowX: "auto" }}>
                    <table style={{ width: "100%", background: "white" }}>
                      <thead>
                        <tr>
                          <th>時間</th>
                          <th>操作者</th>
                          <th>動作</th>
                          <th>目標</th>
                        </tr>
                      </thead>
                      <tbody>
                        {auditLogs.slice(0, 8).map((row) => (
                          <tr key={row.id}>
                            <td>{new Date(row.createdAt).toLocaleString()}</td>
                            <td>
                              <div style={{ fontWeight: 700 }}>{row.actor.name}</div>
                              <div style={{ fontSize: 11, color: "#64748b" }}>
                                {row.actor.email}
                              </div>
                            </td>
                            <td>{row.action}</td>
                            <td style={{ color: "#64748b", fontSize: 12 }}>{row.target ?? "-"}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              <div
                style={{
                  marginTop: 16,
                  padding: 12,
                  borderRadius: 8,
                  background: "#f8fafc",
                  border: "1px solid #e2e8f0",
                  fontSize: 12,
                  color: "#475569",
                }}
              >
                Commit: <strong>{systemStatus.api.commit ?? "local-dev"}</strong> · 版本:{" "}
                <strong>{systemStatus.api.version ?? "0.1.0"}</strong> · 伺服器時間:{" "}
                <strong>{new Date(systemStatus.api.now).toLocaleString()}</strong>
              </div>
            </>
          )}
        </div>
      )}

      {view === "employees" && <EmployeeManagement />}
    </div>
  );
}

function StatusTile({
  label,
  value,
  detail,
  tone = "neutral",
}: {
  label: string;
  value: string | number;
  detail?: string;
  tone?: "good" | "bad" | "neutral";
}) {
  let color = "#2563eb";
  if (tone === "good") color = "#16a34a";
  if (tone === "bad") color = "#dc2626";
  return (
    <div className="stat" style={{ borderTopColor: color }}>
      <div className="v" style={{ color, fontSize: typeof value === "number" ? 28 : 18 }}>
        {value}
      </div>
      <div className="l">{label}</div>
      {detail && (
        <div style={{ marginTop: 6, fontSize: 12, color: "#64748b", textTransform: "none" }}>
          {detail}
        </div>
      )}
    </div>
  );
}

function ProofPanel({ title, rows }: { title: string; rows: Record<string, number> }) {
  const entries = Object.entries(rows);
  return (
    <div
      style={{
        border: "1px solid #e2e8f0",
        borderRadius: 8,
        padding: 14,
        background: "#f8fafc",
      }}
    >
      <h3 style={{ margin: "0 0 10px", fontSize: 15 }}>{title}</h3>
      <div style={{ display: "grid", gap: 8 }}>
        {entries.map(([key, value]) => (
          <div
            key={key}
            style={{
              display: "flex",
              justifyContent: "space-between",
              gap: 12,
              fontSize: 13,
            }}
          >
            <span style={{ color: "#64748b" }}>{key}</span>
            <strong>{value}</strong>
          </div>
        ))}
      </div>
    </div>
  );
}

function MiniMetric({ label, value }: { label: string; value: string | number }) {
  return (
    <div
      style={{
        border: "1px solid #e2e8f0",
        borderRadius: 8,
        padding: 10,
        background: "white",
        minHeight: 68,
      }}
    >
      <div style={{ color: "#64748b", fontSize: 11, textTransform: "uppercase" }}>{label}</div>
      <div
        style={{
          color: "#0f172a",
          fontSize: 16,
          fontWeight: 800,
          marginTop: 6,
          overflowWrap: "anywhere",
        }}
      >
        {value}
      </div>
    </div>
  );
}
