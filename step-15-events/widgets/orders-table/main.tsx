import type { App } from "@modelcontextprotocol/ext-apps";
import { dataFrom, mountWidget, textFrom, type ToolResult } from "../shared/mount";

type OrderRow = {
  order_id: string;
  order_ref: string;
  ordered_at: string;
  customer: string;
  total: number;
  line_count: number;
};

type ListOrders = {
  orders: OrderRow[];
  nextCursor: string | null;
  returned: number;
};

function money(value: number): string {
  return value.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function OrdersTable({ result, app }: { result: ToolResult | null; app: App }) {
  if (!result) {
    return <p className="status">Loading this company’s orders…</p>;
  }
  if (result.isError) {
    return <p className="error" role="alert">{textFrom(result)}</p>;
  }
  const data = dataFrom<ListOrders>(result);
  const orders = data?.orders ?? [];
  const nextCursor = data?.nextCursor ?? null;

  return (
    <section>
      <h1>Orders</h1>
      <p>
        {orders.length === 0
          ? "No orders match those filters for this company."
          : `${orders.length} order${orders.length === 1 ? "" : "s"} (this company only).`}
      </p>
      {orders.length > 0 ? (
        <div className="table-wrap">
          <table>
            <caption className="status">Newest first. Amounts are this company’s totals.</caption>
            <thead>
              <tr>
                <th scope="col">Reference</th>
                <th scope="col">Date</th>
                <th scope="col">Customer</th>
                <th scope="col" className="num">Lines</th>
                <th scope="col" className="num">Total</th>
              </tr>
            </thead>
            <tbody>
              {orders.map((row) => (
                <tr key={row.order_id}>
                  <td>{row.order_ref}</td>
                  <td>{row.ordered_at}</td>
                  <td>{row.customer}</td>
                  <td className="num">{row.line_count}</td>
                  <td className="num">{money(row.total)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      <div className="actions">
        <button
          type="button"
          className="secondary"
          disabled={!nextCursor}
          onClick={() => {
            void app.callServerTool({
              name: "list_orders",
              arguments: { cursor: nextCursor, limit: 20 },
            });
          }}
        >
          Next page
        </button>
      </div>
    </section>
  );
}

mountWidget("OrdersTable", (result, app) => <OrdersTable result={result} app={app} />);
