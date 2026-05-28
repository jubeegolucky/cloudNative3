import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { api, type EventRow } from "../api";
import { EventStartedAt } from "../EventStartedAt";

type Status = "SAFE" | "NEED_HELP" | "INJURED";
type MyReportRow = {
  eventId: string;
  status: Status;
  message?: string | null;
  location?: string | null;
  reportedAt?: string;
};
type Draft = { message: string; location: string };

export default function Report() {
  const { t } = useTranslation();
  const [events, setEvents] = useState<EventRow[]>([]);
  const [reportsByEvent, setReportsByEvent] = useState<Record<string, MyReportRow>>({});
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [editingByEvent, setEditingByEvent] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState<{ eventId: string; status: Status } | null>(null);
  const [errorByEvent, setErrorByEvent] = useState<Record<string, string>>({});
  const linkedEventId = new URLSearchParams(window.location.search).get("eventId");

  const rankEvents = (evs: EventRow[], mapped: Record<string, MyReportRow>) =>
    [...evs].sort((a, b) => {
      if (linkedEventId && a.id !== b.id) {
        if (a.id === linkedEventId) return -1;
        if (b.id === linkedEventId) return 1;
      }
      const aReported = Boolean(mapped[a.id]);
      const bReported = Boolean(mapped[b.id]);
      if (aReported === bReported) {
        return new Date(b.startedAt).getTime() - new Date(a.startedAt).getTime();
      }
      return aReported ? 1 : -1;
    });

  const reloadData = async () => {
    const [evs, mine] = await Promise.all([api.openEvents(), api.myReports()]);
    const mapped: Record<string, MyReportRow> = {};
    for (const r of mine as MyReportRow[]) {
      mapped[r.eventId] = r;
    }
    setReportsByEvent(mapped);
    const ranked = rankEvents(evs, mapped);
    setEvents(ranked);
    const nextDrafts: Record<string, Draft> = {};
    const nextEditing: Record<string, boolean> = {};
    for (const ev of ranked) {
      const r = mapped[ev.id];
      nextDrafts[ev.id] = {
        message: r?.message ?? "",
        location: r?.location ?? "",
      };
      // New/unreported items are directly editable; reported items require explicit edit.
      nextEditing[ev.id] = !r;
    }
    setDrafts(nextDrafts);
    setEditingByEvent(nextEditing);
  };

  useEffect(() => {
    reloadData();
  }, []);

  const applyLocalReport = (eventId: string, status: Status, draft: Draft) => {
    const now = new Date().toISOString();
    const nextReports = {
      ...reportsByEvent,
      [eventId]: {
        eventId,
        status,
        message: draft.message || null,
        location: draft.location || null,
        reportedAt: now,
      },
    };
    setReportsByEvent(nextReports);
    setEvents((prev) => rankEvents(prev, nextReports));
    setEditingByEvent((prev) => ({ ...prev, [eventId]: false }));
  };

  const submit = async (eventId: string, status: Status) => {
    const draft = drafts[eventId] ?? { message: "", location: "" };
    const previousReports = reportsByEvent;
    const previousEvents = events;
    const previousEditing = editingByEvent;
    setBusy({ eventId, status });
    setErrorByEvent((prev) => ({ ...prev, [eventId]: "" }));
    // Report API is async (202 + queue). Update UI immediately, then reconcile with DB.
    applyLocalReport(eventId, status, draft);
    try {
      await api.submitReport(
        eventId,
        status,
        draft.message || undefined,
        draft.location || undefined,
      );
    } catch (e) {
      console.error(e);
      setReportsByEvent(previousReports);
      setEvents(previousEvents);
      setEditingByEvent(previousEditing);
      setErrorByEvent((prev) => ({
        ...prev,
        [eventId]: `通報送出失敗：${e instanceof Error ? e.message : String(e)}`,
      }));
    } finally {
      setBusy(null);
    }
  };

  if (events.length === 0) {
    return (
      <div className="card">
        <h2>{t("openEvents")}</h2>
        <p>{t("noOpenEvents")}</p>
      </div>
    );
  }

  return (
    <div>
      {events.map((ev) => {
        const report = reportsByEvent[ev.id];
        const isReported = Boolean(report);
        const editing = editingByEvent[ev.id] ?? false;
        const locked = isReported && !editing;
        const draft = drafts[ev.id] ?? { message: "", location: "" };
        const isBusy = busy?.eventId === ev.id;

        return (
          <div className="card" key={ev.id}>
            <h2>
              {ev.title} <small style={{ color: "#64748b", fontSize: 14 }}>({ev.severity})</small>
            </h2>
            <EventStartedAt startedAt={ev.startedAt} style={{ marginTop: 0, marginBottom: 12 }} />
            {ev.description && (
              <div
                style={{
                  marginBottom: 12,
                  padding: "10px 12px",
                  borderRadius: 8,
                  background: "#f8fafc",
                  border: "1px solid #e2e8f0",
                  color: "#334155",
                  fontSize: 14,
                  lineHeight: 1.55,
                  whiteSpace: "pre-wrap",
                }}
              >
                {ev.description}
              </div>
            )}
            {errorByEvent[ev.id] && (
              <div className="err" role="alert" style={{ marginBottom: 12 }}>
                {errorByEvent[ev.id]}
              </div>
            )}
            {isReported && (
              <div
                style={{
                  marginBottom: 12,
                  padding: "10px 12px",
                  borderRadius: 10,
                  background: "#ecfeff",
                  border: "1px solid #a5f3fc",
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  gap: 12,
                }}
              >
                <div style={{ fontSize: 13, color: "#0f172a" }}>
                  <strong>{t("reported")}</strong>{" "}
                  {report?.reportedAt ? new Date(report.reportedAt).toLocaleString() : ""}
                </div>
                {!editing && (
                  <button
                    type="button"
                    onClick={() => setEditingByEvent((prev) => ({ ...prev, [ev.id]: true }))}
                    style={{ borderRadius: 9999, padding: "6px 10px", border: "1px solid #94a3b8" }}
                    title={t("editReport")}
                  >
                    ✎ {t("editReport")}
                  </button>
                )}
              </div>
            )}
            {(!isReported || editing) && (
              <>
                <p>{t("reportPrompt")}</p>
                <div className="report-buttons">
                  <button
                    className="report-btn safe"
                    disabled={isBusy || locked}
                    onClick={() => submit(ev.id, "SAFE")}
                  >
                    ✓ {t("safe")}
                  </button>
                  <button
                    className="report-btn help"
                    disabled={isBusy || locked}
                    onClick={() => submit(ev.id, "NEED_HELP")}
                  >
                    ⚠ {t("needHelp")}
                  </button>
                  <button
                    className="report-btn injured"
                    disabled={isBusy || locked}
                    onClick={() => submit(ev.id, "INJURED")}
                  >
                    ✚ {t("injured")}
                  </button>
                </div>

                <div className="report-extras">
                  <input
                    placeholder={t("locationPlaceholder")}
                    value={draft.location}
                    onChange={(e) =>
                      setDrafts((prev) => ({
                        ...prev,
                        [ev.id]: {
                          ...(prev[ev.id] ?? { message: "", location: "" }),
                          location: e.target.value,
                        },
                      }))
                    }
                    disabled={locked}
                  />
                  <textarea
                    placeholder={t("messagePlaceholder")}
                    rows={2}
                    value={draft.message}
                    onChange={(e) =>
                      setDrafts((prev) => ({
                        ...prev,
                        [ev.id]: {
                          ...(prev[ev.id] ?? { message: "", location: "" }),
                          message: e.target.value,
                        },
                      }))
                    }
                    disabled={locked}
                  />
                </div>
              </>
            )}
          </div>
        );
      })}
    </div>
  );
}
