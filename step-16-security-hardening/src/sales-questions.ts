import { z } from "zod";

export const BusinessQuestionSchema = z.enum([
  "monthly_revenue",
  "top_products",
  "best_customers",
  "revenue_by_category",
  "orders_by_city",
  "average_order_value",
  "units_sold",
  "repeat_customers",
  "lowest_revenue_products",
  "recent_orders",
]);

export type BusinessQuestion = z.infer<typeof BusinessQuestionSchema>;

export const BUSINESS_QUESTION_HELP: Record<BusinessQuestion, string> = {
  monthly_revenue: "Total sales revenue by calendar month",
  top_products: "Products ranked by revenue",
  best_customers: "Customers ranked by revenue",
  revenue_by_category: "Revenue grouped by product category",
  orders_by_city: "Order count and revenue by customer city",
  average_order_value: "Average order total",
  units_sold: "Units sold per product",
  repeat_customers: "Customers with more than one order",
  lowest_revenue_products: "Products with the smallest revenue",
  recent_orders: "Most recent orders with customer and totals",
};

const normalized: Record<BusinessQuestion, string> = {
  monthly_revenue: `
    SELECT to_char(o.ordered_at, 'YYYY-MM') AS month,
           SUM(i.quantity * i.unit_price)::numeric(14,2) AS revenue
    FROM sales.orders o
    JOIN sales.order_items i ON i.org_id = o.org_id AND i.order_id = o.order_id
    WHERE o.org_id = $1
    GROUP BY 1
    ORDER BY 1
  `,
  top_products: `
    SELECT p.name AS product,
           SUM(i.quantity * i.unit_price)::numeric(14,2) AS revenue,
           SUM(i.quantity)::int AS units
    FROM sales.order_items i
    JOIN sales.products p ON p.org_id = i.org_id AND p.product_id = i.product_id
    WHERE i.org_id = $1
    GROUP BY p.name
    ORDER BY revenue DESC
  `,
  best_customers: `
    SELECT c.name AS customer, c.city,
           SUM(i.quantity * i.unit_price)::numeric(14,2) AS revenue
    FROM sales.orders o
    JOIN sales.customers c ON c.org_id = o.org_id AND c.customer_id = o.customer_id
    JOIN sales.order_items i ON i.org_id = o.org_id AND i.order_id = o.order_id
    WHERE o.org_id = $1
    GROUP BY c.name, c.city
    ORDER BY revenue DESC
  `,
  revenue_by_category: `
    SELECT cat.name AS category,
           SUM(i.quantity * i.unit_price)::numeric(14,2) AS revenue
    FROM sales.order_items i
    JOIN sales.products p ON p.org_id = i.org_id AND p.product_id = i.product_id
    JOIN sales.categories cat ON cat.org_id = p.org_id AND cat.category_id = p.category_id
    WHERE i.org_id = $1
    GROUP BY cat.name
    ORDER BY revenue DESC
  `,
  orders_by_city: `
    SELECT c.city,
           COUNT(DISTINCT o.order_id)::int AS orders,
           SUM(i.quantity * i.unit_price)::numeric(14,2) AS revenue
    FROM sales.orders o
    JOIN sales.customers c ON c.org_id = o.org_id AND c.customer_id = o.customer_id
    JOIN sales.order_items i ON i.org_id = o.org_id AND i.order_id = o.order_id
    WHERE o.org_id = $1
    GROUP BY c.city
    ORDER BY revenue DESC
  `,
  average_order_value: `
    SELECT ROUND(AVG(order_total), 2) AS average_order_value
    FROM (
      SELECT o.order_id, SUM(i.quantity * i.unit_price) AS order_total
      FROM sales.orders o
      JOIN sales.order_items i ON i.org_id = o.org_id AND i.order_id = o.order_id
      WHERE o.org_id = $1
      GROUP BY o.order_id
    ) totals
  `,
  units_sold: `
    SELECT p.name AS product, SUM(i.quantity)::int AS units
    FROM sales.order_items i
    JOIN sales.products p ON p.org_id = i.org_id AND p.product_id = i.product_id
    WHERE i.org_id = $1
    GROUP BY p.name
    ORDER BY units DESC
  `,
  repeat_customers: `
    SELECT c.name AS customer, COUNT(*)::int AS order_count
    FROM sales.orders o
    JOIN sales.customers c ON c.org_id = o.org_id AND c.customer_id = o.customer_id
    WHERE o.org_id = $1
    GROUP BY c.name
    HAVING COUNT(*) > 1
    ORDER BY order_count DESC
  `,
  lowest_revenue_products: `
    SELECT p.name AS product,
           SUM(i.quantity * i.unit_price)::numeric(14,2) AS revenue
    FROM sales.order_items i
    JOIN sales.products p ON p.org_id = i.org_id AND p.product_id = i.product_id
    WHERE i.org_id = $1
    GROUP BY p.name
    ORDER BY revenue ASC
  `,
  recent_orders: `
    SELECT o.order_ref, o.ordered_at::text AS ordered_at, c.name AS customer,
           SUM(i.quantity * i.unit_price)::numeric(14,2) AS total
    FROM sales.orders o
    JOIN sales.customers c ON c.org_id = o.org_id AND c.customer_id = o.customer_id
    JOIN sales.order_items i ON i.org_id = o.org_id AND i.order_id = o.order_id
    WHERE o.org_id = $1
    GROUP BY o.order_ref, o.ordered_at, c.name
    ORDER BY o.ordered_at DESC
    LIMIT 12
  `,
};

