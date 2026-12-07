"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import MarkdownMiniApp from "./markdown-mini-app";
import SecretSantaMiniApp from "./secret-santa-mini-app";

type UserRole = "admin" | "user";

type ViewMode = "day" | "week" | "month" | "agenda";
type TaskRecurrence = "once" | "daily" | "weekdays" | "weekends" | "custom";
type TaskRotation = "none" | "daily" | "weekly";
type TaskStatusFilter = "all" | "incomplete" | "completed";
const DUE_BY_ORDER = ["anytime", "morning", "noon", "afternoon", "dinner", "bedtime"] as const;
const DUE_BY_LABELS: Record<string, string> = {
  anytime: "Anytime", morning: "Morning", noon: "Noon", afternoon: "Afternoon", dinner: "Dinner", bedtime: "Bedtime"
};
const isDueByDate = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value);
const dueByLabel = (value: string | null) => value && isDueByDate(value)
  ? `Date: ${new Date(`${value}T00:00:00`).toLocaleDateString()}`
  : DUE_BY_LABELS[value ?? "anytime"] ?? value;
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
  dueBy: string | null;
  scheduleType: string;
  weekdays: number[];
  assignedPersonIds: string[];
  rotateOn: number | null;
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

export default function Dashboard({ role, previewMode = false, previewUserId }: {
  role: UserRole; previewMode?: boolean; previewUserId?: string;
}) {
  const router = useRouter();
  const [date, setDate] = useState(localDateKey(new Date()));
  const [view, setView] = useState<ViewMode>("day");
  const [collapsedAssigneeGroups, setCollapsedAssigneeGroups] = useState<string[]>([]);
  const [showOtherUserTasks, setShowOtherUserTasks] = useState(role === "admin");
  const [taskStatusFilter, setTaskStatusFilter] = useState<TaskStatusFilter>("all");
  const [showTaskFilters, setShowTaskFilters] = useState(false);
  const [events, setEvents] = useState<EventItem[]>([]);
  const [tasks, setTasks] = useState<TaskItem[]>([]);
  const [currentUserId, setCurrentUserId] = useState<string | null>(null);
  const [taskTitle, setTaskTitle] = useState("");
  const [taskDescription, setTaskDescription] = useState("");
  const [taskRecurrence, setTaskRecurrence] = useState<TaskRecurrence>("once");
  const [taskCustomWeekdays, setTaskCustomWeekdays] = useState<number[]>([1, 2, 3, 4, 5]);
  const [showCustomRecurrence, setShowCustomRecurrence] = useState(false);
  const [taskDueBy, setTaskDueBy] = useState("anytime");
  const [taskDueByDate, setTaskDueByDate] = useState("");
  const [taskRotation, setTaskRotation] = useState<TaskRotation>("none");
  const [taskRotateOn, setTaskRotateOn] = useState("1");
  const [editingTask, setEditingTask] = useState<TaskItem | null>(null);
  const [taskOwnerId, setTaskOwnerId] = useState("");
  const [taskRotationIds, setTaskRotationIds] = useState<string[]>([]);
  const [taskReward, setTaskReward] = useState("");
  const [taskRequiredPeople, setTaskRequiredPeople] = useState("1");
  const [people, setPeople] = useState<Person[]>([]);
  const [calendars, setCalendars] = useState<CalendarSource[]>([]);
  const [showCalendars, setShowCalendars] = useState(false);
  const [showTaskForm, setShowTaskForm] = useState(false);
  const [reassigningTask, setReassigningTask] = useState<TaskItem | null>(null);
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
  const taskRequestId = useRef(0);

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
    const requestId = ++taskRequestId.current;
    const previewQuery = previewMode && previewUserId ? `&previewUserId=${encodeURIComponent(previewUserId)}` : "";
    const response = await fetch(`/api/tasks?from=${range.from}&to=${range.to}${previewQuery}`, { cache: "no-store" });
    if (response.ok && requestId === taskRequestId.current) {
      const result = await response.json();
      setTasks(result.tasks);
      setPeople(result.people);
      setCurrentUserId(result.currentUserId);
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

  function resetTaskForm() {
    setTaskTitle("");
    setTaskDescription("");
    setTaskRecurrence("once");
    setTaskDueBy("anytime");
    setTaskDueByDate("");
    setTaskRotation("none");
    setTaskRotateOn("1");
    setTaskCustomWeekdays([1, 2, 3, 4, 5]);
    setTaskRotationIds([]);
    setTaskOwnerId("");
    setTaskReward("");
    setTaskRequiredPeople("1");
    setEditingTask(null);
  }

  function editTask(task: TaskItem) {
    const weekdays = task.weekdays ?? [];
    const recurrence: TaskRecurrence = task.scheduleType === "once" ? "once"
      : task.scheduleType === "daily" ? "daily"
        : weekdays.length === 2 && weekdays.includes(0) && weekdays.includes(6) ? "weekends"
          : weekdays.length === 5 && [1, 2, 3, 4, 5].every((day) => weekdays.includes(day)) ? "weekdays" : "custom";
    setEditingTask(task);
    setTaskTitle(task.title);
    setTaskDescription(task.description ?? "");
    setTaskRecurrence(recurrence);
    setTaskCustomWeekdays(weekdays.length ? weekdays : [1, 2, 3, 4, 5]);
    setTaskDueBy(task.dueBy && isDueByDate(task.dueBy) ? "date" : task.dueBy ?? "anytime");
    setTaskDueByDate(task.dueBy && isDueByDate(task.dueBy) ? task.dueBy : "");
    setTaskRotation(task.scheduleType === "weekly_rotation" ? "weekly" : task.scheduleType === "daily" ? "daily" : "none");
    setTaskRotateOn(String(task.rotateOn ?? 1));
    setTaskOwnerId(task.assignedPersonIds?.[0] ?? "");
    setTaskRotationIds(task.assignedPersonIds?.slice(1) ?? []);
    setTaskReward(task.rewardCents === null ? "" : (task.rewardCents / 100).toFixed(2));
    setTaskRequiredPeople(String(task.requiredPeople));
    setShowTaskForm(true);
  }

  async function createTask(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (taskRecurrence === "custom" && taskCustomWeekdays.length === 0) {
      setMessage("Choose at least one day for custom recurrence.");
      return;
    }
    const weekdays = taskRecurrence === "weekdays" ? [1, 2, 3, 4, 5]
      : taskRecurrence === "weekends" ? [0, 6]
        : taskRecurrence === "custom" ? taskCustomWeekdays : [];
    const scheduleType = taskRotation === "daily" ? "daily"
      : taskRecurrence === "once" ? "once"
        : taskRotation === "weekly" ? "weekly_rotation"
          : taskRecurrence === "daily" ? "daily" : "weekly";
    const scheduleWeekdays = taskRotation === "daily" || taskRotation === "weekly" && taskRecurrence === "daily"
      ? [0, 1, 2, 3, 4, 5, 6] : weekdays;
    const response = await fetch(editingTask ? `/api/tasks/${editingTask.id}` : "/api/tasks", {
      method: editingTask ? "PATCH" : "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        title: taskTitle,
        description: taskDescription,
        scheduleType,
        dueDate: date,
        weekdays: scheduleWeekdays,
        dueBy: taskDueBy === "date" ? taskDueByDate || null : taskDueBy === "anytime" ? null : taskDueBy,
        rotateOn: taskRotation === "weekly" ? Number(taskRotateOn) : null,
        ownerId: taskOwnerId || null,
        rotationIds: taskRotation === "none" ? [] : taskRotationIds,
        rewardCents: taskReward ? Math.round(Number(taskReward) * 100) : null,
        requiredPeople: Number(taskRequiredPeople)
      })
    });
    if (!response.ok) {
      setMessage((await response.json()).error ?? "Unable to create task.");
      return;
    }
    resetTaskForm();
    setShowTaskForm(false);
    setMessage(editingTask ? "Task updated." : "Task added.");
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
    setReassigningTask(null);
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

  const assigneeTaskGroups = useMemo(() => {
    const groups = [
      { id: "unassigned", label: "Unassigned", tasks: [] as TaskItem[] },
      ...people.map((person) => ({ id: person.id, label: person.name, tasks: [] as TaskItem[] }))
    ];
    const groupsById = new Map(groups.map((group) => [group.id, group]));
    const filteredTasks = tasks.filter((task) => taskStatusFilter === "all"
      || (taskStatusFilter === "completed" ? task.status === "completed" : task.status !== "completed"));
    for (const task of filteredTasks) {
      const ownerId = task.assignees.find((person) => !person.isSignup)?.id ?? "unassigned";
      (groupsById.get(ownerId) ?? groups[0]).tasks.push(task);
    }
    return groups
      .map((group) => ({
        ...group,
        tasks: [...group.tasks].sort((left, right) => {
          const dueByDifference = DUE_BY_ORDER.indexOf((left.dueBy ?? "anytime") as typeof DUE_BY_ORDER[number])
            - DUE_BY_ORDER.indexOf((right.dueBy ?? "anytime") as typeof DUE_BY_ORDER[number]);
          return dueByDifference || left.title.localeCompare(right.title);
        })
      }))
      .filter((group) => showOtherUserTasks || group.id === "unassigned" || group.id === currentUserId)
      .filter((group) => group.tasks.length > 0);
  }, [currentUserId, people, showOtherUserTasks, taskStatusFilter, tasks]);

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
    const signupNames = task.assignees.filter((person) => person.isSignup).map((person) => person.name).join(", ");
    const hasAssignedOwner = task.assignees.some((person) => !person.isSignup);
    const assignedToCurrentUser = currentUserId !== null
      && task.assignees.some((person) => !person.isSignup && person.id === currentUserId);
    const assignedToOtherUser = hasAssignedOwner && !assignedToCurrentUser;
    const canChangeStatus = assignedToCurrentUser || (role === "admin" && assignedToOtherUser);
    return <article className={`task-item ${task.status}${canChangeStatus || assignedToOtherUser ? " task-item-assigned" : ""}`} key={task.id} role="link" tabIndex={0}
      aria-label={`Open task details for ${task.title}`}
      onClick={() => router.push(`/dashboard/tasks/${task.id}${previewMode ? `?preview=1${previewUserId ? `&previewUserId=${encodeURIComponent(previewUserId)}` : ""}` : ""}`)}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          router.push(`/dashboard/tasks/${task.id}${previewMode ? `?preview=1${previewUserId ? `&previewUserId=${encodeURIComponent(previewUserId)}` : ""}` : ""}`);
        }
      }}>
      {canChangeStatus && <input
        className="task-complete-checkbox"
        type="checkbox"
        checked={task.status === "completed"}
        disabled={previewMode || task.status === "skipped"}
        aria-label={`${task.status === "completed" ? "Mark incomplete" : "Mark complete"} ${task.title}`}
        onClick={(event) => event.stopPropagation()}
        onChange={(event) => {
          if (!previewMode && canChangeStatus) void updateTask(task, event.target.checked ? "completed" : "pending");
        }}
      />}
      {!canChangeStatus && assignedToOtherUser && <input
        className="task-complete-checkbox task-complete-checkbox-readonly"
        type="checkbox"
        checked={task.status === "completed"}
        disabled
        aria-label={`${task.status === "completed" ? "Completed" : "Incomplete"} ${task.title}`}
        readOnly
      />}
      <div>
        <strong>{task.title}</strong>
        {signupNames ? <p className="muted">{signupNames}</p> : !hasAssignedOwner && <p className="muted">No one signed up</p>}
        <p className="muted">{task.assignees.length} of {task.requiredPeople} people{task.rewardCents !== null ? ` · $${(task.rewardCents / 100).toFixed(2)} reward` : ""}{task.dueBy ? ` · Due by ${dueByLabel(task.dueBy)}` : ""}</p>
      </div>
      <span className="material-symbols-rounded task-open-icon" aria-hidden="true">chevron_right</span>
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
              <a className="button secondary" href="/dashboard/preview" target="_blank" rel="noreferrer">
                <span className="material-symbols-rounded" aria-hidden="true">visibility</span>
                Preview as non-administrator
              </a>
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
      {reassigningTask && <div className="mini-app-overlay" onMouseDown={() => setReassigningTask(null)}>
        <div className="mini-app-dialog reassign-dialog" role="dialog" aria-modal="true" aria-label={`Reassign ${reassigningTask.title}`} onMouseDown={(event) => event.stopPropagation()}>
          <section className="card">
            <div className="section-heading">
              <div><p className="eyebrow">Task assignment</p><h2>Reassign {reassigningTask.title}</h2></div>
              <button type="button" className="secondary icon-button" aria-label="Close reassign dialog" title="Close" onClick={() => setReassigningTask(null)}>
                <span className="material-symbols-rounded" aria-hidden="true">close</span>
              </button>
            </div>
            <div className="reassign-options">
              <button type="button" className="secondary" onClick={() => void reassignTask(reassigningTask, "")}>Unassigned</button>
              {people.map((person) => <button type="button" className="secondary" key={person.id} onClick={() => void reassignTask(reassigningTask, person.id)}>{person.name}</button>)}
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
            <div className="task-filter-dropdown">
              <button type="button" className="secondary icon-button" aria-label="Task filters" title="Task filters" aria-expanded={showTaskFilters} onClick={() => setShowTaskFilters((current) => !current)}>
                <svg viewBox="0 0 24 24" height="24" width="24" aria-hidden="true"><path d="M10 18v-2h4v2h-4Zm-4-5v-2h12v2H6ZM3 8V6h18v2H3Z" fill="currentColor" /></svg>
              </button>
              {showTaskFilters && <div className="task-filter-menu" role="dialog" aria-label="Task filters">
                <label className="task-visibility-toggle">
                  <input
                    type="checkbox"
                    checked={showOtherUserTasks}
                    onChange={(event) => setShowOtherUserTasks(event.target.checked)}
                  />
                  Show other users
                </label>
                <label className="task-status-filter">
                  Status
                  <select aria-label="Filter tasks by status" value={taskStatusFilter} onChange={(event) => setTaskStatusFilter(event.target.value as TaskStatusFilter)}>
                    <option value="all">All</option>
                    <option value="incomplete">Incomplete</option>
                    <option value="completed">Completed</option>
                  </select>
                </label>
              </div>}
            </div>
            <button type="button" className="secondary icon-button create-task-button" aria-label={showTaskForm ? "Cancel task form" : "Create new task"} title={showTaskForm ? "Cancel" : "Create new task"} onClick={() => {
              if (showTaskForm) resetTaskForm();
              setShowTaskForm((current) => !current);
            }}>
              <span className="material-symbols-rounded" aria-hidden="true">{showTaskForm ? "close" : "add"}</span>
            </button>
          </div>
        </div>
        {showTaskForm && <form className="task-form" onSubmit={createTask}>
          <label className="task-form-title">
            Task name
            <input aria-label="Task name" placeholder="e.g. Take out the trash" value={taskTitle} onChange={(event) => setTaskTitle(event.target.value)} required />
          </label>
          <label className="task-form-description">
            Description <span className="muted">Markdown supported</span>
            <textarea aria-label="Task description" placeholder="Add instructions, context, or a checklist..." value={taskDescription} onChange={(event) => setTaskDescription(event.target.value)} />
          </label>
          <div className="task-form-grid">
            <label>
              Current owner
              <select aria-label="Current task owner" value={taskOwnerId} onChange={(event) => {
                setTaskOwnerId(event.target.value);
                setTaskRotationIds((current) => current.filter((id) => id !== event.target.value));
              }}>
                <option value="">Unassigned</option>
                {people.map((person) => <option value={person.id} key={person.id}>{person.name}</option>)}
              </select>
            </label>
            <label>
              Dollar value <span className="muted">(optional)</span>
              <input aria-label="Task dollar value" type="number" min="0" step="0.01" placeholder="$0.00" value={taskReward} onChange={(event) => setTaskReward(event.target.value)} />
            </label>
            <label>
              Recurrence
              <select aria-label="Task recurrence" value={taskRecurrence} onChange={(event) => {
                const value = event.target.value as TaskRecurrence;
                setTaskRecurrence(value);
                if (value === "custom") setShowCustomRecurrence(true);
              }}>
                <option value="once">Does not repeat</option>
                <option value="daily">Daily</option>
                <option value="weekdays">Weekdays</option>
                <option value="weekends">Weekends</option>
                <option value="custom">Custom...</option>
              </select>
              {taskRecurrence === "custom" && <button type="button" className="task-inline-action" onClick={() => setShowCustomRecurrence(true)}>
                {taskCustomWeekdays.length ? `Edit: ${taskCustomWeekdays.map((day) => ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][day]).join(", ")}` : "Choose days"}
              </button>}
            </label>
            <label>
              Due by
              <select aria-label="Task due by" value={taskDueBy} onChange={(event) => setTaskDueBy(event.target.value)}>
                <option value="anytime">Anytime</option>
                <option value="morning">Morning</option>
                <option value="noon">Noon</option>
                <option value="afternoon">Afternoon</option>
                <option value="dinner">Dinner</option>
                <option value="bedtime">Bedtime</option>
                <option value="date">Specific date</option>
              </select>
              {taskDueBy === "date" && <input aria-label="Task due by date" type="date" value={taskDueByDate} onChange={(event) => setTaskDueByDate(event.target.value)} required />}
            </label>
            <label>
              Rotate responsibility
              <select aria-label="Rotate responsibility" value={taskRotation} onChange={(event) => {
                const value = event.target.value as TaskRotation;
                setTaskRotation(value);
                if (value === "daily") setTaskRecurrence("daily");
              }}>
                <option value="none">Does not rotate</option>
                <option value="daily">Daily</option>
                <option value="weekly">Weekly</option>
              </select>
            </label>
            <label>
              Rotate on
              <select aria-label="Rotate on" value={taskRotateOn} onChange={(event) => setTaskRotateOn(event.target.value)} disabled={taskRotation !== "weekly"}>
                <option value="0">Sunday</option>
                <option value="1">Monday</option>
                <option value="2">Tuesday</option>
                <option value="3">Wednesday</option>
                <option value="4">Thursday</option>
                <option value="5">Friday</option>
                <option value="6">Saturday</option>
              </select>
            </label>
          </div>
          <fieldset className="task-assignment-panel">
            <legend>Rotate with</legend>
            <p className="muted">Add people in the order they should receive rotating assignments.</p>
            <div className="task-rotation-field">
              <div className="task-rotation-heading">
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
          <label className="task-form-people">
            People needed
            <input aria-label="Required people" type="number" min="1" step="1" value={taskRequiredPeople} onChange={(event) => setTaskRequiredPeople(event.target.value)} />
          </label>
          <div className="task-form-actions">
            <button type="button" className="secondary" onClick={() => {
              resetTaskForm();
              setShowTaskForm(false);
            }}>Cancel</button>
            <button className="task-form-submit"><span className="material-symbols-rounded" aria-hidden="true">check</span> {editingTask ? "Save changes" : "Add task"}</button>
          </div>
          {showCustomRecurrence && <div className="custom-recurrence-overlay" onMouseDown={() => setShowCustomRecurrence(false)}>
            <div className="custom-recurrence-dialog" role="dialog" aria-modal="true" aria-labelledby="custom-recurrence-title" onMouseDown={(event) => event.stopPropagation()}>
              <h2 id="custom-recurrence-title">Custom recurrence</h2>
              <p className="muted">Repeat on:</p>
              <div className="weekday-picker" role="group" aria-label="Custom recurrence days">
                {["S", "M", "T", "W", "T", "F", "S"].map((label, day) =>
                  <button type="button" className={taskCustomWeekdays.includes(day) ? "weekday selected" : "weekday"} aria-pressed={taskCustomWeekdays.includes(day)} key={`${label}-${day}`} onClick={() => setTaskCustomWeekdays((current) => current.includes(day) ? current.filter((value) => value !== day) : [...current, day].sort())}>{label}</button>
                )}
              </div>
              <div className="custom-recurrence-actions">
                <button type="button" className="secondary" onClick={() => setShowCustomRecurrence(false)}>Cancel</button>
                <button type="button" onClick={() => setShowCustomRecurrence(false)} disabled={taskCustomWeekdays.length === 0}>Done</button>
              </div>
            </div>
          </div>}
        </form>}
        {assigneeTaskGroups.length === 0 ? <p className="empty">No jobs assigned for this day.</p> :
          <div className="task-assignee-grid" role="list">
            {assigneeTaskGroups.map((group) => <section className="task-assignee-group" key={group.id} role="listitem">
              <div className="task-assignee-heading">
                <h3>{group.label}</h3>
                <div className="task-assignee-heading-actions">
                  <span>{group.tasks.length}</span>
                  <button type="button" className="secondary icon-button task-assignee-toggle" aria-label={`${collapsedAssigneeGroups.includes(group.id) ? "Expand" : "Collapse"} ${group.label} tasks`} aria-expanded={!collapsedAssigneeGroups.includes(group.id)} title={collapsedAssigneeGroups.includes(group.id) ? "Expand tasks" : "Collapse tasks"} onClick={() => setCollapsedAssigneeGroups((current) => current.includes(group.id) ? current.filter((id) => id !== group.id) : [...current, group.id])}>
                    <span className="material-symbols-rounded" aria-hidden="true">{collapsedAssigneeGroups.includes(group.id) ? "expand_more" : "expand_less"}</span>
                  </button>
                </div>
              </div>
              {!collapsedAssigneeGroups.includes(group.id) && <div className="task-list">{group.tasks.map(renderTask)}</div>}
            </section>)}
          </div>}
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
