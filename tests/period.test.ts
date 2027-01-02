import { test } from "node:test";
import assert from "node:assert/strict";
import { getRange, toKey, type PeriodMode } from "../src/lib/period.ts";

const r = (mode: PeriodMode, from: string, to = from) => {
  const x = getRange({ mode, from, to });
  return x && [toKey(x.start), toKey(x.end)];
};

test("period boundaries (end exclusive)", () => {
  assert.deepEqual(r("month", "2026-12-15"), ["2026-12-01", "2027-01-01"]);
  assert.deepEqual(r("month", "2028-02-10"), ["2028-02-01", "2028-03-01"]);
  assert.deepEqual(r("day", "2028-02-28"), ["2028-02-28", "2028-02-29"]);
  assert.deepEqual(r("week", "2027-01-01"), ["2026-12-28", "2027-01-04"]);
  assert.deepEqual(r("year", "2027-01-01"), ["2027-01-01", "2028-01-01"]);
  assert.deepEqual(r("custom", "2026-12-31", "2027-01-01"), ["2026-12-31", "2027-01-02"]);
  assert.equal(r("custom", "2027-01-02", "2027-01-01"), null);
  assert.equal(r("day", "2027-02-29"), null);
});
