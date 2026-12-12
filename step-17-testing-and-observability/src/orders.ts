export const LIST_ORDERS_SQL = `
  SELECT
    o.order_id::text AS order_id,
    o.order_ref,
    o.ordered_at::text AS ordered_at,
    c.customer_id::text AS customer_id,
    c.name AS customer,
    SUM(i.quantity * i.unit_price)::numeric(14,2) AS total,
    COUNT(*)::int AS line_count
  FROM sales.orders o
  JOIN sales.customers c
    ON c.org_id = o.org_id AND c.customer_id = o.customer_id
  JOIN sales.order_items i
    ON i.org_id = o.org_id AND i.order_id = o.order_id
  WHERE o.org_id = $1
    AND ($2::date IS NULL OR o.ordered_at >= $2)
    AND ($3::date IS NULL OR o.ordered_at <= $3)
    AND ($4::uuid IS NULL OR o.customer_id = $4)
    AND (
      $5::uuid IS NULL OR EXISTS (
        SELECT 1 FROM sales.order_items x
        WHERE x.org_id = o.org_id AND x.order_id = o.order_id AND x.product_id = $5
      )
    )
    AND (
      $6::date IS NULL OR $7::uuid IS NULL
      OR (o.ordered_at, o.order_id) < ($6::date, $7::uuid)
    )
  GROUP BY o.order_id, o.order_ref, o.ordered_at, c.customer_id, c.name
  ORDER BY o.ordered_at DESC, o.order_id DESC
  LIMIT $8
`;

export const SUMMARY_BY_MONTH_SQL = `
  SELECT to_char(o.ordered_at, 'YYYY-MM') AS month,
         SUM(i.quantity * i.unit_price)::numeric(14,2) AS revenue,
         COUNT(DISTINCT o.order_id)::int AS orders
  FROM sales.orders o
  JOIN sales.order_items i ON i.org_id = o.org_id AND i.order_id = o.order_id
  WHERE o.org_id = $1
    AND ($2::date IS NULL OR o.ordered_at >= $2)
    AND ($3::date IS NULL OR o.ordered_at <= $3)
  GROUP BY 1
  ORDER BY 1
`;

export const SUMMARY_BY_PRODUCT_SQL = `
  SELECT p.product_id::text AS product_id,
         p.name AS product,
         SUM(i.quantity * i.unit_price)::numeric(14,2) AS revenue,
         SUM(i.quantity)::int AS units
  FROM sales.order_items i
  JOIN sales.products p ON p.org_id = i.org_id AND p.product_id = i.product_id
  JOIN sales.orders o ON o.org_id = i.org_id AND o.order_id = i.order_id
  WHERE i.org_id = $1
    AND ($2::date IS NULL OR o.ordered_at >= $2)
    AND ($3::date IS NULL OR o.ordered_at <= $3)
  GROUP BY p.product_id, p.name
  ORDER BY revenue DESC
`;

export const SUMMARY_BY_CUSTOMER_SQL = `
  SELECT c.customer_id::text AS customer_id,
         c.name AS customer,
         c.city,
         SUM(i.quantity * i.unit_price)::numeric(14,2) AS revenue,
         COUNT(DISTINCT o.order_id)::int AS orders
  FROM sales.orders o
  JOIN sales.customers c ON c.org_id = o.org_id AND c.customer_id = o.customer_id
  JOIN sales.order_items i ON i.org_id = o.org_id AND i.order_id = o.order_id
  WHERE o.org_id = $1
    AND ($2::date IS NULL OR o.ordered_at >= $2)
    AND ($3::date IS NULL OR o.ordered_at <= $3)
  GROUP BY c.customer_id, c.name, c.city
  ORDER BY revenue DESC
`;

export const SELECT_CUSTOMER_SQL = `
  SELECT customer_id::text AS customer_id, name
  FROM sales.customers
  WHERE org_id = $1 AND customer_id = $2
`;

export const SELECT_PRODUCT_SQL = `
  SELECT product_id::text AS product_id, name, list_price
  FROM sales.products
  WHERE org_id = $1 AND product_id = $2
`;

export const LIST_CUSTOMERS_SQL = `
  SELECT customer_id::text AS customer_id, name, city
  FROM sales.customers
  WHERE org_id = $1
  ORDER BY name
  LIMIT 100
`;

export const LIST_PRODUCTS_SQL = `
  SELECT product_id::text AS product_id, name, list_price
  FROM sales.products
  WHERE org_id = $1
  ORDER BY name
  LIMIT 100
`;

export const INSERT_ORDER_SQL = `
  INSERT INTO sales.orders (
    org_id, order_id, order_ref, customer_id, ordered_at, draft_id, import_id, import_row
  )
  VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
`;

export const SELECT_ORDER_BY_DRAFT_SQL = `
  SELECT order_id::text AS order_id
  FROM sales.orders
  WHERE org_id = $1 AND draft_id = $2
`;

export const SELECT_ORDER_BY_IMPORT_ROW_SQL = `
  SELECT order_id::text AS order_id
  FROM sales.orders
  WHERE org_id = $1 AND import_id = $2 AND import_row = $3
`;

export const SELECT_ORDER_HEADER_SQL = `
  SELECT
    o.order_id::text AS order_id,
    o.order_ref,
    o.ordered_at::text AS ordered_at,
    o.customer_id::text AS customer_id,
    c.name AS customer_name
  FROM sales.orders o
  JOIN sales.customers c
    ON c.org_id = o.org_id AND c.customer_id = o.customer_id
  WHERE o.org_id = $1 AND o.order_id = $2
`;

export const SELECT_ORDER_LINES_SQL = `
  SELECT product_id::text AS product_id, quantity, unit_price
  FROM sales.order_items
  WHERE org_id = $1 AND order_id = $2
`;

export const INSERT_ORDER_ITEM_SQL = `
  INSERT INTO sales.order_items (org_id, order_id, product_id, quantity, unit_price)
  VALUES ($1, $2, $3, $4, $5)
`;

function toBase64Url(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let bin = "";
  for (const byte of bytes) bin += String.fromCharCode(byte);
  return btoa(bin).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

function fromBase64Url(cursor: string): string {
  const padded = cursor.replaceAll("-", "+").replaceAll("_", "/");
  const pad = padded.length % 4 === 0 ? "" : "=".repeat(4 - (padded.length % 4));
  const bin = atob(padded + pad);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

export function encodeCursor(orderedAt: string, orderId: string): string {
  return toBase64Url(`${orderedAt}|${orderId}`);
}

export function decodeCursor(cursor: string): { orderedAt: string; orderId: string } | null {
  try {
    const raw = fromBase64Url(cursor);
    const split = raw.indexOf("|");
    if (split <= 0) return null;
    const orderedAt = raw.slice(0, split);
    const orderId = raw.slice(split + 1);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(orderedAt)) return null;
    if (!/^[0-9a-f-]{36}$/i.test(orderId)) return null;
    return { orderedAt, orderId };
  } catch {
    return null;
  }
}
