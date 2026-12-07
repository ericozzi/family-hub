"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";

type UserRole = "admin" | "user";
type TaskRecurrence = "once" | "daily" | "weekdays" | "weekends" | "custom";
type TaskRotation = "none" | "daily" | "weekly";
type TaskStatus = "pending" | "completed" | "skipped";

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const DUE_BY_LABELS: Record<string, string> = {
  anytime: "Anytime",
  morning: "Morning",
  noon: "Noon",
  afternoon: "Afternoon",
  dinner: "Dinner",
  bedtime: "Bedtime"
};
const isDueByDate = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value);
const dueByLabel = (value: string | null) => value && isDueByDate(value)
  ? `Date: ${new Date(`${value}T00:00:00`).toLocaleDateString()}`
  : DUE_BY_LABELS[value ?? "anytime"] ?? value;

type TaskHistory = {
  id: string;
  action: string;
  actor: string | null;
  previousStatus: string | null;
  newStatus: string | null;
  previousAssignedPersonId: string | null;
  newAssignedPersonId: string | null;
  personId: string | null;
  createdAt: string;
};

type TaskItem = {
  id: string;
  dueDate: string;
  status: TaskStatus;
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

function recurrenceFor(task: TaskItem): TaskRecurrence {
  if (task.scheduleType === "once") return "once";
  if (task.scheduleType === "daily") return "daily";
  if (task.weekdays.length === 2 && task.weekdays.includes(0) && task.weekdays.includes(6)) return "weekends";
  if (task.weekdays.length === 5 && [1, 2, 3, 4, 5].every((day) => task.weekdays.includes(day))) return "weekdays";
  return "custom";
}

function recurrenceLabel(task: TaskItem): string {
  const recurrence = recurrenceFor(task);
  if (recurrence !== "custom") return recurrence === "once" ? "Does not repeat" : recurrence[0].toUpperCase() + recurrence.slice(1);
  return task.weekdays.map((day) => DAYS[day]).join(", ") || "Custom";
}

function assignedName(task: TaskItem): string {
  return task.assignees.find((person) => !person.isSignup)?.name ?? "Unassigned";
}

export default function TaskDetails({ taskId, role, previewMode = false, previewUserId }: {
  taskId: string; role: UserRole; previewMode?: boolean; previewUserId?: string;
}) {
  const router = useRouter();
  const [task, setTask] = useState<TaskItem | null>(null);
  const [people, setPeople] = useState<Person[]>([]);
  const [currentUserId, setCurrentUserId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [message, setMessage] = useState("");
  const [saving, setSaving] = useState(false);
  const [reassigning, setReassigning] = useState(false);
  const [taskTitle, setTaskTitle] = useState("");
  const [taskDescription, setTaskDescription] = useState("");
  const [taskDueDate, setTaskDueDate] = useState("");
  const [taskRecurrence, setTaskRecurrence] = useState<TaskRecurrence>("once");
  const [taskCustomWeekdays, setTaskCustomWeekdays] = useState<number[]>([]);
  const [taskDueBy, setTaskDueBy] = useState("anytime");
  const [taskDueByDate, setTaskDueByDate] = useState("");
  const [taskRotation, setTaskRotation] = useState<TaskRotation>("none");
  const [taskRotateOn, setTaskRotateOn] = useState("1");
  const [taskOwnerId, setTaskOwnerId] = useState("");
  const [taskRotationIds, setTaskRotationIds] = useState<string[]>([]);
  const [taskReward, setTaskReward] = useState("");
  const [taskRequiredPeople, setTaskRequiredPeople] = useState("1");

  async function loadTask() {
    setLoading(true);
    const previewQuery = previewMode && previewUserId ? `?previewUserId=${encodeURIComponent(previewUserId)}` : "";
    const response = await fetch(`/api/tasks/${taskId}${previewQuery}`, { cache: "no-store" });
    if (!response.ok) {
      setMessage((await response.json()).detail ?? "Unable to load task.");
      setLoading(false);
      return;
    }
    const result = await response.json() as { task: TaskItem; people: Person[]; currentUserId: string };
    setTask(result.task);
    setPeople(result.people);
    setCurrentUserId(result.currentUserId);
    setTaskTitle(result.task.title);
    setTaskDescription(result.task.description ?? "");
    setTaskDueDate(result.task.dueDate);
    setTaskRecurrence(recurrenceFor(result.task));
    setTaskCustomWeekdays(result.task.weekdays.length ? result.task.weekdays : [1, 2, 3, 4, 5]);
    setTaskDueBy(result.task.dueBy && isDueByDate(result.task.dueBy) ? "date" : result.task.dueBy ?? "anytime");
    setTaskDueByDate(result.task.dueBy && isDueByDate(result.task.dueBy) ? result.task.dueBy : "");
    setTaskRotation(result.task.scheduleType === "weekly_rotation" ? "weekly" : result.task.scheduleType === "daily" ? "daily" : "none");
    setTaskRotateOn(String(result.task.rotateOn ?? 1));
    setTaskOwnerId(result.task.assignedPersonIds[0] ?? "");
    setTaskRotationIds(result.task.assignedPersonIds.slice(1));
    setTaskReward(result.task.rewardCents === null ? "" : (result.task.rewardCents / 100).toFixed(2));
    setTaskRequiredPeople(String(result.task.requiredPeople));
    setLoading(false);
  }

  useEffect(() => {
    void loadTask();
  }, [previewMode, previewUserId, taskId]);

  const recurrenceDays = useMemo(() => {
    if (taskRecurrence === "weekdays") return [1, 2, 3, 4, 5];
    if (taskRecurrence === "weekends") return [0, 6];
    if (taskRecurrence === "custom") return taskCustomWeekdays;
    return [];
  }, [taskCustomWeekdays, taskRecurrence]);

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

  async function saveTask(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!task) return;
    if (taskRecurrence === "custom" && taskCustomWeekdays.length === 0) {
      setMessage("Choose at least one day for custom recurrence.");
      return;
    }
    const scheduleType = taskRotation === "daily" ? "daily"
      : taskRecurrence === "once" ? "once"
        : taskRotation === "weekly" ? "weekly_rotation"
          : taskRecurrence === "daily" ? "daily" : "weekly";
    const weekdays = taskRotation === "daily" || taskRotation === "weekly" && taskRecurrence === "daily"
      ? [0, 1, 2, 3, 4, 5, 6] : recurrenceDays;
    setSaving(true);
    const response = await fetch(`/api/tasks/${task.id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        title: taskTitle,
        description: taskDescription,
        scheduleType,
        dueDate: taskDueDate,
        weekdays,
        dueBy: taskDueBy === "date" ? taskDueByDate || null : taskDueBy === "anytime" ? null : taskDueBy,
        rotateOn: taskRotation === "weekly" ? Number(taskRotateOn) : null,
        ownerId: taskOwnerId || null,
        rotationIds: taskRotation === "none" ? [] : taskRotationIds,
        rewardCents: taskReward ? Math.round(Number(taskReward) * 100) : null,
        requiredPeople: Number(taskRequiredPeople)
      })
    });
    if (!response.ok) {
      setMessage((await response.json()).detail ?? "Unable to save task.");
      setSaving(false);
      return;
    }
    setMessage("Task updated.");
    await loadTask();
    setSaving(false);
  }

  async function updateStatus(status: TaskStatus) {
    const response = await fetch(`/api/tasks/${taskId}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ status })
    });
    if (!response.ok) {
      setMessage((await response.json()).detail ?? "Unable to update task.");
      return;
    }
    await loadTask();
  }

  async function reassign(personId: string) {
    const response = await fetch(`/api/tasks/${taskId}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ assignedPersonId: personId || null })
    });
    if (!response.ok) {
      setMessage((await response.json()).detail ?? "Unable to reassign task.");
      return;
    }
    setReassigning(false);
    await loadTask();
  }

  async function deleteTask() {
    if (!task || !window.confirm(`Delete "${task.title}"? This removes the task and its future occurrences.`)) return;
    const response = await fetch(`/api/tasks/${task.id}`, { method: "DELETE" });
    if (!response.ok) {
      setMessage((await response.json()).detail ?? "Unable to delete task.");
      return;
    }
    router.replace("/dashboard");
  }

  if (loading) return <main className="auth-shell"><p>Loading task...</p></main>;
  if (!task) return <main className="app-shell"><p className="error">{message || "Task not found."}</p><button type="button" onClick={() => router.back()}>Back</button></main>;
  const hasAssignedOwner = task.assignees.some((person) => !person.isSignup);

  return <main className="app-shell task-details-page">
    <header className="topbar">
      <div>
        <p className="eyebrow">{role === "admin" ? "Edit task" : "Task details"}</p>
        <h1>{task.title}</h1>
      </div>
      <button type="button" className="secondary" onClick={() => router.back()}><span className="material-symbols-rounded" aria-hidden="true">arrow_back</span> Back</button>
    </header>
    {message && <p className="notice">{message}</p>}
    <section className="card task-details-card">
      <div className="task-details-actions">
        {!hasAssignedOwner ? !previewMode && <button type="button" className="secondary" onClick={() => currentUserId && void reassign(currentUserId)} disabled={!currentUserId}>
          <span className="material-symbols-rounded" aria-hidden="true">person_add</span> Assign to me
        </button> : !previewMode && <>
          <button type="button" className="secondary" onClick={() => void updateStatus("skipped")} disabled={task.status === "skipped"}>
            <span className="material-symbols-rounded" aria-hidden="true">skip_next</span>
            {task.status === "skipped" ? "Skipped" : "Skip task"}
          </button>
          <button type="button" className="secondary" onClick={() => setReassigning((current) => !current)}>
            <span className="material-symbols-rounded" aria-hidden="true">person</span> Reassign
          </button>
        </>}
        {role === "admin" && <button type="button" className="task-delete" onClick={() => void deleteTask()}>
          <span className="material-symbols-rounded" aria-hidden="true">delete</span> Delete task
        </button>}
      </div>
      {reassigning && <div className="task-detail-reassign">
        <label>
          Assign current occurrence to
          <select aria-label="Assign current occurrence to" value={task.assignedPersonIds[0] ?? ""} onChange={(event) => void reassign(event.target.value)}>
            <option value="">Unassigned</option>
            {people.map((person) => <option value={person.id} key={person.id}>{person.name}</option>)}
          </select>
        </label>
      </div>}
      {role === "admin" ? <form className="task-form task-details-form" onSubmit={(event) => void saveTask(event)}>
        <label className="task-form-title">Task name<input value={taskTitle} onChange={(event) => setTaskTitle(event.target.value)} required /></label>
        <label className="task-form-description">Description <span className="muted">Markdown supported</span><textarea value={taskDescription} onChange={(event) => setTaskDescription(event.target.value)} /></label>
        <div className="task-form-grid">
          <label>Due date<input type="date" value={taskDueDate} onChange={(event) => setTaskDueDate(event.target.value)} /></label>
          <label>Current owner<select value={taskOwnerId} onChange={(event) => {
            setTaskOwnerId(event.target.value);
            setTaskRotationIds((current) => current.filter((id) => id !== event.target.value));
          }}><option value="">Unassigned</option>{people.map((person) => <option value={person.id} key={person.id}>{person.name}</option>)}</select></label>
          <label>Recurrence<select value={taskRecurrence} onChange={(event) => setTaskRecurrence(event.target.value as TaskRecurrence)}><option value="once">Does not repeat</option><option value="daily">Daily</option><option value="weekdays">Weekdays</option><option value="weekends">Weekends</option><option value="custom">Custom</option></select></label>
          <label>Due by<select value={taskDueBy} onChange={(event) => setTaskDueBy(event.target.value)}><option value="anytime">Anytime</option><option value="morning">Morning</option><option value="noon">Noon</option><option value="afternoon">Afternoon</option><option value="dinner">Dinner</option><option value="bedtime">Bedtime</option><option value="date">Specific date</option></select>{taskDueBy === "date" && <input aria-label="Task due by date" type="date" value={taskDueByDate} onChange={(event) => setTaskDueByDate(event.target.value)} required />}</label>
          <label>Rotate responsibility<select value={taskRotation} onChange={(event) => {
            const value = event.target.value as TaskRotation;
            setTaskRotation(value);
            if (value === "daily") setTaskRecurrence("daily");
          }}><option value="none">Does not rotate</option><option value="daily">Daily</option><option value="weekly">Weekly</option></select></label>
          <label>Rotate on<select value={taskRotateOn} onChange={(event) => setTaskRotateOn(event.target.value)} disabled={taskRotation !== "weekly"}>{DAYS.map((day, index) => <option value={index} key={day}>{day}</option>)}</select></label>
          <label>Dollar value <span className="muted">(optional)</span><input type="number" min="0" step="0.01" value={taskReward} onChange={(event) => setTaskReward(event.target.value)} /></label>
          <label>People needed<input type="number" min="1" step="1" value={taskRequiredPeople} onChange={(event) => setTaskRequiredPeople(event.target.value)} /></label>
        </div>
        <fieldset className="task-assignment-panel">
          <legend>Rotate with</legend>
          <p className="muted">Add people in the order they should receive rotating assignments.</p>
          <div className="task-rotation-field">
            <div className="task-rotation-heading">
              <button type="button" className="secondary icon-button" aria-label="Add rotation participant" title="Add rotation participant" onClick={addRotationPerson} disabled={!people.some((person) => person.id !== taskOwnerId && !taskRotationIds.includes(person.id))}>
                <span className="material-symbols-rounded" aria-hidden="true">add</span>
              </button>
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
          </div>
        </fieldset>
        {taskRecurrence === "custom" && <fieldset className="task-assignment-panel">
          <legend>Repeat on</legend>
          <div className="weekday-picker">{DAYS.map((day, index) => <button type="button" className={taskCustomWeekdays.includes(index) ? "weekday selected" : "weekday"} aria-pressed={taskCustomWeekdays.includes(index)} key={day} onClick={() => setTaskCustomWeekdays((current) => current.includes(index) ? current.filter((value) => value !== index) : [...current, index].sort())}>{day.slice(0, 1)}</button>)}</div>
        </fieldset>}
        <div className="task-form-actions"><button type="submit" className="task-form-submit" disabled={saving}>{saving ? "Saving..." : "Save changes"}</button></div>
      </form> : <div className="task-detail-fields">
        <div><span className="muted">Description</span><p>{task.description || "No description."}</p></div>
        <div><span className="muted">Due date</span><p>{new Date(`${task.dueDate}T12:00:00`).toLocaleDateString()}</p></div>
        <div><span className="muted">Due by</span><p>{dueByLabel(task.dueBy)}</p></div>
        <div><span className="muted">Recurrence</span><p>{recurrenceLabel(task)}</p></div>
        <div><span className="muted">Assigned to</span><p>{assignedName(task)}</p></div>
        <div><span className="muted">Status</span><p>{task.status}</p></div>
        <div><span className="muted">People needed</span><p>{task.requiredPeople}</p></div>
        {task.rewardCents !== null && <div><span className="muted">Reward</span><p>${(task.rewardCents / 100).toFixed(2)}</p></div>}
      </div>}
    </section>
    <section className="card task-history-card">
      <h2>History</h2>
      {task.history.length === 0 ? <p className="muted">No changes recorded yet.</p> : task.history.map((entry) => <p key={entry.id}><strong>{entry.action.replace("_", " ")}</strong><span className="muted"> · {new Date(entry.createdAt).toLocaleString()}{entry.actor ? ` by ${entry.actor}` : ""}</span></p>)}
    </section>
  </main>;
}
