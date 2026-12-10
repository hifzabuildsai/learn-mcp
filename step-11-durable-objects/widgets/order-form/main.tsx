import type { App } from "@modelcontextprotocol/ext-apps";
import { useState, type FormEvent } from "react";
import { dataFrom, mountWidget, textFrom, type ToolResult } from "../shared/mount";

type Customer = { customer_id: string; name: string; city: string };
type Product = { product_id: string; name: string; list_price: number };
type FormOptions = { customers: Customer[]; products: Product[] };
type CreatedOrder = {
  order_id: string;
  order_ref: string;
  ordered_at: string;
  total: number;
  lines: Array<{ product_id: string; quantity: number; unit_price: number }>;
};

function isCreated(data: unknown): data is CreatedOrder {
  return Boolean(data && typeof data === "object" && "order_ref" in data && "lines" in data);
}

function isOptions(data: unknown): data is FormOptions {
  return Boolean(data && typeof data === "object" && "customers" in data && "products" in data);
}

function OrderForm({ result, app }: { result: ToolResult | null; app: App }) {
  const data = result ? dataFrom<unknown>(result) : null;
  const options = isOptions(data) ? data : null;
  const created = isCreated(data) ? data : null;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [lines, setLines] = useState([{ product_id: "", quantity: 1 }]);

  if (!result) {
    return <p className="status">Loading the order form…</p>;
  }
  if (result.isError && !options) {
    return <p className="error" role="alert">{textFrom(result)}</p>;
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const customer_id = String(form.get("customer_id") ?? "");
    const ordered_at = String(form.get("ordered_at") ?? "");
    const items = lines
      .filter((line) => line.product_id && line.quantity > 0)
      .map((line) => ({ product_id: line.product_id, quantity: line.quantity }));
    if (!customer_id || items.length === 0) {
      setError("Pick a customer and at least one product.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const next = await app.callServerTool({
        name: "create_order",
        arguments: {
          customer_id,
          ...(ordered_at ? { ordered_at } : {}),
          items,
        },
      });
      const payload = next as ToolResult;
      if (payload.isError) {
        setError(textFrom(payload) || "Could not create the order.");
      }
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not create the order.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section>
      <h1>New order</h1>
      {created ? (
        <p>
          Created {created.order_ref} on {created.ordered_at} ({created.lines.length} line
          {created.lines.length === 1 ? "" : "s"}, total {created.total}).
        </p>
      ) : (
        <p>This form records an order for the signed-in company only.</p>
      )}
      {error ? <p className="error" role="alert">{error}</p> : null}
      {options ? (
        <form onSubmit={(event) => void onSubmit(event)}>
          <label>
            Customer
            <select name="customer_id" required defaultValue="">
              <option value="" disabled>
                Select a customer
              </option>
              {options.customers.map((customer) => (
                <option key={customer.customer_id} value={customer.customer_id}>
                  {customer.name} ({customer.city})
                </option>
              ))}
            </select>
          </label>
          <label>
            Order date (optional)
            <input type="date" name="ordered_at" />
          </label>
          {lines.map((line, index) => (
            <div className="line-row" key={index}>
              <label>
                Product
                <select
                  value={line.product_id}
                  required
                  onChange={(event) => {
                    const next = [...lines];
                    const current = next[index];
                    if (current) current.product_id = event.target.value;
                    setLines(next);
                  }}
                >
                  <option value="" disabled>
                    Select a product
                  </option>
                  {options.products.map((product) => (
                    <option key={product.product_id} value={product.product_id}>
                      {product.name} ({product.list_price})
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Quantity
                <input
                  type="number"
                  min={1}
                  max={10000}
                  value={line.quantity}
                  onChange={(event) => {
                    const next = [...lines];
                    const current = next[index];
                    if (current) current.quantity = Number(event.target.value);
                    setLines(next);
                  }}
                />
              </label>
              {index === 0 ? (
                <button
                  type="button"
                  className="secondary"
                  onClick={() => setLines([...lines, { product_id: "", quantity: 1 }])}
                >
                  Add line
                </button>
              ) : (
                <button
                  type="button"
                  className="secondary"
                  onClick={() => setLines(lines.filter((_, i) => i !== index))}
                >
                  Remove
                </button>
              )}
            </div>
          ))}
          <div className="actions">
            <button type="submit" disabled={busy}>
              {busy ? "Saving…" : "Create order"}
            </button>
          </div>
        </form>
      ) : (
        <div className="actions">
          <button
            type="button"
            className="secondary"
            onClick={() => {
              void app.callServerTool({ name: "show_order_form", arguments: {} });
            }}
          >
            Open form
          </button>
        </div>
      )}
    </section>
  );
}

mountWidget("OrderForm", (result, app) => <OrderForm result={result} app={app} />);
