import type { App } from "@modelcontextprotocol/ext-apps";
import { useState } from "react";
import { dataFrom, mountWidget, textFrom, type ToolResult } from "../shared/mount";

type ReportSummary = {
  byMonth: Array<{ month: string; revenue: number; orders: number }>;
  byProduct: Array<{ product: string; revenue: number }>;
};

type TaskView = {
  taskId?: string;
  runId?: string;
  year?: number;
  throughYear?: number;
  status?: string;
  currentStep?: string;
  progressPercent?: number;
  finished?: boolean;
  published?: boolean;
  pageCount?: number;
  orderCount?: number;
  refusedReason?: string | null;
  error?: string | null;
  summary?: ReportSummary | null;
};

function asView(data: unknown): TaskView {
  if (!data || typeof data !== "object") return {};
  return data as TaskView;
}

function money(value: number): string {
  return value.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function TaskStatus({ result, app }: { result: ToolResult | null; app: App }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [live, setLive] = useState<ToolResult | null>(null);
  const shown = live ?? result;
  const data = shown ? asView(dataFrom<TaskView>(shown)) : {};
  const runId = data.taskId ?? data.runId ?? "";
  const progress = Math.max(0, Math.min(100, data.progressPercent ?? 0));
  const span =
    data.throughYear && data.year && data.throughYear !== data.year
      ? `${data.year}–${data.throughYear}`
      : String(data.year ?? "");

  async function refresh() {
    if (!runId) return;
    setBusy(true);
    setError("");
    try {
      const next = await app.callServerTool({
        name: "get_report_status",
        arguments: { run_id: runId },
      });
      setLive(next as ToolResult);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not refresh this report.");
    } finally {
      setBusy(false);
    }
  }

  if (!shown) {
    return <p className="status">Starting the sales-report task…</p>;
  }
  if (shown.isError && !data.status) {
    return (
      <p className="error" role="alert">
        {textFrom(shown)}
      </p>
    );
  }

  const months = data.summary?.byMonth ?? [];
  const max = Math.max(...months.map((row) => row.revenue), 1);

  return (
    <section>
      <h1>Sales report {span}</h1>
      <p>
        <span className="task-status">{data.status ?? "working"}</span>
        {data.currentStep ? ` · ${data.currentStep}` : ""}
        {typeof data.orderCount === "number" ? ` · ${data.orderCount} order(s)` : ""}
      </p>
      <div className="bar-row" role="img" aria-label={`Progress ${progress} percent`}>
        <span className="progress-label">{progress}%</span>
        <div className="bar-track" aria-hidden="true">
          <div className="bar-fill" style={{ width: `${Math.max(4, progress)}%` }} />
        </div>
        <span>{data.finished ? "done" : "running"}</span>
      </div>
      {data.refusedReason ? <p className="error">{data.refusedReason}</p> : null}
      {data.error ? <p className="error">{data.error}</p> : null}
      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : null}
      {months.length > 0 ? (
        <div>
          <h2>By month</h2>
          {months.map((row) => (
            <div className="bar-row" key={row.month}>
              <span>{row.month}</span>
              <div className="bar-track" aria-hidden="true">
                <div className="bar-fill" style={{ width: `${Math.max(4, (row.revenue / max) * 100)}%` }} />
              </div>
              <span className="num">{money(row.revenue)}</span>
            </div>
          ))}
        </div>
      ) : null}
      {runId ? (
        <div className="actions">
          <button type="button" className="secondary" disabled={busy} onClick={() => void refresh()}>
            {busy ? "Refreshing…" : "Refresh status"}
          </button>
        </div>
      ) : null}
    </section>
  );
}

mountWidget("TaskStatus", (result, app) => <TaskStatus result={result} app={app} />);
