import assert from "node:assert/strict";
import test from "node:test";
import { ApiError } from "../../shared/http/api-error.js";
import { normalizePlannedSchedule, wouldCreateActivityDependencyCycle } from "./implementations.rules.js";

const emptySchedule = { plannedStartAt: null, plannedEndAt: null, plannedDurationDays: null, planningNotes: null };

test("planned duration counts both calendar dates", () => {
  const schedule = normalizePlannedSchedule(emptySchedule, { plannedStartAt: "2026-12-01", plannedEndAt: "2026-12-03" });
  assert.equal(schedule.plannedDurationDays, 3);
});

test("planned schedule rejects partial, reversed, and mismatched date ranges", () => {
  assert.throws(() => normalizePlannedSchedule(emptySchedule, { plannedStartAt: "2026-12-01" }), ApiError);
  assert.throws(() => normalizePlannedSchedule(emptySchedule, { plannedStartAt: "2026-12-03", plannedEndAt: "2026-12-01" }), ApiError);
  assert.throws(() => normalizePlannedSchedule(emptySchedule, { plannedStartAt: "2026-12-01", plannedEndAt: "2026-12-03", plannedDurationDays: 2 }), ApiError);
});

test("activity dependencies reject self-reference and transitive cycles", () => {
  const edges = [
    { predecessorActivityId: "a", successorActivityId: "b" },
    { predecessorActivityId: "b", successorActivityId: "c" },
  ];
  assert.equal(wouldCreateActivityDependencyCycle(edges, "c", "a"), true);
  assert.equal(wouldCreateActivityDependencyCycle(edges, "a", "a"), true);
  assert.equal(wouldCreateActivityDependencyCycle(edges, "a", "c"), false);
});
