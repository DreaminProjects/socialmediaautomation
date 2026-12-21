import React, { useState, useEffect } from "react";
import Sidebar from "./components/Sidebar";
import NotificationsDrawer from "./components/NotificationsDrawer";

import Home from "./components/Home";
import StrategyConsole from "./components/StrategyConsole";
import Planner from "./components/Planner";
import Studio from "./components/Studio";
import Advisor from "./components/Advisor";
import Settings from "./components/Settings";
import Onboarding from "./components/Onboarding";
import Search from "./components/Search";
import Analytics from "./components/Analytics";
import Schedule from "./components/Schedule";
import ContentCalendar from "./components/ContentCalendar";

const BACKEND_URL = "http://localhost:5001";

export default function App() {
  const [activeView, setActiveView] = useState("dashboard");
  const [isOnboarded, setIsOnboarded] = useState(
    () => localStorage.getItem("growthos_onboarded") === "true",
  );
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(false);
  const [isNotificationsOpen, setIsNotificationsOpen] = useState(false);

  // Connection states
  const [instagramConnected, setInstagramConnected] = useState(false);
  const [ollamaConnected, setOllamaConnected] = useState(false);
  const [username, setUsername] = useState("");
  const [authError, setAuthError] = useState("");
  const [isSyncing, setIsSyncing] = useState(false);
  const [isConnecting, setIsConnecting] = useState(false);

  // Settings
  const [settings, setSettings] = useState(() => {
    const saved = localStorage.getItem("antigravity_settings");
    return saved
      ? JSON.parse(saved)
      : {
          composioApiKey: "",
          ollamaUrl: "http://localhost:11434",
          ollamaModel: "llama3.1",
        };
  });

  // Data states
  const [mediaPosts, setMediaPosts] = useState([]);
  const [igInsights, setIgInsights] = useState(null); // real Instagram insights when connected
  const [metrics, setMetrics] = useState({
    platforms: {},
    topPerforming: [],
    growthScore: 80,
    growthOpportunities: [],
  });

  const [topic, setTopic] = useState("");
  const [generatedScript, setGeneratedScript] = useState("");
  const [isGeneratingScript, setIsGeneratingScript] = useState(false);
  const [scriptHistory, setScriptHistory] = useState(() => {
    const saved = localStorage.getItem("growthos_script_history");
    if (saved) {
      try {
        return JSON.parse(saved);
      } catch (e) {
        console.error("Failed to parse script history:", e);
      }
    }
    return [];
  });

  const [sharedCaption, setSharedCaption] = useState("");
  const [sharedMediaUrl, setSharedMediaUrl] = useState("");

  // Sync script history to localStorage when changed
  useEffect(() => {
    localStorage.setItem(
      "growthos_script_history",
      JSON.stringify(scriptHistory),
    );
  }, [scriptHistory]);

  // Save settings helper
  const handleSaveSettings = (newSettings) => {
    setSettings(newSettings);
    localStorage.setItem("antigravity_settings", JSON.stringify(newSettings));
  };

  // Sync / Load data
  const syncData = async () => {
    setIsSyncing(true);
    try {
      // 1. Check Instagram status
      const statusRes = await fetch(`${BACKEND_URL}/api/instagram/status`, {
        headers: {
          "x-composio-key": settings.composioApiKey,
        },
      });
      const statusData = await statusRes.json();

      if (statusData.connected) {
        setInstagramConnected(true);
        setUsername(statusData.userInfo?.username || "instagram_user");

        // 2. Fetch media posts (basic list)
        const mediaRes = await fetch(`${BACKEND_URL}/api/instagram/media`, {
          headers: {
            "x-composio-key": settings.composioApiKey,
          },
        });
        const mediaData = await mediaRes.json();
        if (mediaData.success) {
          let posts = mediaData.media;
          if (posts && !Array.isArray(posts)) {
            posts = posts.data || posts.items || [];
          }
          setMediaPosts(Array.isArray(posts) ? posts : []);
        }

        // 3. Fetch rich insights (weekly bar chart, top posts, engagement totals)
        try {
          const insightsRes = await fetch(
            `${BACKEND_URL}/api/instagram/insights`,
            {
              headers: {
                "x-composio-key": settings.composioApiKey,
              },
            },
          );
          const insightsData = await insightsRes.json();
          if (insightsData.success) {
            setIgInsights(insightsData);
          }
        } catch (insightErr) {
          console.warn("Could not fetch Instagram insights:", insightErr);
          setIgInsights(null);
        }
      } else {
        setInstagramConnected(false);
        setUsername("");
        setMediaPosts([]);
        setIgInsights(null);
      }

      // 4. Check Ollama status
      const ollamaRes = await fetch(`${BACKEND_URL}/api/ollama/status`, {
        headers: {
          "x-ollama-url": settings.ollamaUrl,
        },
      });
      const ollamaData = await ollamaRes.json();
      setOllamaConnected(!!ollamaData.connected);

      // 5. Fetch dashboard metrics (merges real Instagram followers if connected)
      const metricsRes = await fetch(`${BACKEND_URL}/api/dashboard/metrics`, {
        headers: {
          "x-composio-key": settings.composioApiKey,
        },
      });
      const metricsData = await metricsRes.json();
      if (metricsData.success) {
        setMetrics(metricsData);
      }
    } catch (err) {
      console.error("Error syncing API data:", err);
      setOllamaConnected(false);
    } finally {
      setIsSyncing(false);
    }
  };

  // Run scriptwriter on Ollama
  const triggerGenerateScript = async (params) => {
    setIsGeneratingScript(true);
    try {
      const res = await fetch(`${BACKEND_URL}/api/agent/content`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-ollama-url": settings.ollamaUrl,
          "x-ollama-model": settings.ollamaModel,
        },
        body: JSON.stringify(params),
      });

      const data = await res.json();
      if (data.success) {
        const scriptText = data.script || data.analysis || "";
        setGeneratedScript(scriptText);

        // Prepend generated script to history state
        const newHistoryItem = {
          id: `gen-${Date.now()}`,
          topic: params.topic,
          contentType: params.format.includes("Carousel")
            ? "carousel"
            : "video",
          tone: params.tone,
          duration: params.duration || "30-45 seconds",
          additionalNotes: params.additionalNotes || "",
          date: new Date().toISOString(),
          script: scriptText,
        };
        setScriptHistory((prev) => [newHistoryItem, ...prev]);
      } else {
        throw new Error(data.error || "Unknown error writing script");
      }
    } catch (err) {
      console.error("Script generation failed:", err);
      alert(`AI Scriptwriter failed:\n${err.message}`);
    } finally {
      setIsGeneratingScript(false);
    }
  };

  // Initiate Instagram connect OAuth flow
  const connectInstagram = async () => {
    if (!settings.composioApiKey) {
      alert("Please enter your Composio API Key in Settings first.");
      setActiveView("settings");
      return;
    }

    setIsConnecting(true);
    setAuthError("");
    try {
      const res = await fetch(`${BACKEND_URL}/api/instagram/connect`, {
        method: "POST",
        headers: {
          "x-composio-key": settings.composioApiKey,
        },
      });
      const data = await res.json();
      if (data.success && data.redirectUrl) {
        window.open(data.redirectUrl, "_blank");
        alert(
          'We have opened the Composio Instagram auth screen. Please complete the login, grant page permissions, and click "Sync" once done.',
        );
      } else {
        throw new Error(data.error || "Failed to generate redirect link.");
      }
    } catch (err) {
      console.error("OAuth connection fail:", err);
      setAuthError(err.message);
    } finally {
      setIsConnecting(false);
    }
  };

  // Disconnect Instagram account
  const disconnectInstagram = async () => {
    const confirm = window.confirm(
      "Are you sure you want to remove this Instagram integration? This will delete the active OAuth link in Composio.",
    );
    if (!confirm) return;

    try {
      const res = await fetch(`${BACKEND_URL}/api/instagram/disconnect`, {
        method: "POST",
        headers: {
          "x-composio-key": settings.composioApiKey,
        },
      });
      const data = await res.json();
      if (data.success) {
        setInstagramConnected(false);
        setUsername("");
        setMediaPosts([]);
        alert("Instagram account disconnected successfully.");
      } else {
        throw new Error(data.error);
      }
    } catch (err) {
      alert(`Disconnect failed: ${err.message}`);
    }
  };

  // Sync data automatically when switching views or settings change, and on tab focus
  useEffect(() => {
    syncData();

    const handleFocus = () => {
      syncData();
    };
    window.addEventListener("focus", handleFocus);
    return () => window.removeEventListener("focus", handleFocus);
  }, [settings.composioApiKey, settings.ollamaUrl]);

  return (
    <div className="flex h-screen bg-neutral-950 text-neutral-200 overflow-hidden font-sans w-full select-none">
      {/* Setup Wizard Onboarding Flow overlay */}
      {!isOnboarded && (
        <Onboarding
          onComplete={() => {
            setIsOnboarded(true);
            syncData();
          }}
          settings={settings}
          connectInstagram={connectInstagram}
          isConnecting={isConnecting}
          instagramConnected={instagramConnected}
          username={username}
        />
      )}

      {/* Sidebar navigation */}
      <Sidebar
        activeView={activeView}
        setActiveView={setActiveView}
        isCollapsed={isSidebarCollapsed}
        setIsCollapsed={setIsSidebarCollapsed}
        onOpenNotifications={() => setIsNotificationsOpen(true)}
        isNotificationsOpen={isNotificationsOpen}
      />

      {/* Notifications Drawer */}
      <NotificationsDrawer
        isOpen={isNotificationsOpen}
        onClose={() => setIsNotificationsOpen(false)}
      />

      {/* Main dashboard content */}
      <div className="flex-1 flex flex-col h-full overflow-hidden">
        {/* View Switcher Container */}
        <div className="flex-1 overflow-hidden flex flex-col">
          {activeView === "dashboard" && (
            <Home
              metrics={metrics}
              settings={settings}
              setActiveView={setActiveView}
              setTopicForScript={setTopic}
              instagramConnected={instagramConnected}
              username={username}
              connectInstagram={connectInstagram}
              disconnectInstagram={disconnectInstagram}
              isConnecting={isConnecting}
              ollamaConnected={ollamaConnected}
              isSyncing={isSyncing}
              syncData={syncData}
              mediaPosts={mediaPosts}
              igInsights={igInsights}
              onOpenNotifications={() => setIsNotificationsOpen(true)}
              isNotificationsOpen={isNotificationsOpen}
            />
          )}

          {activeView === "strategy" && <StrategyConsole settings={settings} />}

          {activeView === "planner" && (
            <Planner
              settings={settings}
              setActiveView={setActiveView}
              setSharedMediaUrl={setSharedMediaUrl}
              setSharedCaption={setSharedCaption}
            />
          )}

          {activeView === "studio" && (
            <Studio
              topic={topic}
              setTopic={setTopic}
              generatedScript={generatedScript}
              setGeneratedScript={setGeneratedScript}
              isGeneratingScript={isGeneratingScript}
              triggerGenerateScript={triggerGenerateScript}
              settings={settings}
              setSharedCaption={setSharedCaption}
              setSharedMediaUrl={setSharedMediaUrl}
              setActiveView={setActiveView}
              scriptHistory={scriptHistory}
              setScriptHistory={setScriptHistory}
            />
          )}

          {activeView === "advisor" && (
            <Advisor
              settings={settings}
              metrics={metrics}
              setActiveView={setActiveView}
              setTopicForScript={setTopic}
            />
          )}

          {activeView === "settings" && (
            <Settings
              settings={settings}
              setSettings={handleSaveSettings}
              instagramConnected={instagramConnected}
              username={username}
              authError={authError}
              connectInstagram={connectInstagram}
              disconnectInstagram={disconnectInstagram}
              isConnecting={isConnecting}
            />
          )}

          {activeView === "search" && <Search setActiveView={setActiveView} />}
          {activeView === "analytics" && (
            <Analytics setActiveView={setActiveView} />
          )}
          {activeView === "approvals" && <ContentCalendar />}
          {activeView === "schedule" && (
            <Schedule setActiveView={setActiveView} />
          )}
        </div>
      </div>
    </div>
  );
}