const flatNumericPrice = `CASE WHEN f.unit_price ~ '^[0-9]+(\\.[0-9]+)?$' THEN f.unit_price::numeric ELSE 0 END`;

const flat: Record<BusinessQuestion, string> = {
  monthly_revenue: `
    SELECT to_char(f.order_date, 'YYYY-MM') AS month,
           SUM(${flatNumericPrice} * f.quantity)::numeric(14,2) AS revenue
    FROM staging.flat_sales f
    WHERE f.org_id = $1
    GROUP BY 1
    ORDER BY 1
  `,
  top_products: `
    SELECT f.products AS product,
           SUM(${flatNumericPrice} * f.quantity)::numeric(14,2) AS revenue
    FROM staging.flat_sales f
    WHERE f.org_id = $1
    GROUP BY f.products
    ORDER BY revenue DESC
  `,
  best_customers: `
    SELECT f.customer_name AS customer, f.customer_city AS city,
           SUM(${flatNumericPrice} * f.quantity)::numeric(14,2) AS revenue
    FROM staging.flat_sales f
    WHERE f.org_id = $1
    GROUP BY f.customer_name, f.customer_city
    ORDER BY revenue DESC
  `,
  revenue_by_category: `
    SELECT f.category,
           SUM(${flatNumericPrice} * f.quantity)::numeric(14,2) AS revenue
    FROM staging.flat_sales f
    WHERE f.org_id = $1
    GROUP BY f.category
    ORDER BY revenue DESC
  `,
  orders_by_city: `
    SELECT f.customer_city AS city,
           COUNT(DISTINCT f.order_ref)::int AS orders,
           SUM(${flatNumericPrice} * f.quantity)::numeric(14,2) AS revenue
    FROM staging.flat_sales f
    WHERE f.org_id = $1
    GROUP BY f.customer_city
    ORDER BY revenue DESC
  `,
  average_order_value: `
    SELECT ROUND(AVG(order_total), 2) AS average_order_value
    FROM (
      SELECT f.order_ref, SUM(${flatNumericPrice} * f.quantity) AS order_total
      FROM staging.flat_sales f
      WHERE f.org_id = $1
      GROUP BY f.order_ref
    ) totals
  `,
  units_sold: `
    SELECT f.products AS product, SUM(f.quantity)::int AS units
    FROM staging.flat_sales f
    WHERE f.org_id = $1
    GROUP BY f.products
    ORDER BY units DESC
  `,
  repeat_customers: `
    SELECT f.customer_name AS customer, COUNT(DISTINCT f.order_ref)::int AS order_count
    FROM staging.flat_sales f
    WHERE f.org_id = $1
    GROUP BY f.customer_name
    HAVING COUNT(DISTINCT f.order_ref) > 1
    ORDER BY order_count DESC
  `,
  lowest_revenue_products: `
    SELECT f.products AS product,
           SUM(${flatNumericPrice} * f.quantity)::numeric(14,2) AS revenue
    FROM staging.flat_sales f
    WHERE f.org_id = $1
    GROUP BY f.products
    ORDER BY revenue ASC
  `,
  recent_orders: `
    SELECT f.order_ref, MAX(f.order_date)::text AS ordered_at, f.customer_name AS customer,
           SUM(${flatNumericPrice} * f.quantity)::numeric(14,2) AS total
    FROM staging.flat_sales f
    WHERE f.org_id = $1
    GROUP BY f.order_ref, f.customer_name
    ORDER BY MAX(f.order_date) DESC
    LIMIT 12
  `,
};

