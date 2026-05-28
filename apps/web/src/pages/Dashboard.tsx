import { useEffect, useState, useRef, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { api, API_BASE, type StatsResponse, type EventRow, type IncidentTimelineRow } from "../api";
import { EventStartedAt } from "../EventStartedAt";
import { formatEventStartedAt } from "../formatEventTime";
import { useAuth } from "../auth";

const selectStyle: React.CSSProperties = {
  padding: "6px 10px",
  borderRadius: "6px",
  border: "1px solid #cbd5e1",
  fontSize: "13px",
  color: "#1e293b",
  background: "white",
  height: "34px",
  boxSizing: "border-box",
  minWidth: 0,
};

const getStatusLabel = (t: any, status: string) => {
  if (status === "UNREPORTED") return t("unreported");
  if (status === "NEED_HELP") return t("needHelp");
  if (status === "INJURED") return t("injured");
  return t("safe");
};

const ESCALATION_LABELS: Record<string, string> = {
  CONTACTED: "已聯絡",
  ACKNOWLEDGED: "已確認",
  DISPATCHED: "已派人處理",
  RESOLVED: "已結案",
};

const ESCALATION_CHANNELS: Record<string, string> = {
  PHONE: "電話",
  SMS: "簡訊",
  LINE: "LINE",
  ON_SITE: "現場處理",
  OTHER: "其他",
};

function formatReportedPercent(value: number): string {
  if (value > 0 && value < 0.1) return "<0.1%";
  if (Number.isInteger(value)) return `${value}%`;
  let text = value.toFixed(2);
  while (text.endsWith("0")) text = text.slice(0, -1);
  if (text.endsWith(".")) text = text.slice(0, -1);
  return `${text}%`;
}

function timelineDotColor(kind: IncidentTimelineRow["kind"]): string {
  if (kind === "report") return "#16a34a";
  if (kind === "notification") return "#2563eb";
  return "#f59e0b";
}

function csvCell(value: string | number | null | undefined): string {
  const text = String(value ?? "");
  return `"${text.replace(/"/g, '""')}"`;
}

export default function Dashboard() {
  const { t, i18n } = useTranslation();
  const { user } = useAuth() as any;
  const [events, setEvents] = useState<EventRow[]>([]);
  const [sel, setSel] = useState<string | null>(null);
  const [stats, setStats] = useState<StatsResponse | null>(null);
  const [statsError, setStatsError] = useState("");
  const [timeline, setTimeline] = useState<IncidentTimelineRow[]>([]);
  const [timelineBusy, setTimelineBusy] = useState(false);
  const [escalationBusy, setEscalationBusy] = useState<string | null>(null);
  const [lineBusy, setLineBusy] = useState<string | null>(null);
  const [lineToast, setLineToast] = useState<{ kind: "ok" | "err"; text: string } | null>(null);
  const sseRef = useRef<EventSource | null>(null);
  const requestSeqRef = useRef(0);

  // 員工資料專屬的篩選與排序狀態
  const [empSearchQuery, setEmpSearchQuery] = useState("");
  const [empStatusFilter, setEmpStatusFilter] = useState<
    "ALL" | "SAFE" | "NEED_HELP" | "INJURED" | "UNREPORTED"
  >("ALL");
  const [sortBy, setSortBy] = useState<"NAME_ASC" | "NAME_DESC" | "STATUS_PRIORITY">("NAME_ASC");
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(50);

  useEffect(() => {
    if (!user) return;

    const fetchEventSource = user.role === "ADMIN" ? api.adminEvents() : api.openEvents();

    fetchEventSource.then((evs) => {
      setEvents(evs);

      const urlParams = new URLSearchParams(window.location.search);
      const queryId = urlParams.get("eventId");
      const pathSegments = window.location.pathname.split("/");
      const pathId = pathSegments[pathSegments.length - 1];
      const targetEventId = queryId || (pathId && pathId !== "dashboard" ? pathId : null);

      if (targetEventId) {
        setSel(targetEventId);
      } else if (evs[0]) {
        setSel(evs[0].id);
      }
    });
  }, [user]);

  // 當員工篩選條件或排序變更時，自動將頁碼回歸第一頁
  useEffect(() => {
    setCurrentPage(1);
  }, [empSearchQuery, empStatusFilter, sortBy, pageSize]);

  const filteredAndSortedEmployees = useMemo(() => {
    if (!stats?.rows) return [];

    const q = empSearchQuery.trim().toLowerCase();
    let result = stats.rows.filter((row) => {
      if (empStatusFilter !== "ALL" && row.status !== empStatusFilter) {
        return false;
      }
      if (q) {
        const haystack = [
          row.name,
          row.email,
          row.phone ?? "",
          row.location ?? "",
          row.message ?? "",
        ]
          .join(" ")
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });

    result = [...result].sort((a, b) => {
      switch (sortBy) {
        case "NAME_DESC":
          return b.name.localeCompare(a.name, "zh-TW");
        case "STATUS_PRIORITY": {
          // 依指定權重進行排序（未回報 -> 需要幫助 -> 受傷 -> 安全）
          const weights: Record<string, number> = {
            UNREPORTED: 0,
            NEED_HELP: 1,
            INJURED: 2,
            SAFE: 3,
          };
          return (
            (weights[a.status] ?? 9) - (weights[b.status] ?? 9) ||
            a.name.localeCompare(b.name, "zh-TW")
          );
        }
        case "NAME_ASC":
        default:
          return a.name.localeCompare(b.name, "zh-TW");
      }
    });

    return result;
  }, [stats?.rows, empSearchQuery, empStatusFilter, sortBy]);

  // 分頁切片計算
  const paginatedEmployees = useMemo(() => {
    const startIndex = (currentPage - 1) * pageSize;
    const endIndex = startIndex + pageSize;
    return filteredAndSortedEmployees.slice(startIndex, endIndex);
  }, [filteredAndSortedEmployees, currentPage, pageSize]);

  const totalPages = Math.ceil(filteredAndSortedEmployees.length / pageSize);

  const hasActiveFilters = empSearchQuery.trim() !== "" || empStatusFilter !== "ALL";

  const attentionRows = useMemo(() => {
    if (!stats?.rows) return [];
    return stats.rows
      .filter(
        (row) =>
          row.status === "NEED_HELP" || row.status === "INJURED" || row.status === "UNREPORTED",
      )
      .slice(0, 5);
  }, [stats?.rows]);

  const resetListFilters = () => {
    setEmpSearchQuery("");
    setEmpStatusFilter("ALL");
    setSortBy("NAME_ASC");
  };

  const exportCsv = () => {
    if (!stats) return;
    const rows = filteredAndSortedEmployees.map((row) => [
      stats.event.title,
      row.name,
      row.email,
      row.phone ?? "",
      getStatusLabel(t, row.status),
      row.location ?? "",
      row.message ?? "",
      row.reportedAt ? new Date(row.reportedAt).toLocaleString() : "",
    ]);
    const header = [
      "Event",
      "Name",
      "Email",
      "Phone",
      "Status",
      "Location",
      "Message",
      "Reported At",
    ];
    const csv = [header, ...rows].map((line) => line.map(csvCell).join(",")).join("\n");
    const blob = new Blob([`\uFEFF${csv}`], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${stats.event.title.replace(/[^\w.-]+/g, "_")}-reports.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const loadTimeline = async (eventId = sel) => {
    if (!eventId) return;
    setTimelineBusy(true);
    try {
      setTimeline(await api.eventTimeline(eventId));
    } catch {
      setTimeline([]);
    } finally {
      setTimelineBusy(false);
    }
  };

  const refresh = async (eventId = sel) => {
    if (!eventId) return;
    const requestSeq = ++requestSeqRef.current;
    setStatsError("");
    try {
      const next = await api.stats(eventId);
      if (requestSeq === requestSeqRef.current) setStats(next);
    } catch (e) {
      if (requestSeq === requestSeqRef.current) {
        setStatsError(e instanceof Error ? e.message : String(e));
      }
    }
  };

  const updateEscalation = async (
    empId: string,
    outcome: "CONTACTED" | "ACKNOWLEDGED" | "DISPATCHED" | "RESOLVED",
    channel: "PHONE" | "SMS" | "LINE" | "ON_SITE" | "OTHER" = "PHONE",
  ) => {
    if (!sel) return;
    setEscalationBusy(empId);
    try {
      await api.updateEscalation(sel, empId, { outcome, channel });
      await Promise.all([refresh(sel), loadTimeline(sel)]);
    } finally {
      setEscalationBusy(null);
    }
  };

  const sendLinePush = async (row: StatsResponse["rows"][number]) => {
    if (!sel || lineBusy) return;
    setLineBusy(row.empId);
    setLineToast(null);
    try {
      await api.sendLinePush(sel, row.empId);
      setLineToast({ kind: "ok", text: `已送出 LINE 推播給 ${row.name}` });
      await Promise.all([refresh(sel), loadTimeline(sel)]);
    } catch (err) {
      const raw = err instanceof Error ? err.message : String(err);
      let text = `LINE 推播失敗：${raw}`;
      if (raw === "line_not_bound") {
        text = `${row.name} 尚未綁定 LINE。請員工先加官方帳號並傳「綁定 ${row.email}」。`;
      } else if (raw === "line_not_configured") {
        text = "LINE 尚未完成 API 設定。";
      }
      setLineToast({ kind: "err", text });
    } finally {
      setLineBusy(null);
    }
  };

  useEffect(() => {
    if (!sel) return;
    setStats(null);
    refresh(sel);
    loadTimeline(sel);

    const token = localStorage.getItem("token") ?? "";
    const es = new EventSource(`${API_BASE}/streams/stats?token=${encodeURIComponent(token)}`);
    sseRef.current = es;
    let pollId: number | null = null;

    es.addEventListener("stats", (ev) => {
      try {
        const payload = JSON.parse((ev as MessageEvent).data) as { eventId: string };
        if (payload.eventId === sel) refresh(sel);
      } catch {
        refresh(sel);
      }
    });
    es.addEventListener("error", () => {
      es.close();
      if (pollId == null) pollId = window.setInterval(() => refresh(sel), 3000);
    });

    return () => {
      requestSeqRef.current++;
      es.close();
      if (pollId != null) clearInterval(pollId);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sel]);

  const getStatusBadgeStyle = (status: string) => {
    const base: React.CSSProperties = {
      padding: "4px 10px",
      borderRadius: "6px",
      fontSize: "12px",
      fontWeight: 700,
      display: "inline-block",
      textAlign: "center",
      minWidth: "68px",
      boxSizing: "border-box",
    };

    switch (status) {
      case "UNREPORTED":
        return {
          ...base,
          backgroundColor: "#f1f5f9",
          color: "#475569",
          border: "1px solid #cbd5e1",
        };
      case "NEED_HELP":
        return {
          ...base,
          backgroundColor: "#fff7ed",
          color: "#c2410c",
          border: "1px solid #fed7aa",
        };
      case "INJURED":
        return {
          ...base,
          backgroundColor: "#fef2f2",
          color: "#991b1b",
          border: "1px solid #fca5a5",
        };
      case "SAFE":
      default:
        return {
          ...base,
          backgroundColor: "#f0fdf4",
          color: "#166534",
          border: "1px solid #bbf7d0",
        };
    }
  };

  const pageButtonStyle = (disabled: boolean): React.CSSProperties => ({
    padding: "4px 10px",
    border: "1px solid #cbd5e1",
    borderRadius: "4px",
    background: disabled ? "#f1f5f9" : "#ffffff",
    color: disabled ? "#94a3b8" : "#334155",
    cursor: disabled ? "not-allowed" : "pointer",
    fontSize: "13px",
    fontWeight: 600,
    height: "28px",
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
  });

  if (events.length === 0 && !sel) {
    return (
      <div className="card">
        <h2>{t("dashboard")}</h2>
        <p>{t("noOpenEvents")}</p>
      </div>
    );
  }

  if (!stats) {
    return (
      <div className="card">
        <h2>{t("dashboard")}</h2>
        <p>{statsError ? `資料載入失敗：${statsError}` : "正在載入事件資料..."}</p>
      </div>
    );
  }

  let timelinePanel = <p style={{ margin: 0, color: "#64748b", fontSize: 13 }}>尚無事件紀錄。</p>;
  if (timelineBusy && timeline.length === 0) {
    timelinePanel = <p style={{ margin: 0, color: "#64748b", fontSize: 13 }}>載入時間線...</p>;
  } else if (timeline.length > 0) {
    timelinePanel = (
      <div style={{ display: "grid", gap: 8, maxHeight: 220, overflow: "auto" }}>
        {timeline.slice(0, 8).map((entry) => (
          <div
            key={entry.id}
            style={{
              display: "grid",
              gridTemplateColumns: "auto 1fr",
              gap: 8,
              alignItems: "start",
              fontSize: 12,
            }}
          >
            <span
              style={{
                marginTop: 4,
                width: 8,
                height: 8,
                borderRadius: 999,
                background: timelineDotColor(entry.kind),
              }}
            />
            <div>
              <div style={{ fontWeight: 700, color: "#0f172a" }}>{entry.title}</div>
              <div style={{ color: "#64748b" }}>
                {entry.actorName} · {new Date(entry.createdAt).toLocaleString()}
              </div>
            </div>
          </div>
        ))}
      </div>
    );
  }

  return (
    <div>
      {/* 選擇事件獨立選單 */}
      <div className="card" style={{ padding: "14px 20px", marginBottom: "16px" }}>
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: "10px",
            width: "100%",
            flexWrap: "wrap",
          }}
        >
          <strong style={{ fontSize: "14px", color: "#0f172a", whiteSpace: "nowrap" }}>
            {t("selectEvent")}:
          </strong>
          <select
            value={sel ?? ""}
            onChange={(e) => setSel(e.target.value)}
            style={{
              flex: "1 1 260px",
              minWidth: 0,
              maxWidth: "100%",
              borderRadius: "6px",
              padding: "9px 14px",
              border: "1px solid #cbd5e1",
              color: "#1e293b",
              backgroundColor: "white",
              cursor: "pointer",
              fontSize: "14px",
              outline: "none",
            }}
          >
            {events.length === 0 && <option value="">(目前無任何災害事件紀錄)</option>}
            {events.map((ev) => {
              const startedLabel = formatEventStartedAt(ev.startedAt, i18n.language);
              return (
                <option key={ev.id} value={ev.id}>
                  {ev.title} ({ev.severity}) — {ev.closed ? "[已結案]" : "[開啟中]"}
                  {startedLabel ? ` · ${startedLabel}` : ""}
                </option>
              );
            })}
          </select>
        </div>
      </div>

      {/* 回報數據統計、搜尋 */}
      <div className="card" style={{ marginBottom: "16px" }}>
        <div
          style={{ display: "flex", alignItems: "center", textAlign: "left", marginBottom: "4px" }}
        >
          <div>
            <h2 style={{ margin: 0 }}>
              {stats.event.title}{" "}
              <small style={{ color: "#64748b", fontSize: 14 }}>({stats.event.severity})</small>
            </h2>
            {(() => {
              const ev = events.find((row) => row.id === sel);
              return ev ? (
                <EventStartedAt
                  startedAt={ev.startedAt}
                  style={{ marginTop: 6, marginBottom: 0 }}
                />
              ) : null;
            })()}
          </div>
          <button
            type="button"
            onClick={exportCsv}
            style={{
              marginLeft: "auto",
              border: "1px solid #cbd5e1",
              background: "#ffffff",
              color: "#0f172a",
              borderRadius: 6,
              padding: "7px 12px",
              fontSize: 13,
              fontWeight: 700,
              whiteSpace: "nowrap",
            }}
          >
            {t("exportCsv")}
          </button>
        </div>

        {/* 事件補充說明展示 */}
        {(stats.event as any).description && (
          <div
            style={{
              marginTop: "12px",
              padding: "10px 14px",
              background: "#f8fafc",
              borderLeft: "4px solid #cbd5e1",
              fontSize: "13px",
              color: "#475569",
              lineHeight: "1.5",
              textAlign: "left",
            }}
          >
            <strong>事件補充說明：</strong>
            {(stats.event as any).description}
          </div>
        )}

        {lineToast && (
          <div
            style={{
              marginTop: "12px",
              padding: "10px 14px",
              background: lineToast.kind === "ok" ? "#f0fdf4" : "#fef2f2",
              border: `1px solid ${lineToast.kind === "ok" ? "#bbf7d0" : "#fecaca"}`,
              borderRadius: 6,
              color: lineToast.kind === "ok" ? "#166534" : "#991b1b",
              fontSize: 13,
              fontWeight: 700,
              textAlign: "left",
            }}
          >
            {lineToast.text}
          </div>
        )}

        {/* 統計數字網格 */}
        <div className="stats-grid" style={{ marginTop: 16 }}>
          <div className="stat">
            <div className="v">{stats.total}</div>
            <div className="l">{t("total")}</div>
          </div>
          <div className="stat safe">
            <div className="v">{stats.safe}</div>
            <div className="l">{t("safe")}</div>
          </div>
          <div className="stat help">
            <div className="v">{stats.needHelp}</div>
            <div className="l">{t("needHelp")}</div>
          </div>
          <div className="stat injured">
            <div className="v">{stats.injured}</div>
            <div className="l">{t("injured")}</div>
          </div>
          <div className="stat unreported">
            <div className="v">{stats.unreported}</div>
            <div className="l">{t("unreported")}</div>
          </div>
        </div>
        <div className="progress">
          <div style={{ width: `${stats.percentReported}%` }} />
        </div>
        <div style={{ fontSize: 13, color: "#64748b", marginBottom: "16px" }}>
          {t("reportedPercent")}: {formatReportedPercent(stats.percentReported)}
        </div>

        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))",
            gap: 12,
            marginBottom: 18,
          }}
        >
          <div
            style={{
              border: "1px solid #e2e8f0",
              borderRadius: 8,
              padding: 14,
              background: "#f8fafc",
            }}
          >
            <h3 style={{ margin: "0 0 8px", fontSize: 15 }}>處置追蹤</h3>
            {attentionRows.length === 0 ? (
              <p style={{ margin: 0, color: "#64748b", fontSize: 13 }}>目前沒有待處理對象。</p>
            ) : (
              <div style={{ display: "grid", gap: 10 }}>
                {attentionRows.map((row) => (
                  <div
                    key={row.empId}
                    style={{
                      display: "grid",
                      gridTemplateColumns: "1fr auto",
                      gap: 10,
                      alignItems: "center",
                      paddingBottom: 8,
                      borderBottom: "1px solid #e2e8f0",
                    }}
                  >
                    <div>
                      <div style={{ fontWeight: 700, fontSize: 13 }}>{row.name}</div>
                      <div style={{ color: "#64748b", fontSize: 12 }}>
                        {getStatusLabel(t, row.status)}
                        {row.escalation
                          ? ` · ${ESCALATION_LABELS[row.escalation.outcome] ?? row.escalation.outcome}`
                          : " · 尚未記錄處置"}
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={escalationBusy === row.empId}
                      onClick={() => updateEscalation(row.empId, "CONTACTED", "PHONE")}
                      style={{
                        border: 0,
                        borderRadius: 6,
                        background: "#0f172a",
                        color: "white",
                        padding: "6px 10px",
                        fontWeight: 700,
                        fontSize: 12,
                      }}
                    >
                      已聯絡
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div
            style={{
              border: "1px solid #e2e8f0",
              borderRadius: 8,
              padding: 14,
              background: "#f8fafc",
            }}
          >
            <h3 style={{ margin: "0 0 8px", fontSize: 15 }}>事件時間線</h3>
            {timelinePanel}
          </div>
        </div>

        <div style={{ height: "1px", backgroundColor: "#f1f5f9", margin: "20px 0 16px" }}></div>

        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(3, 1fr)",
            gap: "16px",
            width: "100%",
            marginTop: "8px",
          }}
        >
          <label
            style={{
              display: "flex",
              flexDirection: "column",
              gap: 4,
              fontSize: 12,
              textAlign: "left",
            }}
          >
            <span style={{ color: "#64748b", fontWeight: 600 }}>搜尋員工</span>
            <input
              type="search"
              placeholder="輸入員工姓名或 Email 搜尋..."
              value={empSearchQuery}
              onChange={(e) => setEmpSearchQuery(e.target.value)}
              style={{ ...selectStyle, width: "100%" }}
            />
          </label>

          <label
            style={{
              display: "flex",
              flexDirection: "column",
              gap: 4,
              fontSize: 12,
              textAlign: "left",
            }}
          >
            <span style={{ color: "#64748b", fontWeight: 600 }}>回報狀態</span>
            <select
              value={empStatusFilter}
              onChange={(e) => setEmpStatusFilter(e.target.value as any)}
              style={{ ...selectStyle, width: "100%" }}
            >
              <option value="ALL">全部狀態</option>
              <option value="SAFE">{t("safe")}</option>
              <option value="NEED_HELP">{t("needHelp")}</option>
              <option value="INJURED">{t("injured")}</option>
              <option value="UNREPORTED">{t("unreported")}</option>
            </select>
          </label>

          <label
            style={{
              display: "flex",
              flexDirection: "column",
              gap: 4,
              fontSize: 12,
              textAlign: "left",
            }}
          >
            <span style={{ color: "#64748b", fontWeight: 600 }}>排序依據</span>
            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as any)}
              style={{ ...selectStyle, width: "100%" }}
            >
              <option value="NAME_ASC">姓名：由 A 到 Z</option>
              <option value="NAME_DESC">姓名：由 Z 到 A</option>
              <option value="STATUS_PRIORITY">狀態：依回報狀態優先</option>
            </select>
          </label>
        </div>
      </div>

      {/* 員工名單表格 */}
      <div className="card" style={{ padding: "20px", overflow: "hidden" }}>
        {/* 表格頂部分頁資訊與操作列 */}
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            paddingBottom: "12px",
            marginBottom: "14px",
            borderBottom: "1px solid #f1f5f9",
          }}
        >
          <div style={{ fontSize: 13, color: "#475569", textAlign: "left" }}>
            <span>
              顯示第{" "}
              <strong>
                {filteredAndSortedEmployees.length === 0 ? 0 : (currentPage - 1) * pageSize + 1}
              </strong>{" "}
              到{" "}
              <strong>{Math.min(currentPage * pageSize, filteredAndSortedEmployees.length)}</strong>{" "}
              筆 / 共 <strong>{filteredAndSortedEmployees.length}</strong> 筆資料
            </span>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={resetListFilters}
                style={{
                  border: 0,
                  background: "transparent",
                  color: "#2563eb",
                  fontSize: 13,
                  fontWeight: 600,
                  cursor: "pointer",
                  padding: 0,
                  marginLeft: 14,
                }}
              >
                清除篩選條件
              </button>
            )}
          </div>

          {/* 頂部快速分頁器 */}
          {filteredAndSortedEmployees.length > 0 && (
            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <select
                value={pageSize}
                onChange={(e) => setPageSize(Number(e.target.value))}
                style={{ ...selectStyle, padding: "4px 8px", fontSize: "12px", height: "28px" }}
              >
                <option value={10}>10 筆/頁</option>
                <option value={25}>25 筆/頁</option>
                <option value={50}>50 筆/頁</option>
                <option value={100}>100 筆/頁</option>
              </select>

              <button
                type="button"
                disabled={currentPage === 1}
                onClick={() => setCurrentPage(1)}
                style={pageButtonStyle(currentPage === 1)}
              >
                «
              </button>
              <button
                type="button"
                disabled={currentPage === 1}
                onClick={() => setCurrentPage((p) => Math.max(p - 1, 1))}
                style={pageButtonStyle(currentPage === 1)}
              >
                ‹
              </button>
              <span
                style={{ fontSize: "13px", fontWeight: 600, color: "#475569", padding: "0 2px" }}
              >
                {currentPage} / {totalPages || 1}
              </span>
              <button
                type="button"
                disabled={currentPage === totalPages || totalPages === 0}
                onClick={() => setCurrentPage((p) => Math.min(p + 1, totalPages))}
                style={pageButtonStyle(currentPage === totalPages || totalPages === 0)}
              >
                ›
              </button>
              <button
                type="button"
                disabled={currentPage === totalPages || totalPages === 0}
                onClick={() => setCurrentPage(totalPages)}
                style={pageButtonStyle(currentPage === totalPages || totalPages === 0)}
              >
                »
              </button>
            </div>
          )}
        </div>

        {/* 員工名單表格本體 */}
        <div style={{ overflowX: "auto", width: "100%" }}>
          <table style={{ width: "100%", borderCollapse: "collapse", textAlign: "left" }}>
            <thead>
              <tr style={{ borderBottom: "2px solid #e2e8f0", backgroundColor: "#f8fafc" }}>
                <th
                  style={{
                    padding: "12px 10px",
                    fontSize: "13px",
                    fontWeight: 600,
                    color: "#64748b",
                  }}
                >
                  {t("name")}
                </th>
                <th
                  style={{
                    padding: "12px 10px",
                    fontSize: "13px",
                    fontWeight: 600,
                    color: "#64748b",
                  }}
                >
                  {t("status")}
                </th>
                <th
                  style={{
                    padding: "12px 10px",
                    fontSize: "13px",
                    fontWeight: 600,
                    color: "#64748b",
                  }}
                >
                  {t("message")}
                </th>
                <th
                  style={{
                    padding: "12px 10px",
                    fontSize: "13px",
                    fontWeight: 600,
                    color: "#64748b",
                  }}
                >
                  處置狀態
                </th>
                <th
                  style={{
                    padding: "12px 10px",
                    fontSize: "13px",
                    fontWeight: 600,
                    color: "#64748b",
                  }}
                >
                  {t("contact")}
                </th>
              </tr>
            </thead>
            <tbody>
              {paginatedEmployees.length === 0 ? (
                <tr>
                  <td
                    colSpan={5}
                    style={{
                      textAlign: "center",
                      padding: "40px 0",
                      color: "#64748b",
                      fontSize: "14px",
                    }}
                  >
                    無符合當前篩選條件的員工通報紀錄。
                  </td>
                </tr>
              ) : (
                paginatedEmployees.map((r) => {
                  let lineButtonLabel = "未綁定";
                  if (lineBusy === r.empId) {
                    lineButtonLabel = "送出中";
                  } else if (r.lineLinked) {
                    lineButtonLabel = t("line");
                  }
                  return (
                    <tr
                      key={r.empId}
                      style={{ borderBottom: "1px solid #e2e8f0", backgroundColor: "#ffffff" }}
                    >
                      <td style={{ padding: "12px 10px" }}>
                        <div style={{ fontWeight: 600, color: "#0f172a" }}>{r.name}</div>
                        <div style={{ fontSize: 11, color: "#94a3b8", marginTop: "2px" }}>
                          {r.email}
                        </div>
                      </td>
                      <td style={{ padding: "12px 10px" }}>
                        <span style={getStatusBadgeStyle(r.status)}>
                          {getStatusLabel(t, r.status)}
                        </span>
                      </td>
                      <td
                        style={{
                          padding: "12px 10px",
                          fontSize: 12,
                          color: "#475569",
                          lineHeight: "1.4",
                        }}
                      >
                        {r.location && <div>位置: {r.location}</div>}
                        {r.message && (
                          <div style={{ marginTop: r.location ? "2px" : "0" }}>
                            說明: {r.message}
                          </div>
                        )}
                      </td>
                      <td style={{ padding: "12px 10px", minWidth: 150 }}>
                        <select
                          value={r.escalation?.outcome ?? ""}
                          disabled={escalationBusy === r.empId}
                          onChange={(e) => {
                            if (!e.target.value) return;
                            updateEscalation(
                              r.empId,
                              e.target.value as
                                | "CONTACTED"
                                | "ACKNOWLEDGED"
                                | "DISPATCHED"
                                | "RESOLVED",
                              "PHONE",
                            );
                          }}
                          style={{ ...selectStyle, width: "100%" }}
                          aria-label={`${r.name} 處置狀態`}
                        >
                          <option value="">未記錄</option>
                          <option value="CONTACTED">已聯絡</option>
                          <option value="ACKNOWLEDGED">已確認安全</option>
                          <option value="DISPATCHED">已派人處理</option>
                          <option value="RESOLVED">已結案</option>
                        </select>
                        {r.escalation && (
                          <div style={{ marginTop: 4, color: "#64748b", fontSize: 11 }}>
                            {ESCALATION_CHANNELS[r.escalation.channel] ?? r.escalation.channel} ·{" "}
                            {r.escalation.actorName}
                          </div>
                        )}
                      </td>
                      <td style={{ padding: "12px 10px" }}>
                        <div className="contact-btns">
                          {r.phone && <a href={`tel:${r.phone}`}>{t("call")}</a>}
                          <button
                            type="button"
                            className="line"
                            disabled={!r.lineLinked || lineBusy !== null}
                            onClick={() => sendLinePush(r)}
                            title={
                              r.lineLinked
                                ? "透過 LINE 官方帳號直接推播"
                                : `尚未綁定 LINE，請員工傳「綁定 ${r.email}」`
                            }
                          >
                            {lineButtonLabel}
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* 表格底部分頁控制列 */}
        {filteredAndSortedEmployees.length > 0 && (
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              paddingTop: "14px",
              borderTop: "1px solid #e2e8f0",
              marginTop: "16px",
              fontSize: "13px",
              color: "#475569",
            }}
          >
            <div style={{ textAlign: "left" }}>
              顯示第 <strong>{(currentPage - 1) * pageSize + 1}</strong> 到{" "}
              <strong>{Math.min(currentPage * pageSize, filteredAndSortedEmployees.length)}</strong>{" "}
              筆 / 總共 <strong>{filteredAndSortedEmployees.length}</strong> 筆資料
            </div>

            <div style={{ display: "flex", gap: "4px" }}>
              <button
                type="button"
                disabled={currentPage === 1}
                onClick={() => setCurrentPage(1)}
                style={pageButtonStyle(currentPage === 1)}
              >
                «
              </button>
              <button
                type="button"
                disabled={currentPage === 1}
                onClick={() => setCurrentPage((p) => Math.max(p - 1, 1))}
                style={pageButtonStyle(currentPage === 1)}
              >
                ‹
              </button>
              <span
                style={{
                  padding: "0 12px",
                  height: "28px",
                  display: "inline-flex",
                  alignItems: "center",
                  fontWeight: 600,
                  color: "#1e293b",
                }}
              >
                第 {currentPage} / {totalPages || 1} 頁
              </span>
              <button
                type="button"
                disabled={currentPage === totalPages || totalPages === 0}
                onClick={() => setCurrentPage((p) => Math.min(p + 1, totalPages))}
                style={pageButtonStyle(currentPage === totalPages || totalPages === 0)}
              >
                ›
              </button>
              <button
                type="button"
                disabled={currentPage === totalPages || totalPages === 0}
                onClick={() => setCurrentPage(totalPages)}
                style={pageButtonStyle(currentPage === totalPages || totalPages === 0)}
              >
                »
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
