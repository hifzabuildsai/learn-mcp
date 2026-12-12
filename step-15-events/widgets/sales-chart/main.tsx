import { dataFrom, mountWidget, textFrom, type ToolResult } from "../shared/mount";

type Summary = {
  groupBy: "month" | "product" | "customer";
  rows: Array<Record<string, unknown>>;
};

function labelFor(groupBy: Summary["groupBy"], row: Record<string, unknown>): string {
  if (groupBy === "month") return String(row.month ?? "");
  if (groupBy === "product") return String(row.product ?? "");
  return String(row.customer ?? "");
}

function revenueOf(row: Record<string, unknown>): number {
  const value = row.revenue;
  return typeof value === "number" ? value : Number(value ?? 0);
}

function money(value: number): string {
  return value.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function SalesChart({ result }: { result: ToolResult | null }) {
  if (!result) {
    return <p className="status">Loading this company’s sales…</p>;
  }
  if (result.isError) {
    return <p className="error" role="alert">{textFrom(result)}</p>;
  }
  const data = dataFrom<Summary>(result);
  const rows = data?.rows ?? [];
  const groupBy = data?.groupBy ?? "month";
  const max = Math.max(...rows.map(revenueOf), 1);

  return (
    <section>
      <h1>Sales by {groupBy}</h1>
      {rows.length === 0 ? (
        <p>No sales in that range for this company.</p>
      ) : (
        <div role="img" aria-label={`Bar chart of revenue by ${groupBy}`}>
          {rows.map((row, index) => {
            const label = labelFor(groupBy, row);
            const revenue = revenueOf(row);
            const width = `${Math.max(4, (revenue / max) * 100)}%`;
            return (
              <div className="bar-row" key={`${label}-${index}`}>
                <span>{label}</span>
                <div className="bar-track" aria-hidden="true">
                  <div className="bar-fill" style={{ width }} />
                </div>
                <span className="num">{money(revenue)}</span>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

mountWidget("SalesChart", (result) => <SalesChart result={result} />);
