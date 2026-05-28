import type { CSSProperties } from "react";
import { useTranslation } from "react-i18next";
import { formatEventStartedAt } from "./formatEventTime";

export function EventStartedAt({ startedAt, style }: { startedAt: string; style?: CSSProperties }) {
  const { t, i18n } = useTranslation();
  const time = formatEventStartedAt(startedAt, i18n.language);
  if (!time) return null;
  return (
    <div style={{ fontSize: 13, color: "#64748b", marginTop: 4, ...style }}>
      {t("eventStartedAt", { time })}
    </div>
  );
}
