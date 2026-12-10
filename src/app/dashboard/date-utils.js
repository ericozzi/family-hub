export function localDateKey(value) {
  return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, "0")}-${String(value.getDate()).padStart(2, "0")}`;
}

export function dateFromKey(value) {
  const [year, month, day] = value.split("-").map(Number);
  return new Date(year, month - 1, day, 12);
}

export function rangeFor(dateKey) {
  const date = dateFromKey(dateKey);
  const to = new Date(date);
  to.setDate(to.getDate() + 1);
  return { from: dateKey, to: localDateKey(to) };
}

export function tomorrowDateKey(now = new Date()) {
  const tomorrow = new Date(now);
  tomorrow.setDate(tomorrow.getDate() + 1);
  return localDateKey(tomorrow);
}

export function defaultDailyReportDateKey(selectedDate, now = new Date()) {
  return selectedDate === localDateKey(now) ? tomorrowDateKey(now) : selectedDate;
}
