"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";

type AdminUser = {
  id: string;
  email: string;
  name: string;
  role: "admin" | "user";
  active: boolean;
  groupMember: boolean;
  current: boolean;
};

export default function UsersPage() {
  const router = useRouter();
  const [authorized, setAuthorized] = useState(false);
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [message, setMessage] = useState("");

  async function loadUsers() {
    setLoading(true);
    const response = await fetch("/api/admin/users", { cache: "no-store" });
    if (!response.ok) {
      if (response.status === 401 || response.status === 403) router.replace("/dashboard");
      setMessage((await response.json()).detail ?? "Unable to load users.");
      setLoading(false);
      return;
    }
    setUsers((await response.json()).users);
    setLoading(false);
  }

  useEffect(() => {
    void fetch("/api/auth/session", { cache: "no-store" })
      .then((response) => response.json())
      .then((session: { authenticated: boolean; role: "admin" | "user" | null }) => {
        if (!session.authenticated || session.role !== "admin") {
          router.replace("/dashboard");
          return;
        }
        setAuthorized(true);
      });
  }, [router]);

  useEffect(() => {
    if (authorized) void loadUsers();
  }, [authorized]);

  async function syncUsers() {
    setSyncing(true);
    setMessage("");
    const response = await fetch("/api/google/users/sync", { method: "POST" });
    const result = await response.json();
    setMessage(response.ok
      ? `Synchronized ${result.active} active Google-domain users.`
      : result.detail ?? "Unable to synchronize users.");
    setSyncing(false);
    if (response.ok) await loadUsers();
  }

  async function setRole(user: AdminUser) {
    const role = user.role === "admin" ? "user" : "admin";
    const response = await fetch(`/api/admin/users/${user.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ role }),
    });
    if (!response.ok) {
      setMessage((await response.json()).detail ?? "Unable to update user role.");
      return;
    }
    const result = await response.json() as { user: AdminUser };
    setUsers((current) => current.map((item) => item.id === user.id ? result.user : item));
  }

  if (!authorized) return <main className="auth-shell"><p>Loading users...</p></main>;
  return <main className="app-shell">
    <header className="topbar">
      <div><p className="eyebrow">Administrator</p><h1>Users</h1></div>
      <button type="button" className="secondary" onClick={() => router.back()}>
        <span className="material-symbols-rounded" aria-hidden="true">arrow_back</span> Back
      </button>
    </header>
    {message && <p className="notice">{message}</p>}
    <section className="card users-controls">
      <div><p className="eyebrow">Google Directory</p><h2>Synchronize users</h2><p className="muted">Update household users and group membership from Google.</p></div>
      <button type="button" onClick={() => void syncUsers()} disabled={syncing}>
        <span className="material-symbols-rounded" aria-hidden="true">sync</span>
        {syncing ? "Syncing users..." : "Sync users"}
      </button>
    </section>
    <section className="card">
      <div className="section-heading"><div><p className="eyebrow">Household access</p><h2>Manage roles</h2></div></div>
      {loading ? <p className="empty">Loading users...</p> : users.length === 0 ? <p className="empty">No users found.</p> :
        <div className="users-list">{users.map((user) =>
          <div className={`user-row${user.active ? "" : " inactive"}`} key={user.id}>
            <div><strong>{user.name}</strong><span className="muted">{user.email}{user.current ? " · You" : ""}</span></div>
            <span className="user-status">{user.active ? "Active" : "Inactive"}{user.groupMember ? " · Household group" : ""}</span>
            <button type="button" className={user.role === "admin" ? "secondary" : ""} onClick={() => void setRole(user)}>
              {user.role === "admin" ? "Administrator" : "Make administrator"}
            </button>
          </div>
        )}</div>}
    </section>
  </main>;
}
