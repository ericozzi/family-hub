"use client";

import { useEffect, useMemo, useState } from "react";
import MarkdownMiniApp from "./markdown-mini-app";
import SecretSantaMiniApp from "./secret-santa-mini-app";

type UserRole = "admin" | "user";

type ViewMode = "day" | "week" | "month" | "agenda";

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

type TaskItem = {
  id: string;
  dueDate: string;
  status: "pending" | "completed" | "skipped";
  title: string;
  description: string | null;
  rewardCents: number | null;
  requiredPeople: number;
  assignees: { id: string; name: string; isSignup: boolean }[];
  history: TaskHistory[];
};

type Person = { id: string; name: string };
type Weather = {
  location: string;
  timezone: string;
  current: {
    temperature: number;
    feelsLike: number;
    humidity: number;
    windSpeed: number;
    description: string;
  };
  forecast: { date: string; high: number; low: number; description: string }[];
};
type TaskHistory = {
  id: string;
  action: "status_changed" | "reassigned" | "signed_up" | "withdrew";
  actor: string | null;
  previousStatus: string | null;
  newStatus: string | null;
  previousAssignedPersonId: string | null;
  newAssignedPersonId: string | null;
  personId: string | null;
  createdAt: string;
};

function localDateKey(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function dateFromKey(value: string): Date {
  const [year, month, day] = value.split("-").map(Number);
  return new Date(year, month - 1, day, 12);
}

function rangeFor(dateKey: string, view: ViewMode): { from: string; to: string } {
  const date = dateFromKey(dateKey);
  const from = new Date(date);
  const to = new Date(date);
  if (view === "day") {
    to.setDate(to.getDate() + 1);
  } else if (view === "week") {
    from.setDate(from.getDate() - from.getDay());
    to.setTime(from.getTime());
    to.setDate(to.getDate() + 7);
  } else if (view === "month") {
    from.setDate(1);
    to.setMonth(to.getMonth() + 1, 1);
  } else {
    to.setDate(to.getDate() + 7);
  }
  return { from: localDateKey(from), to: localDateKey(to) };
}

function daysBetween(from: string, to: string): string[] {
  const days: string[] = [];
  const current = dateFromKey(from);
  const end = dateFromKey(to);
  while (current < end) {
    days.push(localDateKey(current));
    current.setDate(current.getDate() + 1);
  }
  return days;
}

export default function Dashboard({ role }: { role: UserRole }) {
  const [date, setDate] = useState(localDateKey(new Date()));
  const [view, setView] = useState<ViewMode>("day");
  const [events, setEvents] = useState<EventItem[]>([]);
  const [tasks, setTasks] = useState<TaskItem[]>([]);
  const [taskTitle, setTaskTitle] = useState("");
  const [taskSchedule, setTaskSchedule] = useState<"once" | "daily" | "weekly_assignment" | "weekly_rotation" | "non_school_weekly">("once");
  const [taskOwnerId, setTaskOwnerId] = useState("");
  const [taskRotationIds, setTaskRotationIds] = useState<string[]>([]);
  const [taskReward, setTaskReward] = useState("");
  const [taskRequiredPeople, setTaskRequiredPeople] = useState("1");
  const [people, setPeople] = useState<Person[]>([]);
  const [calendars, setCalendars] = useState<CalendarSource[]>([]);
  const [showCalendars, setShowCalendars] = useState(false);
  const [showTaskForm, setShowTaskForm] = useState(false);
  const [activeTaskTab, setActiveTaskTab] = useState("unassigned");
  const [expandedTask, setExpandedTask] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const [weather, setWeather] = useState<Weather | null>(null);
  const [weatherStatus, setWeatherStatus] = useState("Finding your location...");
  const [showWeather, setShowWeather] = useState(false);
  const [syncingUsers, setSyncingUsers] = useState(false);
  const [syncingCalendars, setSyncingCalendars] = useState(false);
  const [showAppLauncher, setShowAppLauncher] = useState(false);
  const [showAdmin, setShowAdmin] = useState(false);
  const [showSecretSanta, setShowSecretSanta] = useState(false);
  const [darkMode, setDarkMode] = useState<boolean | null>(null);

  const range = rangeFor(date, view);
  const visibleDays = daysBetween(range.from, range.to);
  const formattedDate = useMemo(
    () => dateFromKey(date).toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" }),
    [date]
  );

  async function loadEvents() {
    const response = await fetch(`/api/events?from=${range.from}&to=${range.to}`, { cache: "no-store" });
    if (response.ok) setEvents((await response.json()).events);
  }

  async function loadCalendars() {
    const response = await fetch("/api/calendars", { cache: "no-store" });
    if (response.ok) setCalendars((await response.json()).calendars);
  }

  async function loadTasks() {
    const response = await fetch(`/api/tasks?from=${range.from}&to=${range.to}`, { cache: "no-store" });
    if (response.ok) {
      const result = await response.json();
      setTasks(result.tasks);
      setPeople(result.people);
    }
  }

  async function loadWeather(position: GeolocationPosition) {
    setWeatherStatus("Loading local weather...");
    const params = new URLSearchParams({
      latitude: String(position.coords.latitude),
      longitude: String(position.coords.longitude)
    });
    const response = await fetch(`/api/weather?${params}`, { cache: "no-store" });
    const result = await response.json();
    if (!response.ok) {
      setWeatherStatus(result.error ?? "Unable to load weather.");
      return;
    }
    setWeather(result);
    setWeatherStatus("");
  }

  function refreshWeather() {
    if (!navigator.geolocation) {
      setWeatherStatus("Location is not supported by this browser.");
      return;
    }
    setWeatherStatus("Finding your location...");
    navigator.geolocation.getCurrentPosition(
      (position) => void loadWeather(position),
      () => setWeatherStatus("Allow location access to see local weather."),
      { enableHighAccuracy: false, timeout: 10_000, maximumAge: 900_000 }
    );
  }

  async function createTask(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const response = await fetch("/api/tasks", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        title: taskTitle,
        scheduleType: taskSchedule,
        dueDate: date,
        weekdays: [],
        ownerId: taskOwnerId || null,
        rotationIds: taskRotationIds,
        rewardCents: taskReward ? Math.round(Number(taskReward) * 100) : null,
        requiredPeople: Number(taskRequiredPeople)
      })
    });
    if (!response.ok) {
      setMessage((await response.json()).error ?? "Unable to create task.");
      return;
    }
    setTaskTitle("");
    setTaskOwnerId("");
    setTaskRotationIds([]);
    setTaskReward("");
    setTaskRequiredPeople("1");
    setShowTaskForm(false);
    setMessage("Task added.");
    await loadTasks();
  }

  function addRotationPerson() {
    const next = people.find((person) => person.id !== taskOwnerId && !taskRotationIds.includes(person.id));
    if (next) setTaskRotationIds((current) => [...current, next.id]);
  }

  function moveRotationPerson(index: number, direction: -1 | 1) {
    const nextIndex = index + direction;
    if (nextIndex < 0 || nextIndex >= taskRotationIds.length) return;
    setTaskRotationIds((current) => {
      const reordered = [...current];
      [reordered[index], reordered[nextIndex]] = [reordered[nextIndex], reordered[index]];
      return reordered;
    });
  }

  async function signup(task: TaskItem, personId: string) {
    const response = await fetch(`/api/tasks/${task.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ signupPersonId: personId })
    });
    if (!response.ok) {
      setMessage((await response.json()).error ?? "Unable to sign up for this job.");
      return;
    }
    await loadTasks();
  }

  async function withdraw(task: TaskItem, personId: string) {
    const response = await fetch(`/api/tasks/${task.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ withdrawPersonId: personId })
    });
    if (!response.ok) {
      setMessage((await response.json()).error ?? "Unable to leave this job.");
      return;
    }
    await loadTasks();
  }

  async function updateTask(task: TaskItem, status: TaskItem["status"]) {
    const response = await fetch(`/api/tasks/${task.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ status })
    });
    if (response.ok) await loadTasks();
  }

  async function reassignTask(task: TaskItem, assignedPersonId: string) {
    const response = await fetch(`/api/tasks/${task.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ assignedPersonId: assignedPersonId || null })
    });
    if (!response.ok) {
      setMessage((await response.json()).error ?? "Unable to reassign task.");
      return;
    }
    await loadTasks();
  }

  async function deleteTask(task: TaskItem) {
    if (!window.confirm(`Delete "${task.title}"? This removes the task and its future occurrences.`)) return;
    const response = await fetch(`/api/tasks/${task.id}`, { method: "DELETE" });
    if (!response.ok) {
      setMessage((await response.json()).error ?? "Unable to delete task.");
      return;
    }
    setMessage("Task deleted.");
    await loadTasks();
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
    setSyncingCalendars(true);
    setMessage("Synchronizing Google Calendars...");
    const response = await fetch("/api/google/sync", { method: "POST" });
    const result = await response.json();
    setMessage(response.ok
      ? `Synchronized ${result.events} events across ${result.sources} calendars.`
      : result.error ?? "Unable to synchronize Google Calendars.");
    await loadCalendars();
    await loadEvents();
    setSyncingCalendars(false);
  }

  async function syncGoogleUsers() {
    setSyncingUsers(true);
    const response = await fetch("/api/google/users/sync", { method: "POST" });
    const result = await response.json();
    setMessage(response.ok
      ? `Synchronized ${result.active} active Google-domain users.`
      : result.detail ?? "Unable to synchronize Google-domain users.");
    setSyncingUsers(false);
    if (response.ok) await loadTasks();
  }

  useEffect(() => {
    void Promise.all([loadEvents(), loadCalendars(), loadTasks()]);
  }, [date, view]);

  useEffect(() => {
    refreshWeather();
  }, []);

  useEffect(() => {
    const enabled = window.localStorage.getItem("family-hub-theme") === "dark";
    setDarkMode(enabled);
    document.documentElement.dataset.theme = enabled ? "dark" : "light";
  }, []);

  useEffect(() => {
    if (darkMode === null) return;
    document.documentElement.dataset.theme = darkMode ? "dark" : "light";
    window.localStorage.setItem("family-hub-theme", darkMode ? "dark" : "light");
  }, [darkMode]);

  useEffect(() => {
    if (!showSecretSanta) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setShowSecretSanta(false);
    };
    document.addEventListener("keydown", closeOnEscape);
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", closeOnEscape);
      document.body.style.overflow = "";
    };
  }, [showSecretSanta]);

  useEffect(() => {
    if (!showWeather) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setShowWeather(false);
    };
    document.addEventListener("keydown", closeOnEscape);
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", closeOnEscape);
      document.body.style.overflow = "";
    };
  }, [showWeather]);

  useEffect(() => {
    if (!showAppLauncher) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setShowAppLauncher(false);
    };
    document.addEventListener("keydown", closeOnEscape);
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", closeOnEscape);
      document.body.style.overflow = "";
    };
  }, [showAppLauncher]);

  useEffect(() => {
    if (!showAdmin) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setShowAdmin(false);
    };
    document.addEventListener("keydown", closeOnEscape);
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", closeOnEscape);
      document.body.style.overflow = "";
    };
  }, [showAdmin]);

  useEffect(() => {
    const refreshCalendar = () => {
      if (document.visibilityState === "visible") {
        void Promise.all([loadEvents(), loadCalendars()]);
      }
    };
    const interval = window.setInterval(refreshCalendar, 15_000);
    document.addEventListener("visibilitychange", refreshCalendar);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", refreshCalendar);
    };
  }, [date, view]);

  function moveDate(amount: number) {
    const next = dateFromKey(date);
    if (view === "day") next.setDate(next.getDate() + amount);
    if (view === "agenda" || view === "week") next.setDate(next.getDate() + amount * 7);
    if (view === "month") next.setMonth(next.getMonth() + amount);
    setDate(localDateKey(next));
  }

  const groupedEvents = new Map<string, EventItem[]>();
  for (const event of events) {
    const key = localDateKey(new Date(event.startsAt));
    groupedEvents.set(key, [...(groupedEvents.get(key) ?? []), event]);
  }

  function renderEvent(event: EventItem) {
    return <article className="event" key={event.id} style={{ borderLeftColor: event.color ?? "#2563eb" }}>
      <div className="event-time">{event.allDay ? "All day" : `${new Date(event.startsAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })} - ${new Date(event.endsAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`}</div>
      <div><h3>{event.title}</h3><p className="muted">{event.calendarName}{event.location ? ` · ${event.location}` : ""}</p></div>
    </article>;
  }

  const taskTabs = useMemo(() => [
    {
      id: "unassigned",
      label: "Unassigned",
      tasks: tasks.filter((task) => task.assignees.length === 0)
    },
    ...people
      .filter((person) => tasks.some((task) => task.assignees.some((assignee) => assignee.id === person.id)))
      .map((person) => ({
        id: person.id,
        label: person.name,
        tasks: tasks.filter((task) => task.assignees.some((assignee) => assignee.id === person.id))
      }))
  ], [people, tasks]);
  const activeTab = taskTabs.find((tab) => tab.id === activeTaskTab) ?? taskTabs[0];
  const activeTasks = activeTab?.tasks ?? [];

  useEffect(() => {
    if (!taskTabs.some((tab) => tab.id === activeTaskTab)) {
      setActiveTaskTab(taskTabs[0]?.id ?? "unassigned");
    }
  }, [tasks, people, activeTaskTab, taskTabs]);

  function renderWeather() {
    return <section className="card weather-card">
      <div className="section-heading">
        <div><p className="eyebrow">Local forecast</p><p className="muted">{weather?.location ?? "Current location"}{weather ? ` · ${weather.timezone}` : ""}</p></div>
        <div className="actions">
          <button type="button" className="secondary icon-button" aria-label="Refresh forecast" title="Refresh forecast" onClick={refreshWeather}><span className="material-symbols-rounded" aria-hidden="true">refresh</span></button>
          <button type="button" className="secondary icon-button" aria-label="Close weather forecast" title="Close" onClick={() => setShowWeather(false)}><span className="material-symbols-rounded" aria-hidden="true">close</span></button>
        </div>
      </div>
      {!weather ? <p className="muted">{weatherStatus}</p> :
        <>
          <div className="weather-current">
            <div className="weather-temperature">{Math.round(weather.current.temperature)}°</div>
            <div><strong>{weather.current.description}</strong><p className="muted">Feels like {Math.round(weather.current.feelsLike)}° · {weather.location}</p></div>
          </div>
          <div className="weather-details">
            <span>Humidity <strong>{weather.current.humidity}%</strong></span>
            <span>Wind <strong>{Math.round(weather.current.windSpeed)} mph</strong></span>
          </div>
          <div className="weather-forecast">
            {weather.forecast.map((day) => <div key={day.date}>
              <strong>{dateFromKey(day.date).toLocaleDateString(undefined, { weekday: "short" })}</strong>
              <span>{day.description}</span>
              <b>{Math.round(day.high)}° <small>{Math.round(day.low)}°</small></b>
            </div>)}
          </div>
        </>}
    </section>;
  }

  function renderTask(task: TaskItem) {
    const personName = (personId: string | null) =>
      personId ? people.find((person) => person.id === personId)?.name ?? "Unknown person" : "Unassigned";
    const historyLabel = (entry: TaskHistory) => {
      if (entry.action === "status_changed") {
        return `Status changed from ${entry.previousStatus} to ${entry.newStatus}`;
      }

      if (entry.action === "reassigned") {
        return `Reassigned from ${personName(entry.previousAssignedPersonId)} to ${personName(entry.newAssignedPersonId)}`;
      }
      return `${entry.action === "signed_up" ? "Signed up" : "Withdrew"} ${personName(entry.personId)}`;
    };
    return <article className={`task-item ${task.status}`} key={task.id}>
      <button className="task-check secondary" aria-label={`Complete ${task.title}`} onClick={() => void updateTask(task, task.status === "completed" ? "pending" : "completed")}><span className="material-symbols-rounded" aria-hidden="true">{task.status === "completed" ? "check_circle" : "radio_button_unchecked"}</span></button>
      <div>
        <strong>{task.title}</strong>
        <p className="muted">{task.assignees.length ? task.assignees.map((person) => person.name).join(", ") : "No one signed up"}{task.description ? ` · ${task.description}` : ""}</p>
        <p className="muted">{task.assignees.length} of {task.requiredPeople} people{task.rewardCents !== null ? ` · $${(task.rewardCents / 100).toFixed(2)} reward` : ""}</p>
        <div className="task-reassign">
          <label>
            <span className="sr-only">Reassign {task.title}</span>
            <select
              aria-label={`Reassign ${task.title}`}
              value={task.assignees.find((person) => !person.isSignup)?.id ?? ""}
              onChange={(event) => void reassignTask(task, event.target.value)}
            >
              <option value="">Unassigned</option>
              {people.map((person) => <option value={person.id} key={person.id}>{person.name}</option>)}
            </select>
          </label>
        </div>
        {people.length > 0 && <div className="task-signup">
          {task.assignees.length < task.requiredPeople && people.map((person) => task.assignees.some((assignee) => assignee.id === person.id) ? null :
            <button type="button" className="secondary icon-button" aria-label={`Sign up ${person.name}`} title={`Sign up ${person.name}`} key={`signup-${person.id}`} onClick={() => void signup(task, person.id)}><span className="material-symbols-rounded" aria-hidden="true">person_add</span></button>)}
          {task.assignees.filter((person) => person.isSignup).map((person) => <button type="button" className="secondary icon-button" aria-label={`Leave ${person.name}`} title={`Leave ${person.name}`} key={`withdraw-${person.id}`} onClick={() => void withdraw(task, person.id)}><span className="material-symbols-rounded" aria-hidden="true">person_remove</span></button>)}
        </div>}
      </div>
      <div className="task-actions">
        {task.status !== "completed" && <button className="task-skip secondary icon-button" aria-label={`Skip ${task.title}`} title={`Skip ${task.title}`} onClick={() => void updateTask(task, "skipped")}><span className="material-symbols-rounded" aria-hidden="true">skip_next</span></button>}
        <button className="secondary icon-button" aria-label={expandedTask === task.id ? `Hide history for ${task.title}` : `Show history for ${task.title}`} title={expandedTask === task.id ? "Hide history" : "Show history"} onClick={() => setExpandedTask((current) => current === task.id ? null : task.id)}>
          <span className="material-symbols-rounded" aria-hidden="true">history</span>{task.history.length ? <span className="icon-count">{task.history.length}</span> : null}
        </button>
        <button className="task-delete secondary icon-button" aria-label={`Delete ${task.title}`} title={`Delete ${task.title}`} onClick={() => void deleteTask(task)}><span className="material-symbols-rounded" aria-hidden="true">delete</span></button>
      </div>
      {expandedTask === task.id && <div className="task-history">
        {task.history.length === 0 ? <p className="muted">No changes recorded yet.</p> :
          task.history.map((entry) => <p key={entry.id}>
            <strong>{historyLabel(entry)}</strong>
            <span className="muted"> · {new Date(entry.createdAt).toLocaleString()}{entry.actor ? ` by ${entry.actor}` : ""}</span>
          </p>)}
      </div>}
    </article>;
  }

  return (
    <main className="app-shell">
      <header className="topbar">
        <div><p className="eyebrow">Family Hub</p></div>
        <div className="actions">
          <button
            type="button"
            className="weather-summary"
            aria-expanded={showWeather}
            aria-controls="weather-dialog"
            aria-label={weather ? `Weather: ${Math.round(weather.current.temperature)} degrees, ${weather.current.description}` : "Show local weather"}
            onClick={() => setShowWeather(true)}
          >
            <span className="material-symbols-rounded" aria-hidden="true">partly_cloudy_day</span>
            <span>{weather ? `${Math.round(weather.current.temperature)}°` : "Weather"}</span>
            {weather && <small>{weather.current.description}</small>}
          </button>
          <button
            type="button"
            className="secondary icon-button"
            aria-expanded={showAppLauncher}
            aria-controls="app-launcher-dialog"
            aria-label="Open app launcher"
            title="Open app launcher"
            onClick={() => setShowAppLauncher(true)}
          >
            <span className="material-symbols-rounded" aria-hidden="true">apps</span>
          </button>
          <button type="button" className="secondary icon-button" aria-label={darkMode ? "Use light theme" : "Use dark theme"} title={darkMode ? "Use light theme" : "Use dark theme"} onClick={() => setDarkMode((current) => !current)} disabled={darkMode === null}>
            <span className="material-symbols-rounded" aria-hidden="true">{darkMode ? "light_mode" : "dark_mode"}</span>
          </button>
          <form action="/api/auth/logout" method="post"><button className="secondary icon-button" aria-label="Sign out" title="Sign out"><span className="material-symbols-rounded" aria-hidden="true">logout</span></button></form>
        </div>
      </header>
      {showAppLauncher && <div className="mini-app-overlay" onMouseDown={() => setShowAppLauncher(false)}>
        <div
          id="app-launcher-dialog"
          className="mini-app-dialog app-launcher-dialog"
          role="dialog"
          aria-modal="true"
          aria-label="App launcher"
          onMouseDown={(event) => event.stopPropagation()}
        >
          <section className="card">
            <div className="section-heading">
              <p className="eyebrow">Apps</p>
              <button type="button" className="secondary icon-button" aria-label="Close app launcher" title="Close" onClick={() => setShowAppLauncher(false)}>
                <span className="material-symbols-rounded" aria-hidden="true">close</span>
              </button>
            </div>
            <button type="button" className="app-launcher" onClick={() => {
              setShowAppLauncher(false);
              setShowSecretSanta(true);
            }}>
              <span className="material-symbols-rounded" aria-hidden="true">mail</span>
              <span>Secret Santa</span>
            </button>
            {role === "admin" && <button type="button" className="app-launcher" onClick={() => {
              setShowAppLauncher(false);
              setShowAdmin(true);
            }}>
              <span className="material-symbols-rounded" aria-hidden="true">admin_panel_settings</span>
              <span>Admin</span>
            </button>}
          </section>
        </div>
      </div>}
      {showAdmin && <div className="mini-app-overlay" onMouseDown={() => setShowAdmin(false)}>
        <div
          id="admin-dialog"
          className="mini-app-dialog admin-dialog"
          role="dialog"
          aria-modal="true"
          aria-labelledby="admin-dialog-title"
          onMouseDown={(event) => event.stopPropagation()}
        >
          <section className="card">
            <div className="section-heading">
              <div><p className="eyebrow">Admin</p><h2 id="admin-dialog-title">Family Hub administration</h2></div>
              <button type="button" className="secondary icon-button" aria-label="Close admin panel" title="Close" onClick={() => setShowAdmin(false)}>
                <span className="material-symbols-rounded" aria-hidden="true">close</span>
              </button>
            </div>
            <div className="admin-actions">
              <button type="button" className="secondary" onClick={() => void syncGoogleUsers()} disabled={syncingUsers}>
                <span className="material-symbols-rounded" aria-hidden="true">sync</span>
                {syncingUsers ? "Syncing users..." : "Sync users"}
              </button>
              <button type="button" className="secondary" onClick={() => void syncGoogle()} disabled={syncingCalendars}>
                <span className="material-symbols-rounded" aria-hidden="true">sync</span>
                {syncingCalendars ? "Syncing calendars..." : "Sync calendar events"}
              </button>
            </div>
          </section>
        </div>
      </div>}
      {showWeather && <div className="mini-app-overlay" onMouseDown={() => setShowWeather(false)}>
        <div
          id="weather-dialog"
          className="mini-app-dialog weather-dialog"
          role="dialog"
          aria-modal="true"
          aria-label="Local forecast"
          onMouseDown={(event) => event.stopPropagation()}
        >
          {renderWeather()}
        </div>
      </div>}
      {showSecretSanta && <div className="mini-app-overlay" onMouseDown={() => setShowSecretSanta(false)}>
        <div
          id="secret-santa-dialog"
          className="mini-app-dialog"
          role="dialog"
          aria-modal="true"
          aria-labelledby="secret-santa-dialog-title"
          onMouseDown={(event) => event.stopPropagation()}
        >
          <SecretSantaMiniApp onClose={() => setShowSecretSanta(false)} />
        </div>
      </div>}
      {message && <p className="notice">{message}</p>}
      <MarkdownMiniApp role={role} />
      <section className="schedule-group">
        <section className="card schedule-controls">
          <div className="toolbar">
            <button className="secondary icon-button" aria-label="Go to today" title="Today" onClick={() => setDate(localDateKey(new Date()))}><span className="material-symbols-rounded" aria-hidden="true">today</span></button>
            <button className="secondary icon-button" aria-label="Previous period" title="Previous period" onClick={() => moveDate(-1)}><span className="material-symbols-rounded" aria-hidden="true">chevron_left</span></button>
            <button className="secondary icon-button" aria-label="Next period" title="Next period" onClick={() => moveDate(1)}><span className="material-symbols-rounded" aria-hidden="true">chevron_right</span></button>
            <input aria-label="Select date" type="date" value={date} onChange={(event) => setDate(event.target.value)} />
            <select aria-label="Calendar view" value={view} onChange={(event) => setView(event.target.value as ViewMode)}>
              <option value="day">Day</option>
              <option value="week">Week</option>
              <option value="month">Month</option>
              <option value="agenda">Agenda</option>
            </select>
            <strong>{view === "day" ? formattedDate : `${range.from} to ${range.to}`}</strong>
          </div>
        </section>
        <section className="card task-card">
        <div className="section-heading">
          <div><p className="eyebrow">Household tasks</p><p className="muted">Daily, weekly, and rotating assignments for {formattedDate}.</p></div>
          <div className="actions">
            <button type="button" className="secondary icon-button create-task-button" aria-label={showTaskForm ? "Cancel new task" : "Create new task"} title={showTaskForm ? "Cancel" : "Create new task"} onClick={() => setShowTaskForm((current) => !current)}>
              <span className="material-symbols-rounded" aria-hidden="true">{showTaskForm ? "close" : "add"}</span>
            </button>
          </div>
        </div>
        {showTaskForm && <form className="task-form" onSubmit={createTask}>
          <div className="task-form-basics">
            <label>
              Task or job
              <input aria-label="Task title" placeholder="e.g. Take out the trash" value={taskTitle} onChange={(event) => setTaskTitle(event.target.value)} required />
            </label>
            <label>
              Schedule
              <select aria-label="Task schedule" value={taskSchedule} onChange={(event) => setTaskSchedule(event.target.value as "once" | "daily" | "weekly_assignment" | "weekly_rotation" | "non_school_weekly")}>
                <option value="once">Once</option>
                <option value="daily">Daily, rotate assignee</option>
                <option value="weekly_assignment">All week, same assignee</option>
                <option value="weekly_rotation">All week, rotate weekly</option>
                <option value="non_school_weekly">Non-school days, same assignee</option>
              </select>
            </label>
          </div>
          <fieldset className="task-assignment-panel">
            <legend>Assignment</legend>
            <p className="muted">Choose the current owner. Add other people below in the order they should rotate.</p>
            <label className="task-owner-field">
              Current owner
              <select aria-label="Current task owner" value={taskOwnerId} onChange={(event) => {
                setTaskOwnerId(event.target.value);
                setTaskRotationIds((current) => current.filter((id) => id !== event.target.value));
              }}>
                <option value="">Unassigned</option>
                {people.map((person) => <option value={person.id} key={person.id}>{person.name}</option>)}
              </select>
            </label>
            <div className="task-rotation-field">
              <div className="task-rotation-heading">
                <strong>Rotate with</strong>
                <button type="button" className="secondary icon-button" aria-label="Add rotation participant" title="Add rotation participant" onClick={addRotationPerson} disabled={!people.some((person) => person.id !== taskOwnerId && !taskRotationIds.includes(person.id))}><span className="material-symbols-rounded" aria-hidden="true">add</span></button>
              </div>
              {taskRotationIds.length === 0 ? <p className="muted task-rotation-empty">No additional rotation participants.</p> :
                taskRotationIds.map((personId, index) => <div className="task-rotation-row" key={personId}>
                  <span className="task-rotation-order">{index + 2}</span>
                  <select aria-label={`Rotation participant ${index + 1}`} value={personId} onChange={(event) => setTaskRotationIds((current) => current.map((id) => id === personId ? event.target.value : id))}>
                    {people.filter((person) => person.id === personId || (person.id !== taskOwnerId && !taskRotationIds.includes(person.id))).map((person) =>
                      <option value={person.id} key={person.id}>{person.name}</option>
                    )}
                  </select>
                  <button type="button" className="secondary icon-button" aria-label={`Move ${personId} up`} title="Move up" onClick={() => moveRotationPerson(index, -1)} disabled={index === 0}><span className="material-symbols-rounded" aria-hidden="true">expand_less</span></button>
                  <button type="button" className="secondary icon-button" aria-label={`Move ${personId} down`} title="Move down" onClick={() => moveRotationPerson(index, 1)} disabled={index === taskRotationIds.length - 1}><span className="material-symbols-rounded" aria-hidden="true">expand_more</span></button>
                  <button type="button" className="secondary icon-button" aria-label={`Remove ${personId} from rotation`} title="Remove from rotation" onClick={() => setTaskRotationIds((current) => current.filter((id) => id !== personId))}><span className="material-symbols-rounded" aria-hidden="true">close</span></button>
                </div>)}
              <small className="muted">Names come from signed-in Google accounts in the allowed domain.</small>
            </div>
          </fieldset>
          <div className="task-form-options">
            <label>
              Reward <span className="muted">(optional)</span>
              <input aria-label="Task reward in dollars" type="number" min="0" step="0.01" placeholder="$0.00" value={taskReward} onChange={(event) => setTaskReward(event.target.value)} />
            </label>
            <label>
              People needed
              <input aria-label="Required people" type="number" min="1" step="1" value={taskRequiredPeople} onChange={(event) => setTaskRequiredPeople(event.target.value)} />
            </label>
            <button className="task-form-submit icon-button" aria-label="Add task" title="Add task"><span className="material-symbols-rounded" aria-hidden="true">check</span></button>
          </div>
        </form>}
        <div className="task-tabs" role="tablist" aria-label="Tasks by assigned person">
          {taskTabs.map((tab) => <button
            type="button"
            role="tab"
            aria-selected={tab.id === activeTab?.id}
            className={tab.id === activeTab?.id ? "task-tab active" : "task-tab"}
            key={tab.id}
            onClick={() => setActiveTaskTab(tab.id)}
          >{tab.label}<span>{tab.tasks.length}</span></button>)}
        </div>
        {activeTasks.length === 0 ? <p className="empty">{tasks.length === 0 ? "No jobs assigned for this day." : `No jobs for ${activeTab?.label ?? "this person"}.`}</p> :
          <div className="task-list" role="tabpanel">{activeTasks.map(renderTask)}</div>}
        </section>
        <section className="card calendar-card">
        <div className="section-heading calendar-heading">
          <div><p className="eyebrow">Calendar</p><span className="muted">{events.length} events</span></div>
          <div className="actions">
            {calendars.length === 0 && <a className="button secondary" href="/api/google/connect">Connect Google Calendar</a>}
            <button className="secondary icon-button" aria-label={showCalendars ? "Hide calendars" : "Show calendars"} title={showCalendars ? "Hide calendars" : "Show calendars"} onClick={() => setShowCalendars((current) => !current)}>
              <span className="material-symbols-rounded" aria-hidden="true">{showCalendars ? "view_list" : "tune"}</span>
            </button>
          </div>
        </div>
        {showCalendars && <div className="calendar-settings">
          <div className="section-heading">
            <div><h3>Visible calendars</h3><p className="muted">Choose which synchronized calendars appear in the shared schedule.</p></div>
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
        </div>}
        {events.length === 0 ? <p className="empty">No events in this view. {calendars.length === 0 ? "Connect Google Calendar to get started." : "Enable a calendar or try another date."}</p> :
          view === "month" ? <div className="month-grid">{visibleDays.map((day) => (
            <div className="month-day" key={day}><strong>{dateFromKey(day).toLocaleDateString(undefined, { weekday: "short", day: "numeric" })}</strong>
              {(groupedEvents.get(day) ?? []).map((event) => <div className="month-event" key={event.id} style={{ borderLeftColor: event.color ?? "#2563eb" }}>{event.title}</div>)}
            </div>
          ))}</div> :
          view === "day" ? <div className="event-list">{events.map(renderEvent)}</div> :
          <div className="agenda-list">{visibleDays.map((day) => <section key={day}>
            <h3>{dateFromKey(day).toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" })}</h3>
            <div className="event-list">{(groupedEvents.get(day) ?? []).map(renderEvent)}</div>
          </section>)}</div>}
        </section>
      </section>
      <p className="footer-note">Google Calendar aggregation is read-only. Calendar visibility is saved for this workspace.</p>
    </main>
  );
}
