"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";

type RewardTask = {
  id: string;
  dueDate: string;
  title: string;
  rewardCents: number;
  personId: string | null;
  personName: string;
  completedAt: string | null;
  completedBy: string | null;
  paidAt: string | null;
  paidBy: string | null;
};

type RewardTotal = {
  personId: string | null;
  personName: string;
  totalCents: number;
  unpaidCents: number;
};

function localDateKey(value: Date): string {
  const year = value.getFullYear();
  const month = String(value.getMonth() + 1).padStart(2, "0");
  const day = String(value.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function monthStart(): string {
  const value = new Date();
  value.setDate(1);
  return localDateKey(value);
}

function money(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`;
}

export default function RewardsReportPage() {
  const router = useRouter();
  const [authorized, setAuthorized] = useState(false);
  const [from, setFrom] = useState(monthStart);
  const [to, setTo] = useState(() => localDateKey(new Date()));
  const [tasks, setTasks] = useState<RewardTask[]>([]);
  const [totals, setTotals] = useState<RewardTotal[]>([]);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState("");

  async function loadReport() {
    setLoading(true);
    const response = await fetch(`/api/admin/task-rewards?from=${from}&to=${to}`, { cache: "no-store" });
    if (!response.ok) {
      setMessage((await response.json()).detail ?? "Unable to load rewards report.");
      setLoading(false);
      return;
    }
    const result = await response.json() as { tasks: RewardTask[]; totals: RewardTotal[] };
    setTasks(result.tasks);
    setTotals(result.totals);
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
    if (authorized) void loadReport();
  }, [authorized]);

  async function setPaid(task: RewardTask, paid: boolean) {
    const response = await fetch(`/api/admin/task-rewards/${task.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ paid })
    });
    if (!response.ok) {
      setMessage((await response.json()).detail ?? "Unable to update payment status.");
      return;
    }
    await loadReport();
  }

  const unpaidTotal = useMemo(() => totals.reduce((sum, total) => sum + total.unpaidCents, 0), [totals]);

  if (!authorized) return <main className="auth-shell"><p>Loading rewards report...</p></main>;
  return <main className="app-shell">
    <header className="topbar">
      <div>
        <p className="eyebrow">Administrator report</p>
        <h1>Task rewards</h1>
      </div>
      <button type="button" className="secondary" onClick={() => router.back()}>
        <span className="material-symbols-rounded" aria-hidden="true">arrow_back</span> Back
      </button>
    </header>
    {message && <p className="notice">{message}</p>}
    <section className="card rewards-report-controls">
      <label>From<input type="date" value={from} onChange={(event) => setFrom(event.target.value)} /></label>
      <label>To<input type="date" value={to} onChange={(event) => setTo(event.target.value)} /></label>
      <button type="button" onClick={() => void loadReport()} disabled={loading || !from || !to}>Run report</button>
    </section>
    <section className="card rewards-summary">
      <div><span className="muted">Unpaid total</span><strong>{money(unpaidTotal)}</strong></div>
      <div><span className="muted">Completed reward tasks</span><strong>{tasks.length}</strong></div>
    </section>
    <section className="card">
      <div className="section-heading"><div><p className="eyebrow">Owed by person</p><h2>Payment summary</h2></div></div>
      {totals.length === 0 ? <p className="empty">No completed reward tasks in this range.</p> :
        <div className="rewards-summary-list">{totals.map((total) =>
          <div className="rewards-summary-row" key={total.personId ?? "unassigned"}>
            <strong>{total.personName}</strong>
            <span>{money(total.unpaidCents)} unpaid · {money(total.totalCents)} total</span>
          </div>
        )}</div>}
    </section>
    <section className="card">
      <div className="section-heading"><div><p className="eyebrow">Completed tasks</p><h2>Payment details</h2></div></div>
      {loading ? <p className="empty">Loading report...</p> : tasks.length === 0 ? <p className="empty">No completed reward tasks in this range.</p> :
        <div className="rewards-task-list">{tasks.map((task) =>
          <div className={`rewards-task-row${task.paidAt ? " paid" : ""}`} key={task.id}>
            <div><strong>{task.title}</strong><span className="muted">{task.personName} · {task.dueDate}</span></div>
            <strong>{money(task.rewardCents)}</strong>
            <button type="button" className={task.paidAt ? "secondary" : ""} onClick={() => void setPaid(task, !task.paidAt)}>
              {task.paidAt ? "Mark unpaid" : "Mark paid"}
            </button>
          </div>
        )}</div>}
    </section>
  </main>;
}
