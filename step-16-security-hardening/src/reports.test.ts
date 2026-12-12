import { describe, expect, it } from "vitest";

import { needsSizeConfirm, progressPercent, yearRange } from "./reports.js";

describe("year range for report queries", () => {
  it("covers the calendar year as dates, not a timestamp in step names", () => {
    expect(yearRange(2026)).toEqual({ from: "2026-01-01", to: "2026-12-31" });
  });

  it("spans through_year when a report covers more than one year", () => {
    expect(yearRange(2025, 2026)).toEqual({ from: "2025-01-01", to: "2026-12-31" });
    expect(needsSizeConfirm(2026, 2026)).toBe(false);
    expect(needsSizeConfirm(2025, 2026)).toBe(true);
  });
});

describe("progress follows Workflow steps", () => {
  it("moves between named steps instead of jumping 0 to 100", () => {
    expect(progressPercent("running", "queued")).toBe(0);
    expect(progressPercent("running", "page-orders")).toBeGreaterThan(
      progressPercent("running", "queued"),
    );
    expect(progressPercent("running", "wait-for-approval")).toBeGreaterThan(
      progressPercent("running", "page-orders"),
    );
    expect(progressPercent("published", "publish")).toBe(100);
  });
});
