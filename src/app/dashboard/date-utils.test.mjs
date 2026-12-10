import assert from "node:assert/strict";
import test from "node:test";
import { defaultDailyReportDateKey, tomorrowDateKey } from "./date-utils.js";

test("tomorrow is based on the real local date, not the selected dashboard date", () => {
  const now = new Date(2026, 11, 9, 23, 30);
  const selectedDashboardDate = "2027-01-15";

  assert.equal(tomorrowDateKey(now), "2026-12-10");
  assert.notEqual(tomorrowDateKey(now), selectedDashboardDate);
});

test("the dialog defaults to the selected dashboard date when it is not today", () => {
  const now = new Date(2026, 11, 9, 12, 0);

  assert.equal(defaultDailyReportDateKey("2026-12-12", now), "2026-12-12");
  assert.equal(defaultDailyReportDateKey("2026-12-09", now), "2026-12-10");
});
