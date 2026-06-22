import { useEffect, useState, useCallback } from "react";
import { useParams } from "react-router-dom";
import { LayoutDashboard, Calendar, Settings, Loader2, LayoutList, LayoutGrid } from "lucide-react";
import { useAuth } from "../contexts/AuthContext";
import * as api from "../lib/api";
import type { SketchItem, PublicProfile } from "../lib/api";
import SketchHistoryItem from "../components/SketchHistoryItem";
import SketchGridCard from "../components/SketchGridCard";
import Pagination from "../components/Pagination";

type DashboardView = "list" | "grid";

function getStoredView(): DashboardView {
  const v = localStorage.getItem("p5agent_dashboard_view");
  return v === "grid" ? "grid" : "list";
}

export default function DashboardPage() {
  const { username } = useParams<{ username: string }>();
  const { user, refreshUser } = useAuth();

  const isOwner = user?.username === username;

  const [profile, setProfile] = useState<PublicProfile | null>(null);
  const [sketches, setSketches] = useState<SketchItem[]>([]);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [view, setView] = useState<DashboardView>(getStoredView);

  // Settings form (owner only)
  const [editingSettings, setEditingSettings] = useState(false);
  const [displayName, setDisplayName] = useState("");
  const [editEmail, setEditEmail] = useState("");
  const [settingsMsg, setSettingsMsg] = useState("");

  const loadData = useCallback(async (p: number) => {
    if (!username) return;
    setLoading(true);
    setError("");
    try {
      const [profileData, sketchData] = await Promise.all([
        api.getPublicProfile(username),
        isOwner ? api.getOwnSketches(p, 10) : api.getUserSketches(username, p, 10),
      ]);
      setProfile(profileData);
      setSketches(sketchData.items);
      setTotalPages(sketchData.total_pages);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : "Failed to load");
    } finally {
      setLoading(false);
    }
  }, [username, isOwner]);

  useEffect(() => {
    loadData(page);
  }, [page, loadData]);

  useEffect(() => {
    if (user && isOwner) {
      setDisplayName(user.display_name || "");
      setEditEmail(user.email || "");
    }
  }, [user, isOwner]);

  const handleDelete = async (sketchId: string) => {
    try {
      await api.deleteSketch(sketchId);
      setSketches((prev) => prev.filter((s) => s.sketch_id !== sketchId));
    } catch (err: unknown) {
      alert(err instanceof Error ? err.message : "Delete failed");
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSettingsMsg("");
    try {
      await api.updateProfile({ display_name: displayName, email: editEmail });
      await refreshUser();
      setSettingsMsg("Saved!");
      setEditingSettings(false);
    } catch (err: unknown) {
      setSettingsMsg(err instanceof Error ? err.message : "Update failed");
    }
  };

  if (loading && !profile) {
    return (
      <div className="flex items-center justify-center py-20">
        <Loader2 size={24} className="animate-spin text-accent" />
      </div>
    );
  }

  if (error && !profile) {
    return (
      <div className="mx-auto max-w-2xl px-4 py-16 text-center">
        <p className="text-red-400">{error}</p>
      </div>
    );
  }

  return (
    <div data-component="DashboardPage" className="mx-auto flex max-w-3xl flex-col gap-6 px-4 py-8">
      {/* Profile header */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="flex h-12 w-12 items-center justify-center rounded-full bg-panel2 border border-edge">
            <LayoutDashboard size={20} className="text-accent" />
          </div>
          <div>
            <h1 className="text-xl font-bold text-slate-100">
              {profile?.display_name || username}
            </h1>
            <p className="text-sm text-slate-400">@{username}</p>
          </div>
        </div>
        {profile?.created_at && (
          <span className="flex items-center gap-1.5 text-xs text-slate-500">
            <Calendar size={12} />
            Joined {new Date(profile.created_at).toLocaleDateString()}
          </span>
        )}
      </div>

      {/* Account settings (owner only) */}
      {isOwner && (
        <section data-component="DashboardPage.AccountSettings" className="rounded-xl border border-edge bg-panel p-4">
          <div className="flex items-center justify-between">
            <h2 className="flex items-center gap-2 text-sm font-medium text-slate-200">
              <Settings size={15} />
              Account Settings
            </h2>
            {!editingSettings && (
              <button
                onClick={() => setEditingSettings(true)}
                className="rounded-lg border border-edge px-3 py-1 text-xs text-slate-400 hover:text-slate-200 transition"
              >
                Edit
              </button>
            )}
          </div>
          {editingSettings ? (
            <form onSubmit={handleSaveSettings} className="mt-3 flex flex-col gap-3">
              <div className="flex flex-col gap-1">
                <label className="text-xs text-slate-400">Display Name</label>
                <input
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  className="rounded-lg border border-edge bg-ink px-3 py-1.5 text-sm text-slate-100 focus:border-accent/50 focus:outline-none"
                />
              </div>
              <div className="flex flex-col gap-1">
                <label className="text-xs text-slate-400">Email</label>
                <input
                  type="email"
                  value={editEmail}
                  onChange={(e) => setEditEmail(e.target.value)}
                  className="rounded-lg border border-edge bg-ink px-3 py-1.5 text-sm text-slate-100 focus:border-accent/50 focus:outline-none"
                />
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="submit"
                  className="rounded-lg bg-accent px-3 py-1.5 text-xs font-semibold text-ink hover:brightness-110"
                >
                  Save
                </button>
                <button
                  type="button"
                  onClick={() => setEditingSettings(false)}
                  className="rounded-lg border border-edge px-3 py-1.5 text-xs text-slate-400 hover:text-slate-200"
                >
                  Cancel
                </button>
                {settingsMsg && (
                  <span className="text-xs text-accent2">{settingsMsg}</span>
                )}
              </div>
            </form>
          ) : (
            <div className="mt-2 text-sm text-slate-400">
              {user?.email} · {user?.display_name || user?.username}
            </div>
          )}
        </section>
      )}

      {/* Sketch history */}
      <section data-component="DashboardPage.SketchHistory" className="flex flex-col gap-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-medium text-slate-200">
            Sketch History {sketches.length > 0 && `(${sketches.length})`}
          </h2>
          <div className="flex items-center gap-1 rounded-lg border border-edge bg-panel p-0.5">
            <button
              onClick={() => { setView("list"); localStorage.setItem("p5agent_dashboard_view", "list"); }}
              className={`rounded-md p-1.5 transition ${
                view === "list" ? "bg-accent/20 text-accent" : "text-slate-400 hover:text-slate-200"
              }`}
              title="List view"
            >
              <LayoutList size={14} />
            </button>
            <button
              onClick={() => { setView("grid"); localStorage.setItem("p5agent_dashboard_view", "grid"); }}
              className={`rounded-md p-1.5 transition ${
                view === "grid" ? "bg-accent/20 text-accent" : "text-slate-400 hover:text-slate-200"
              }`}
              title="Grid view"
            >
              <LayoutGrid size={14} />
            </button>
          </div>
        </div>

        {sketches.length === 0 && !loading && (
          <p className="rounded-xl border border-edge bg-panel px-4 py-8 text-center text-sm text-slate-500">
            No sketches yet.
          </p>
        )}

        {view === "list" ? (
          <div className="flex flex-col gap-3">
            {sketches.map((sketch) => (
              <SketchHistoryItem
                key={sketch.sketch_id}
                sketch={sketch}
                isOwner={isOwner}
                onDelete={handleDelete}
              />
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-[repeat(auto-fill,minmax(240px,1fr))] gap-4">
            {sketches.map((sketch) => (
              <SketchGridCard key={sketch.sketch_id} sketch={sketch} />
            ))}
          </div>
        )}

        <Pagination page={page} totalPages={totalPages} onPageChange={setPage} />
      </section>
    </div>
  );
}
