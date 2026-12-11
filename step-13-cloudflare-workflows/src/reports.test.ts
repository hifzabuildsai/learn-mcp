import { describe, expect, it } from "vitest";

import { yearRange } from "./reports.js";

describe("year range for report queries", () => {
  it("covers the calendar year as dates, not a timestamp in step names", () => {
    expect(yearRange(2026)).toEqual({ from: "2026-01-01", to: "2026-12-31" });
  });
});
