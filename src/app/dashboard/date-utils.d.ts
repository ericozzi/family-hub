export function localDateKey(value: Date): string;
export function dateFromKey(value: string): Date;
export function rangeFor(dateKey: string): { from: string; to: string };
export function tomorrowDateKey(now?: Date): string;
export function defaultDailyReportDateKey(selectedDate: string, now?: Date): string;
