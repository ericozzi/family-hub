"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import MarkdownMiniApp from "./markdown-mini-app";
import SecretSantaMiniApp from "./secret-santa-mini-app";
import { dateFromKey, defaultDailyReportDateKey, localDateKey, rangeFor, tomorrowDateKey } from "./date-utils";
import { DEFAULT_THEME_ID, getTheme, THEMES, type ThemeDefinition } from "./themes";

type UserRole = "admin" | "user";

type TaskRecurrence = "once" | "daily" | "weekdays" | "weekends" | "custom";
type TaskRotation = "none" | "daily" | "weekly";
type TaskStatusFilter = "all" | "incomplete" | "completed";
const DUE_BY_ORDER = ["anytime", "morning", "noon", "afternoon", "dinner", "bedtime"] as const;
const DUE_BY_LABELS: Record<string, string> = {
  anytime: "Anytime", morning: "Morning", noon: "Noon", afternoon: "Afternoon", dinner: "Dinner", bedtime: "Bedtime"
};
const WEATHER_TIMEZONE_FALLBACKS: Record<string, { label: string; latitude: number; longitude: number }> = {
  "America/Chicago": { label: "Central Time", latitude: 41.8781, longitude: -87.6298 },
  "America/Denver": { label: "Mountain Time", latitude: 39.7392, longitude: -104.9903 },
  "America/Los_Angeles": { label: "Pacific Time", latitude: 34.0522, longitude: -118.2437 },
  "America/New_York": { label: "Eastern Time", latitude: 40.7128, longitude: -74.006 },
  "America/Phoenix": { label: "Arizona Time", latitude: 33.4484, longitude: -112.074 },
  "America/Anchorage": { label: "Alaska Time", latitude: 61.2181, longitude: -149.9003 },
  "Pacific/Honolulu": { label: "Hawaii Time", latitude: 21.3069, longitude: -157.8583 },
  "Europe/London": { label: "UK time", latitude: 51.5074, longitude: -0.1278 },
  "Europe/Paris": { label: "Central European time", latitude: 48.8566, longitude: 2.3522 },
  "Asia/Tokyo": { label: "Japan time", latitude: 35.6762, longitude: 139.6503 },
  "Australia/Sydney": { label: "Eastern Australia time", latitude: -33.8688, longitude: 151.2093 }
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
type DiscoveredApp = { id: string; name: string; url: string; icon: string; order: number };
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

export default function Dashboard({ role, previewMode = false, previewUserId }: {
  role: UserRole; previewMode?: boolean; previewUserId?: string;
}) {
  const router = useRouter();
  const [date, setDate] = useState(localDateKey(new Date()));
  const [showOtherUserTasks, setShowOtherUserTasks] = useState(role === "admin");
  const [taskStatusFilter, setTaskStatusFilter] = useState<TaskStatusFilter>("all");
  const [showTaskFilters, setShowTaskFilters] = useState(false);
  const taskFilterRef = useRef<HTMLDivElement>(null);
  const [collapsedTaskGroups, setCollapsedTaskGroups] = useState<Set<string>>(new Set());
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
  const [showReportDialog, setShowReportDialog] = useState(false);
  const [reportStartDate, setReportStartDate] = useState(date);
  const [reportDayCount, setReportDayCount] = useState("1");
  const [showTaskForm, setShowTaskForm] = useState(false);
  const [reassigningTask, setReassigningTask] = useState<TaskItem | null>(null);
  const [message, setMessage] = useState("");
  const [weather, setWeather] = useState<Weather | null>(null);
  const [weatherStatus, setWeatherStatus] = useState("Finding your location...");
  const [showWeather, setShowWeather] = useState(false);
  const [syncingCalendars, setSyncingCalendars] = useState(false);
  const [showAppLauncher, setShowAppLauncher] = useState(false);
  const [discoveredApps, setDiscoveredApps] = useState<DiscoveredApp[]>([]);
  const [showAdmin, setShowAdmin] = useState(false);
  const [showSecretSanta, setShowSecretSanta] = useState(false);
  const [themeId, setThemeId] = useState(DEFAULT_THEME_ID);
  const taskRequestId = useRef(0);
  const activeTheme: ThemeDefinition = getTheme(themeId);

  function appIcon(icon: string) {
    return /^https?:\/\//.test(icon)
      ? <img src={icon} alt="" />
      : <span className="material-symbols-rounded" aria-hidden="true">{icon}</span>;
  }

  const range = rangeFor(date);
  const formattedDate = useMemo(
    () => dateFromKey(date).toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" }),
    [date]
  );
  const formattedWeekday = useMemo(
    () => dateFromKey(date).toLocaleDateString(undefined, { weekday: "long" }),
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

  async function loadApps() {
    const response = await fetch("/api/apps", { cache: "no-store" });
    if (response.ok) setDiscoveredApps((await response.json()).apps);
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

  async function loadWeather(latitude: number, longitude: number) {
    setWeatherStatus("Loading local weather...");
    const params = new URLSearchParams({
      latitude: String(latitude),
      longitude: String(longitude)
    });
    try {
      const response = await fetch(`/api/weather?${params}`, { cache: "no-store" });
      const result = await response.json();
      if (!response.ok) {
        setWeatherStatus(result.error ?? "Unable to load weather.");
        return;
      }
      setWeather(result);
      setWeatherStatus("");
    } catch {
      setWeatherStatus("Unable to reach the weather service. Try again.");
    }
  }

  function loadTimezoneFallback() {
    const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const fallback = WEATHER_TIMEZONE_FALLBACKS[timezone];
    if (!fallback) {
      setWeatherStatus("Unable to determine your location. Try again.");
      return;
    }
    setWeatherStatus(`Using approximate weather for ${fallback.label}...`);
    void loadWeather(fallback.latitude, fallback.longitude);
  }

  function refreshWeather() {
    if (!navigator.geolocation) {
      loadTimezoneFallback();
      return;
    }
    setWeatherStatus("Finding your location...");
    const requestLocation = (retrying: boolean) => {
      navigator.geolocation.getCurrentPosition(
        (position) => void loadWeather(position.coords.latitude, position.coords.longitude),
        (error) => {
          if (error.code === error.TIMEOUT && !retrying) {
            setWeatherStatus("Still finding your location...");
            requestLocation(true);
            return;
          }
          if (error.code === error.PERMISSION_DENIED) {
            setWeatherStatus("Allow location access for this site, then try again.");
            return;
          }
          loadTimezoneFallback();
        },
        { enableHighAccuracy: retrying, timeout: retrying ? 30_000 : 15_000, maximumAge: 900_000 }
      );
    };
    requestLocation(false);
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

  useEffect(() => {
    void Promise.all([loadEvents(), loadCalendars(), loadTasks()]);
  }, [date]);

  useEffect(() => {
    void loadApps();
    refreshWeather();
  }, []);

  useEffect(() => {
    const storedTheme = window.localStorage.getItem("family-hub-theme");
    setThemeId(storedTheme === "dark" ? "midnight" : getTheme(storedTheme ?? DEFAULT_THEME_ID).id);
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    root.dataset.familyTheme = activeTheme.id;
    root.dataset.theme = activeTheme.mode;
    Object.entries(activeTheme.vars).forEach(([name, value]) => root.style.setProperty(name, value));
    window.localStorage.setItem("family-hub-theme", activeTheme.id);
  }, [activeTheme]);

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
    if (!showTaskFilters) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setShowTaskFilters(false);
    };
    const closeWhenOutside = (event: PointerEvent | FocusEvent) => {
      if (taskFilterRef.current && !taskFilterRef.current.contains(event.target as Node)) {
        setShowTaskFilters(false);
      }
    };
    document.addEventListener("keydown", closeOnEscape);
    document.addEventListener("pointerdown", closeWhenOutside);
    document.addEventListener("focusin", closeWhenOutside);
    return () => {
      document.removeEventListener("keydown", closeOnEscape);
      document.removeEventListener("pointerdown", closeWhenOutside);
      document.removeEventListener("focusin", closeWhenOutside);
    };
  }, [showTaskFilters]);

  useEffect(() => {
    if (!showReportDialog) return;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setShowReportDialog(false);
    };
    document.addEventListener("keydown", closeOnEscape);
    return () => document.removeEventListener("keydown", closeOnEscape);
  }, [showReportDialog]);

  useEffect(() => {
    if (!showTaskForm && !showCalendars) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setShowTaskForm(false);
      setShowCalendars(false);
    };
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("keydown", closeOnEscape);
      document.body.style.overflow = previousOverflow;
    };
  }, [showCalendars, showTaskForm]);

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
  }, [date]);

  function moveDate(amount: number) {
    const next = dateFromKey(date);
    next.setDate(next.getDate() + amount);
    setDate(localDateKey(next));
  }

  async function openDailyReports() {
    const dayCount = Math.min(31, Math.max(1, Number.parseInt(reportDayCount, 10) || 1));
    const startDate = reportStartDate || date;
    const reportWindow = window.open("about:blank", "_blank");
    if (!reportWindow) {
      setMessage("Your browser blocked the report tab. Allow pop-ups for Family Hub and try again.");
      return;
    }
    setShowReportDialog(false);
    reportWindow.document.title = "Opening Daily PDF...";
    try {
      const reportUrl = `/api/reports/daily.pdf?date=${encodeURIComponent(startDate)}&days=${dayCount}`;
      const response = await fetch(reportUrl, { credentials: "include", cache: "no-store" });
      if (!response.ok) throw new Error("Unable to generate the daily report.");
      const blobUrl = URL.createObjectURL(await response.blob());
      reportWindow.location.href = blobUrl;
      window.setTimeout(() => URL.revokeObjectURL(blobUrl), 5 * 60 * 1000);
    } catch {
      reportWindow.close();
      setMessage("Unable to open the daily report. Please try again.");
    }
  }

  function renderEvent(event: EventItem) {
    return <article className="event" key={event.id} style={{ borderLeftColor: event.color ?? "#2563eb" }}>
      <div className="event-time">{event.allDay ? "All day" : `${new Date(event.startsAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })} - ${new Date(event.endsAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`}</div>
      <div className="event-content">
        <div className="event-title-row">
          <h3 title={event.title}>{event.title}</h3>
          <span className="event-calendar-chip" title={event.calendarName}>{event.calendarName}</span>
        </div>
        {event.location && <p className="muted">{event.location}</p>}
      </div>
    </article>;
  }

  const visibleTasks = useMemo(() => {
    const filteredTasks = tasks.filter((task) => taskStatusFilter === "all"
      || (taskStatusFilter === "completed" ? task.status === "completed" : task.status !== "completed"));
    return filteredTasks
      .filter((task) => {
        const ownerId = task.assignees.find((person) => !person.isSignup)?.id;
        return showOtherUserTasks || !ownerId || ownerId === currentUserId;
      })
      .sort((left, right) => {
        const leftDue = left.dueBy ?? "anytime";
        const rightDue = right.dueBy ?? "anytime";
        const leftPreset = DUE_BY_ORDER.indexOf(leftDue as typeof DUE_BY_ORDER[number]);
        const rightPreset = DUE_BY_ORDER.indexOf(rightDue as typeof DUE_BY_ORDER[number]);
        const leftOrder = leftPreset >= 0 ? leftPreset : isDueByDate(leftDue) ? DUE_BY_ORDER.length : DUE_BY_ORDER.length - 1;
        const rightOrder = rightPreset >= 0 ? rightPreset : isDueByDate(rightDue) ? DUE_BY_ORDER.length : DUE_BY_ORDER.length - 1;
        return leftOrder - rightOrder
          || (isDueByDate(leftDue) && isDueByDate(rightDue) ? leftDue.localeCompare(rightDue) : 0)
          || left.title.localeCompare(right.title);
      });
  }, [currentUserId, showOtherUserTasks, taskStatusFilter, tasks]);

  const taskGroups = useMemo(() => {
    const groups = new Map<string, { id: string; label: string; tasks: TaskItem[] }>();
    for (const task of visibleTasks) {
      const owner = task.assignees.find((person) => !person.isSignup);
      const id = owner?.id ?? "unassigned";
      const group = groups.get(id) ?? { id, label: owner?.name ?? "Unassigned", tasks: [] };
      group.tasks.push(task);
      groups.set(id, group);
    }
    return [...groups.values()].sort((left, right) => {
      if (left.id === "unassigned") return 1;
      if (right.id === "unassigned") return -1;
      return left.label.localeCompare(right.label);
    });
  }, [visibleTasks]);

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
    const owner = task.assignees.find((person) => !person.isSignup);
    const hasAssignedOwner = Boolean(owner);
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
      <div className="task-item-main">
        <div className="task-title-row">
          <strong title={task.title}>{task.title}</strong>
          {task.dueBy && <span className="task-due-chip">{dueByLabel(task.dueBy)}</span>}
        </div>
        {signupNames ? <p className="muted">{signupNames}</p> : !hasAssignedOwner && <p className="muted">No one signed up</p>}
        {task.rewardCents !== null && <p className="muted">${(task.rewardCents / 100).toFixed(2)} reward</p>}
      </div>
      <span className="material-symbols-rounded task-open-icon" aria-hidden="true">chevron_right</span>
    </article>;
  }

  return (
    <main id="page-top" className="app-shell">
      <nav className="primary-nav" aria-label="Primary navigation">
        <a className="primary-nav-brand" href="#page-top" aria-label="Family Hub home">
          <span className="material-symbols-rounded" aria-hidden="true">home</span>
          <span>Family Hub</span>
        </a>
        <a href="#shared-notes" className="primary-nav-item">
          <span className="material-symbols-rounded" aria-hidden="true">notes</span>
          <span>Notes App</span>
        </a>
        <a href="#tasks" className="primary-nav-item">
          <span className="material-symbols-rounded" aria-hidden="true">checklist</span>
          <span>Tasks</span>
        </a>
        <a href="#calendar" className="primary-nav-item">
          <span className="material-symbols-rounded" aria-hidden="true">calendar_month</span>
          <span>Calendar</span>
        </a>
        <button type="button" className="primary-nav-item primary-nav-more" onClick={() => setShowAppLauncher(true)}>
          <span className="material-symbols-rounded" aria-hidden="true">apps</span>
          <span>More</span>
        </button>
      </nav>
      <header className="topbar">
        <div><p className="eyebrow">Family Hub</p></div>
        <div className="actions">
          <button
            type="button"
            className="weather-summary"
            aria-expanded={showWeather}
            aria-controls="weather-dialog"
            aria-label={weather ? `Weather: ${Math.round(weather.current.temperature)} degrees, ${weather.current.description}` : "Show local weather"}
            onClick={() => {
              setShowWeather(true);
              if (!weather) refreshWeather();
            }}
          >
            <span className="material-symbols-rounded" aria-hidden="true">partly_cloudy_day</span>
            <span>{weather ? `${Math.round(weather.current.temperature)}°` : "Weather"}</span>
            {weather && <small>{weather.current.description}</small>}
          </button>
          <label className="theme-picker">
            <span className="sr-only">Choose visual theme</span>
            <select aria-label="Choose visual theme" value={themeId} onChange={(event) => setThemeId(event.target.value)}>
              {["General", "Seasonal", "Holiday", "Occasion"].map((category) => (
                <optgroup label={category} key={category}>
                  {THEMES.filter((theme) => theme.category === category).map((theme) => <option value={theme.id} key={theme.id}>{theme.label}</option>)}
                </optgroup>
              ))}
            </select>
          </label>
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
          <section className="app-launcher-panel">
            <button type="button" className="app-launcher-close" aria-label="Close app launcher" title="Close" onClick={() => setShowAppLauncher(false)}>
              <span className="material-symbols-rounded" aria-hidden="true">close</span>
            </button>
            <div className="app-launcher-grid">
              <button type="button" className="app-launcher-item" onClick={() => {
                setShowAppLauncher(false);
                setShowSecretSanta(true);
              }}>
                <span className="app-launcher-icon secret-santa-icon"><img src="/secret-santa.png" alt="" /></span>
                <span>Secret Santa</span>
              </button>
              {discoveredApps.map((app) => <a
                className="app-launcher-item"
                href={app.url}
                key={app.id}
                target={app.url.startsWith("/") ? undefined : "_blank"}
                rel={app.url.startsWith("/") ? undefined : "noreferrer"}
                onClick={() => setShowAppLauncher(false)}
              >
                <span className="app-launcher-icon">{appIcon(app.icon)}</span>
                <span>{app.name}</span>
              </a>)}
              {role === "admin" && <button type="button" className="app-launcher-item" onClick={() => {
                setShowAppLauncher(false);
                setShowAdmin(true);
              }}>
                <span className="app-launcher-icon admin-app-icon">{appIcon("admin_panel_settings")}</span>
                <span>Admin</span>
              </button>}
            </div>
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
              <a className="button secondary" href="/dashboard/rewards">
                <span className="material-symbols-rounded" aria-hidden="true">payments</span>
                Task rewards report
              </a>
              <a className="button secondary" href="/dashboard/users">
                <span className="material-symbols-rounded" aria-hidden="true">group</span>
                Manage users
              </a>
              <button type="button" className="secondary" onClick={() => void syncGoogle()} disabled={syncingCalendars}>
                <span className="material-symbols-rounded" aria-hidden="true">sync</span>
                {syncingCalendars ? "Syncing calendars..." : "Sync calendar events"}
              </button>
              <button type="button" className="secondary" onClick={() => {
                setShowAdmin(false);
                setShowCalendars(true);
              }}>
                <span className="material-symbols-rounded" aria-hidden="true">tune</span>
                Manage visible calendars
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
      {showReportDialog && <div className="mini-app-overlay daily-report-overlay" onMouseDown={() => setShowReportDialog(false)}>
        <div className="mini-app-dialog daily-report-dialog" role="dialog" aria-modal="true" aria-labelledby="daily-report-dialog-title" onMouseDown={(event) => event.stopPropagation()}>
          <section className="card">
            <div className="section-heading">
              <div><p className="eyebrow">Daily PDF</p><h2 id="daily-report-dialog-title">Choose report dates</h2></div>
              <button autoFocus type="button" className="secondary icon-button" aria-label="Close daily report options" title="Close" onClick={() => setShowReportDialog(false)}>
                <span className="material-symbols-rounded" aria-hidden="true">close</span>
              </button>
            </div>
            <div className="daily-report-quick-actions">
              <button type="button" className="secondary" onClick={() => { setReportStartDate(localDateKey(new Date())); setReportDayCount("1"); }}>Today</button>
              <button type="button" className="secondary" onClick={() => { setReportStartDate(tomorrowDateKey()); setReportDayCount("1"); }}>Tomorrow</button>
              <button type="button" className="secondary" onClick={() => {
                const tomorrow = dateFromKey(date);
                tomorrow.setDate(tomorrow.getDate() + 1);
                setReportStartDate(localDateKey(tomorrow));
                setReportDayCount("7");
              }}>Upcoming 7 days</button>
            </div>
            <div className="daily-report-range">
              <label>Start date<input className="daily-report-start-date" type="date" value={reportStartDate} onChange={(event) => setReportStartDate(event.target.value)} /></label>
              <label>Consecutive days<input type="number" min="1" max="31" value={reportDayCount} onChange={(event) => setReportDayCount(event.target.value)} /></label>
            </div>
            <div className="daily-report-actions">
              <button type="button" className="secondary" onClick={() => setShowReportDialog(false)}>Cancel</button>
              <button type="button" onClick={() => void openDailyReports()}>Open PDF</button>
            </div>
          </section>
        </div>
      </div>}
      {message && <p className="notice">{message}</p>}
      <MarkdownMiniApp id="shared-notes" role={role} />
      <section className="schedule-section schedule-controls" id="today">
          <div className="toolbar">
            <button className="secondary icon-button" aria-label="Go to today" title="Today" onClick={() => setDate(localDateKey(new Date()))}><span className="material-symbols-rounded" aria-hidden="true">today</span></button>
            <button className="secondary icon-button" aria-label="Previous period" title="Previous period" onClick={() => moveDate(-1)}><span className="material-symbols-rounded" aria-hidden="true">chevron_left</span></button>
            <button className="secondary icon-button" aria-label="Next period" title="Next period" onClick={() => moveDate(1)}><span className="material-symbols-rounded" aria-hidden="true">chevron_right</span></button>
            <label className="date-picker-control">
              <span className="date-picker-weekday">{formattedWeekday}</span>
              <input
                aria-label={`Select date, ${formattedDate}`}
                type="date"
                value={date}
                onChange={(event) => setDate(event.target.value)}
              />
            </label>
            <button
              className="button secondary daily-report-trigger"
              type="button"
              onClick={() => {
                setReportStartDate(defaultDailyReportDateKey(date));
                setReportDayCount("1");
                setShowReportDialog(true);
              }}
              title="Open the daily report in a new tab"
            >
              <span className="material-symbols-rounded" aria-hidden="true">picture_as_pdf</span>
              Daily PDF
            </button>
          </div>
        </section>
        <section className="schedule-section task-card" id="tasks">
        <div className="section-heading">
          <div><p className="eyebrow">Household tasks</p><p className="muted">Daily, weekly, and rotating assignments for {formattedDate}.</p></div>
          <div className="actions">
            <div className="task-filter-dropdown" ref={taskFilterRef}>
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
        {showTaskForm && <div className="drawer-overlay" onMouseDown={() => setShowTaskForm(false)}>
          <aside className="drawer-panel task-form-drawer" role="dialog" aria-modal="true" aria-labelledby="task-form-drawer-title" onMouseDown={(event) => event.stopPropagation()}>
          <div className="drawer-header">
            <div><p className="eyebrow">Tasks</p><h2 id="task-form-drawer-title">{editingTask ? "Edit task" : "Add task"}</h2></div>
            <button autoFocus type="button" className="secondary icon-button" aria-label="Close task form" title="Close" onClick={() => {
              resetTaskForm();
              setShowTaskForm(false);
            }}>
              <span className="material-symbols-rounded" aria-hidden="true">close</span>
            </button>
          </div>
          <form className="task-form" onSubmit={createTask}>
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
          </form>
          </aside>
        </div>}
        <MarkdownMiniApp
          role={role}
          endpoint="/api/task-notes"
          title="Task notes"
          hideHeader
          className="task-notes-markdown card"
          emptyMessage="No task notes have been added yet."
        />
        {taskGroups.length === 0 ? <p className="empty">No jobs assigned for this day.</p> :
          <div className="task-owner-groups" role="list" aria-label="Household tasks grouped by owner">
            {taskGroups.map((group) => <section className="task-owner-group" key={group.id} role="listitem">
              <button
                type="button"
                className="task-owner-heading"
                aria-expanded={!collapsedTaskGroups.has(group.id)}
                aria-controls={`task-group-${group.id}`}
                onClick={(event) => {
                  if (event.detail > 0) event.currentTarget.blur();
                  setCollapsedTaskGroups((current) => {
                    const next = new Set(current);
                    if (next.has(group.id)) next.delete(group.id);
                    else next.add(group.id);
                    return next;
                  });
                }}
              >
                <span className={`task-owner-avatar${group.id === "unassigned" ? " unassigned" : ""}`} aria-hidden="true">
                  {group.id === "unassigned" ? "—" : group.label.split(/\s+/).map((part) => part[0]).join("").slice(0, 2).toUpperCase()}
                </span>
                <h3>{group.label}</h3>
                <span className="task-owner-count">({group.tasks.filter((task) => task.status === "completed").length}/{group.tasks.length})</span>
                <span className="material-symbols-rounded task-owner-toggle" aria-hidden="true">
                  {collapsedTaskGroups.has(group.id) ? "expand_more" : "expand_less"}
                </span>
              </button>
              {!collapsedTaskGroups.has(group.id) && <div id={`task-group-${group.id}`} className="task-list" role="list" aria-label={`${group.label} tasks`}>
                  {group.tasks.map((task) => <div role="listitem" key={task.id}>{renderTask(task)}</div>)}
                </div>}
            </section>)}
          </div>}
        </section>
        <section className="schedule-section calendar-card" id="calendar">
        <div className="section-heading calendar-heading">
          <div><p className="eyebrow">Calendar</p><span className="muted">{events.length} events</span></div>
          <div className="actions">
            {calendars.length === 0 && <a className="button secondary" href="/api/google/connect">Connect Google Calendar</a>}
          </div>
        </div>
        {showCalendars && <div className="drawer-overlay" onMouseDown={() => setShowCalendars(false)}>
          <aside className="drawer-panel calendar-settings" role="dialog" aria-modal="true" aria-labelledby="calendar-settings-title" onMouseDown={(event) => event.stopPropagation()}>
          <div className="section-heading">
            <div><p className="eyebrow">Calendar</p><h2 id="calendar-settings-title">Visible calendars</h2><p className="muted">Choose which synchronized calendars appear in the shared schedule.</p></div>
            <button autoFocus type="button" className="secondary icon-button" aria-label="Close calendar settings" title="Close" onClick={() => setShowCalendars(false)}>
              <span className="material-symbols-rounded" aria-hidden="true">close</span>
            </button>
          </div>
          <p className="muted calendar-enabled-count">{calendars.filter((calendar) => calendar.visible).length} of {calendars.length} enabled</p>
          {calendars.length === 0 ? <p className="empty">No calendars have been synchronized yet.</p> :
            <div className="calendar-list">{calendars.map((calendar) => (
              <label className="calendar-option" key={calendar.id}>
                <input type="checkbox" checked={calendar.visible} onChange={() => void toggleCalendar(calendar)} />
                <span className="calendar-swatch" style={{ backgroundColor: calendar.color ?? "#2563eb" }} />
                <span><strong>{calendar.name}</strong><small>{calendar.accountEmail ?? "Google Calendar"}</small></span>
              </label>
            ))}</div>}
          </aside>
        </div>}
        {events.length === 0 ? <p className="empty">No events on this day. {calendars.length === 0 ? "Connect Google Calendar to get started." : "Enable a calendar or try another date."}</p> :
          <div className="event-list">{events.map(renderEvent)}</div>}
        </section>
      <p className="footer-note">Google Calendar aggregation is read-only. Calendar visibility is saved for this workspace.</p>
    </main>
  );
}
