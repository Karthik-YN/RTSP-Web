import { useEffect } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { OverviewPage } from "./OverviewPage";
import { EventsPage } from "./EventsPage";
import { HealthPage, SettingsPanel } from "./HealthPage";
import { ClockIcon } from "../components/icons";

export const INSIGHT_TABS = [
  { key: "overview", label: "Overview" },
  { key: "health", label: "System health" },
  { key: "events", label: "Events" },
  { key: "settings", label: "Settings" },
] as const;
export type InsightTab = (typeof INSIGHT_TABS)[number]["key"];

/**
 * Insights: what is going on, read-only. The analytics overview and everything about the server
 * (health test, event log, settings). Streams are started/stopped on the Streams page only;
 * videos are managed in the Library.
 */
export function InsightsPage() {
  const [params, setParams] = useSearchParams();
  const tab = (INSIGHT_TABS.some((t) => t.key === params.get("tab")) ? params.get("tab") : "overview") as InsightTab;
  useEffect(() => {
    document.title = `${INSIGHT_TABS.find((t) => t.key === tab)!.label} · Insights · RTSP Studio`;
  }, [tab]);
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Insights</h1>
          <p className="text-sm text-muted">Every analytics at a glance, and the server's health, events and settings.</p>
        </div>
        <Link to="/clock" className="btn-secondary"><ClockIcon /> Rig clock</Link>
      </div>
      <div className="flex gap-1 overflow-x-auto border-b border-line" role="tablist" aria-label="Insights">
        {INSIGHT_TABS.map((t) => (
          <button key={t.key} role="tab" aria-selected={tab === t.key}
            onClick={() => setParams(t.key === "overview" ? {} : { tab: t.key }, { replace: true })}
            className={`-mb-px whitespace-nowrap border-b-2 px-3 py-2 text-sm font-medium ${tab === t.key
              ? "border-brand text-brand" : "border-transparent text-muted hover:text-fg"}`}>
            {t.label}
          </button>
        ))}
      </div>
      {tab === "overview" && <OverviewPage embedded />}
      {tab === "health" && <HealthPage embedded />}
      {tab === "events" && <EventsPage embedded />}
      {tab === "settings" && <SettingsPanel />}
    </div>
  );
}
