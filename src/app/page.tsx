"use client";

import { useCallback, useEffect, useState } from "react";
import { Menu } from "lucide-react";
import { api } from "./components/ui";
import Sidebar, { NAV, type Tab } from "./components/Sidebar";
import OverviewTab from "./components/OverviewTab";
import KnowledgeTab from "./components/KnowledgeTab";
import ReviewTab from "./components/ReviewTab";
import PlaygroundTab from "./components/PlaygroundTab";
import SettingsTab from "./components/SettingsTab";
import { uploads } from "./components/uploadStore";
import StatusBar from "./components/StatusBar";
import GuideTab from "./components/GuideTab";
import AnswersTab from "./components/AnswersTab";
import Tour, { TOUR_DONE_KEY } from "./components/Tour";

const TABS: Tab[] = ["overview", "knowledge", "flagged", "answers", "playground", "settings", "guide"];

export default function DashboardPage() {
  const [tab, setTab] = useState<Tab>("overview");
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [days, setDays] = useState(30);
  const [stats, setStats] = useState<any>(null);
  const [modules, setModules] = useState<any[]>([]);
  const [documents, setDocuments] = useState<any[]>([]);
  const [flagged, setFlagged] = useState<any[]>([]);
  const [settings, setSettings] = useState<any>(null);
  const [loading, setLoading] = useState(false);

  const [touring, setTouring] = useState(false);

  useEffect(() => {
    const t = new URLSearchParams(window.location.search).get("tab") as Tab | null;
    if (t && TABS.includes(t)) setTab(t);
    // First visit on this browser: start the tour.
    try {
      if (!localStorage.getItem(TOUR_DONE_KEY)) setTouring(true);
    } catch {}
  }, []);

  const select = (t: Tab) => {
    setTab(t);
    setDrawerOpen(false);
    window.history.replaceState(null, "", t === "overview" ? "/" : `/?tab=${t}`);
    window.scrollTo({ top: 0 });
  };

  const reload = useCallback(async () => {
    setLoading(true);
    try {
      const [s, m, d, f, st] = await Promise.all([
        api(`/api/dashboard/stats?days=${days}`),
        api("/api/dashboard/modules"),
        api("/api/dashboard/documents"),
        api("/api/dashboard/flagged"),
        api("/api/dashboard/settings"),
      ]);
      // Only accept the shapes we expect, so one bad reply can't crash the whole dashboard.
      if (s && typeof s === "object") setStats(s);
      if (Array.isArray(m)) setModules(m);
      if (Array.isArray(d)) setDocuments(d);
      if (Array.isArray(f)) setFlagged(f);
      if (st && typeof st === "object") setSettings(st);
    } catch (e) {
      console.error(e);
    } finally {
      setLoading(false);
    }
  }, [days]);

  useEffect(() => {
    reload();
  }, [reload]);

  // Refresh the documents list whenever an upload finishes, whichever tab is open.
  useEffect(() => uploads.onUploaded(reload), [reload]);

  // While files are processing, refresh just the documents list so the status bar and the
  // Knowledge list update on whichever tab is open.
  const processing = documents.some((d) => d.status === "processing");
  useEffect(() => {
    if (!processing) return;
    const t = setInterval(async () => {
      try {
        const d = await api("/api/dashboard/documents");
        if (Array.isArray(d)) setDocuments(d);
      } catch {}
    }, 4000);
    return () => clearInterval(t);
  }, [processing]);

  // Status bar click: open the Knowledge tab on that module (null = All content).
  const [knowledgeKey, setKnowledgeKey] = useState(0);
  const openUploads = (moduleId: string | null) => {
    const params = new URLSearchParams({ tab: "knowledge" });
    if (moduleId !== null) params.set("module", moduleId || "none");
    setTab("knowledge");
    setDrawerOpen(false);
    window.history.replaceState(null, "", `/?${params}`);
    setKnowledgeKey((k) => k + 1); // remount so it reads the module from the URL
  };

  const closeDrawer = useCallback(() => setDrawerOpen(false), []);
  const closeTour = useCallback(() => setTouring(false), []);

  const logout = async () => {
    await fetch("/api/auth", { method: "DELETE" });
    window.location.href = "/login";
  };

  const currentLabel = NAV.flatMap((g) => g.items).find((i) => i.id === tab)?.label;

  return (
    <div className="min-h-screen">
      <Sidebar
        tab={tab}
        onSelect={select}
        pending={stats?.pendingReviews || 0}
        open={drawerOpen}
        onClose={closeDrawer}
        onRefresh={reload}
        refreshing={loading}
        onLogout={logout}
      />

      {/* Mobile top bar */}
      <header className="lg:hidden sticky top-0 z-40 h-14 px-3 flex items-center gap-2 bg-bg/90 backdrop-blur border-b border-line">
        <button
          onClick={() => setDrawerOpen(true)}
          className="btn-icon"
          aria-label="Open menu"
          aria-expanded={drawerOpen}
          aria-controls="mobile-nav"
        >
          <Menu className="w-5 h-5" />
        </button>
        <span className="text-sm font-medium">{currentLabel}</span>
        {!!stats?.pendingReviews && tab !== "flagged" && (
          <button onClick={() => select("flagged")} className="ml-auto h-6 px-2 rounded bg-warn/15 text-warn text-2xs font-medium">
            {stats.pendingReviews} to review
          </button>
        )}
      </header>

      <main className="lg:pl-60">
        <StatusBar documents={documents} onOpen={openUploads} />
        <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-10 py-6 lg:py-10">
          {tab === "overview" && <OverviewTab stats={stats} days={days} setDays={setDays} />}
          {tab === "knowledge" && <KnowledgeTab key={knowledgeKey} modules={modules} documents={documents} reload={reload} />}
          {tab === "flagged" && <ReviewTab flagged={flagged} modules={modules} reload={reload} />}
          {tab === "playground" && <PlaygroundTab />}
          {tab === "answers" && <AnswersTab modules={modules} />}
          {tab === "guide" && <GuideTab onStartTour={() => setTouring(true)} onSelect={select} />}
          {tab === "settings" && settings &&<SettingsTab key={settings.mentor_prompt.length} settings={settings} reload={reload} />}
        </div>
      </main>

      <Tour open={touring} onClose={closeTour} onTab={select} />
    </div>
  );
}