export function normalizedSql(question: BusinessQuestion): string {
  return normalized[question];
}

export function flatSql(question: BusinessQuestion): string {
  return flat[question];
}

export function anomalyNotes(question: BusinessQuestion): string[] {
  switch (question) {
    case "best_customers":
    case "orders_by_city":
      return [
        "Update anomaly: Ayesha Khan is Karachi on early spreadsheet rows and Lahore on later ones, so the flat query splits her into two customers/cities. 3NF stores her once in sales.customers (Karachi).",
      ];
    case "top_products":
    case "units_sold":
    case "lowest_revenue_products":
    case "revenue_by_category":
      return [
        "1NF break: one spreadsheet row stores 'Thermal receipt roll, Inventory labels' in a single cell, so the flat query treats that string as a third product and drops those units from the real products.",
      ];
    case "monthly_revenue":
    case "average_order_value":
    case "recent_orders":
      return [
        "The comma-separated price cell is not numeric, so the flat SUM skips that row's money. 3NF stores one unit_price per order line, including the 11900 scanner sale (catalog list_price stays 12500).",
      ];
    case "repeat_customers":
      return [
        "Repeat counts can still agree, but the spreadsheet still copies name/email/city onto every line, so a later city change would fork the customer again.",
      ];
  }
}

export const DESCRIBE_SCHEMA_SQL = `
  SELECT
    c.table_schema,
    c.table_name,
    c.column_name,
    c.data_type,
    c.is_nullable,
    CASE WHEN pk.column_name IS NOT NULL THEN true ELSE false END AS is_primary_key
  FROM information_schema.columns c
  LEFT JOIN (
    SELECT kcu.table_schema, kcu.table_name, kcu.column_name
    FROM information_schema.table_constraints tc
    JOIN information_schema.key_column_usage kcu
      ON kcu.constraint_name = tc.constraint_name
     AND kcu.table_schema = tc.table_schema
    WHERE tc.constraint_type = 'PRIMARY KEY'
  ) pk
    ON pk.table_schema = c.table_schema
   AND pk.table_name = c.table_name
   AND pk.column_name = c.column_name
  WHERE (c.table_schema = 'sales' OR (c.table_schema = 'staging' AND c.table_name = 'flat_sales'))
  ORDER BY c.table_schema, c.table_name, c.ordinal_position
`;

export const DESCRIBE_KEYS_SQL = `
  SELECT
    tc.table_schema,
    tc.table_name,
    tc.constraint_type,
    tc.constraint_name,
    kcu.column_name,
    ccu.table_schema AS references_schema,
    ccu.table_name AS references_table,
    ccu.column_name AS references_column
  FROM information_schema.table_constraints tc
  JOIN information_schema.key_column_usage kcu
    ON kcu.constraint_name = tc.constraint_name
   AND kcu.table_schema = tc.table_schema
  LEFT JOIN information_schema.constraint_column_usage ccu
    ON ccu.constraint_name = tc.constraint_name
   AND ccu.table_schema = tc.table_schema
  WHERE tc.table_schema IN ('sales', 'staging')
    AND tc.constraint_type IN ('PRIMARY KEY', 'FOREIGN KEY', 'UNIQUE')
  ORDER BY tc.table_schema, tc.table_name, tc.constraint_type, tc.constraint_name, kcu.ordinal_position
`;
