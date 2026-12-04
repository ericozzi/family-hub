"use client";

import { useEffect, useMemo, useState } from "react";

type EventItem = {
  id: string;
  title: string;
  startsAt: string;
  endsAt: string;
  allDay: boolean;
  calendarName: string;
  color: string | null;
  location: string | null;
};

type CalendarSource = {
  id: string;
  name: string;
  color: string | null;
  visible: boolean;
  accountEmail: string | null;
};

function localDateKey(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

export default function Dashboard() {
  const [date, setDate] = useState(localDateKey(new Date()));
  const [events, setEvents] = useState<EventItem[]>([]);
  const [calendars, setCalendars] = useState<CalendarSource[]>([]);
  const [showCalendars, setShowCalendars] = useState(false);
  const [message, setMessage] = useState("");

  const formattedDate = useMemo(
    () => new Date(`${date}T12:00:00`).toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" }),
    [date]
  );

  async function loadEvents() {
    const response = await fetch(`/api/events?date=${date}`, { cache: "no-store" });
    if (response.ok) setEvents((await response.json()).events);
  }

  async function loadCalendars() {
    const response = await fetch("/api/calendars", { cache: "no-store" });
    if (response.ok) setCalendars((await response.json()).calendars);
  }

  async function toggleCalendar(calendar: CalendarSource) {
    const visible = !calendar.visible;
    const response = await fetch("/api/calendars", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ id: calendar.id, visible })
    });
    if (!response.ok) {
      setMessage((await response.json()).error ?? "Unable to update calendar visibility.");
      return;
    }
    setCalendars((current) => current.map((item) => item.id === calendar.id ? { ...item, visible } : item));
    await loadEvents();
  }

  async function syncGoogle() {
    setMessage("Synchronizing Google Calendars...");
    const response = await fetch("/api/google/sync", { method: "POST" });
    const result = await response.json();
    setMessage(response.ok ? `Synchronized ${result.events} events.` : result.error);
    await loadCalendars();
    await loadEvents();
  }

  useEffect(() => {
    void Promise.all([loadEvents(), loadCalendars()]);
  }, [date]);

  return (
    <main className="app-shell">
      <header className="topbar">
        <div><p className="eyebrow">Family Hub</p><h1>Today</h1></div>
        <div className="actions">
          <a className="button secondary" href="/api/google/connect">Connect Google Calendar</a>
          <button className="secondary" onClick={syncGoogle}>Sync now</button>
          <button className="secondary" onClick={() => setShowCalendars((current) => !current)}>
            {showCalendars ? "Hide calendars" : "Choose calendars"}
          </button>
          <form action="/api/auth/logout" method="post"><button className="secondary">Sign out</button></form>
        </div>
      </header>
      <section className="toolbar">
        <button className="secondary" onClick={() => setDate(localDateKey(new Date()))}>Today</button>
        <input aria-label="Select date" type="date" value={date} onChange={(event) => setDate(event.target.value)} />
        <strong>{formattedDate}</strong>
      </section>
      {showCalendars && <section className="card calendar-settings">
        <div className="section-heading">
          <div><h2>Visible calendars</h2><p className="muted">Choose which synchronized calendars appear in the family schedule.</p></div>
          <span className="muted">{calendars.filter((calendar) => calendar.visible).length} of {calendars.length} enabled</span>
        </div>
        {calendars.length === 0 ? <p className="empty">No calendars have been synchronized yet.</p> :
          <div className="calendar-list">{calendars.map((calendar) => (
            <label className="calendar-option" key={calendar.id}>
              <input type="checkbox" checked={calendar.visible} onChange={() => void toggleCalendar(calendar)} />
              <span className="calendar-swatch" style={{ backgroundColor: calendar.color ?? "#2563eb" }} />
              <span><strong>{calendar.name}</strong><small>{calendar.accountEmail ?? "Google Calendar"}</small></span>
            </label>
          ))}</div>}
      </section>}
      {message && <p className="notice">{message}</p>}
      <section className="card">
        <div className="section-heading"><h2>Family schedule</h2><span className="muted">{events.length} events</span></div>
        {events.length === 0 ? <p className="empty">No events imported for this day. Connect Google Calendar or add a calendar connection.</p> :
          <div className="event-list">{events.map((event) => (
            <article className="event" key={event.id} style={{ borderLeftColor: event.color ?? "#2563eb" }}>
              <div className="event-time">{event.allDay ? "All day" : `${new Date(event.startsAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })} - ${new Date(event.endsAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`}</div>
              <div><h3>{event.title}</h3><p className="muted">{event.calendarName}{event.location ? ` · ${event.location}` : ""}</p></div>
            </article>
          ))}</div>}
      </section>
      <p className="footer-note">Phase 1-2 foundation: calendar aggregation is read-only and requires Google OAuth configuration.</p>
    </main>
  );
}
