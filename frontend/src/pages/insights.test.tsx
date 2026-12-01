import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Navigate, Route, Routes, useSearchParams } from "react-router-dom";
import { ToastProvider } from "../components/common";
import { RigDataProvider } from "../hooks/useRigData";
import { InsightsPage } from "./InsightsPage";
import type { AppConfig, User } from "../types/api";

const admin: User = { username: "anonymous", role: "admin", can_write: true, is_admin: true, auth_enabled: false };
const config = { version: "1", public_rtsp_host: "rig02", public_rtsp_port: 8554 } as unknown as AppConfig;

function at(path: string) {
  globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
    const p = String(url).split("?")[0];
    const body = p === "/api/health/test/last" ? { full: null, quick: null, auto_interval_s: 600 }
      : p === "/api/events" ? [{ id: 1, ts: "2026-11-20T10:00:00Z", level: "INFO", kind: "stream.start", stream_name: "cam-1", username: "x", message: "started" }]
        : p === "/api/analytics" || p === "/api/streams" || p === "/api/videos" ? []
        : [];
    return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;
  return render(
    <ToastProvider><MemoryRouter initialEntries={[path]}><RigDataProvider user={admin} config={config}>
      <Routes>
        <Route path="/" element={<InsightsPage />} />
        <Route path="/system" element={<SystemRedirect />} />
        <Route path="/health" element={<Navigate to="/?tab=health" replace />} />
        <Route path="/events" element={<Navigate to="/?tab=events" replace />} />
      </Routes>
    </RigDataProvider></MemoryRouter></ToastProvider>,
  );
}

// same as App.tsx
function SystemRedirect() {
  const [params] = useSearchParams();
  const tab = params.get("tab");
  return <Navigate to={`/?tab=${tab === "events" || tab === "settings" ? tab : "health"}`} replace />;
}

describe("Insights page (Overview + System health + Events + Settings)", () => {
  it("opens on the Overview", async () => {
    at("/");
    expect(screen.getByRole("heading", { name: "Insights" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Overview" })).toHaveAttribute("aria-selected", "true");
    expect(await screen.findByLabelText("Find analytics, video or stream")).toBeInTheDocument();
  });

  it("old /events links land on the Events tab, and tabs switch", async () => {
    const u = userEvent.setup();
    at("/events");
    expect(await screen.findByText("started")).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Events" })).toHaveAttribute("aria-selected", "true");
    await u.click(screen.getByRole("tab", { name: "System health" }));
    expect(await screen.findByText(/No full test yet/)).toBeInTheDocument();
    await u.click(screen.getByRole("tab", { name: "Settings" }));
    expect(screen.getByRole("tab", { name: "Settings" })).toHaveAttribute("aria-selected", "true");
  });

  it("old /health links land on the System health tab", async () => {
    at("/health");
    expect(await screen.findByText(/No full test yet/)).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Insights" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "System health" })).toHaveAttribute("aria-selected", "true");
  });

  it("old /system?tab=settings links land on the Settings tab", () => {
    at("/system?tab=settings");
    expect(screen.getByRole("tab", { name: "Settings" })).toHaveAttribute("aria-selected", "true");
  });
});
