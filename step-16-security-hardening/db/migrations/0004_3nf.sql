-- 3NF: no non-key column depends on another non-key column.
-- customer_city depends on customer_email (not on the order) → customers
-- category depends on the category itself, not on the product name → categories
-- unit_price on the order line is kept on purpose: the price at sale must not
-- change when the catalog price does (a deliberate 3NF exception).
-- Every table is owned by org_id; primary and foreign keys include org_id so a
-- row cannot point at another company's row (book lesson 19.7).

CREATE SCHEMA IF NOT EXISTS sales;

CREATE TABLE sales.categories (
  org_id uuid NOT NULL,
  category_id uuid NOT NULL,
  name text NOT NULL,
  PRIMARY KEY (org_id, category_id),
  UNIQUE (org_id, name),
  CHECK (length(btrim(name)) > 0)
);

CREATE TABLE sales.customers (
  org_id uuid NOT NULL,
  customer_id uuid NOT NULL,
  name text NOT NULL,
  email text NOT NULL,
  city text NOT NULL,
  PRIMARY KEY (org_id, customer_id),
  UNIQUE (org_id, email),
  CHECK (length(btrim(name)) > 0),
  CHECK (position('@' IN email) > 1)
);

CREATE TABLE sales.products (
  org_id uuid NOT NULL,
  product_id uuid NOT NULL,
  category_id uuid NOT NULL,
  name text NOT NULL,
  list_price numeric(12, 2) NOT NULL,
  PRIMARY KEY (org_id, product_id),
  UNIQUE (org_id, name),
  FOREIGN KEY (org_id, category_id) REFERENCES sales.categories (org_id, category_id),
  CHECK (length(btrim(name)) > 0),
  CHECK (list_price > 0)
);

CREATE TABLE sales.orders (
  org_id uuid NOT NULL,
  order_id uuid NOT NULL,
  order_ref text NOT NULL,
  customer_id uuid NOT NULL,
  ordered_at date NOT NULL,
  PRIMARY KEY (org_id, order_id),
  UNIQUE (org_id, order_ref),
  FOREIGN KEY (org_id, customer_id) REFERENCES sales.customers (org_id, customer_id)
);

CREATE TABLE sales.order_items (
  org_id uuid NOT NULL,
  order_id uuid NOT NULL,
  product_id uuid NOT NULL,
  quantity integer NOT NULL,
  unit_price numeric(12, 2) NOT NULL,
  PRIMARY KEY (org_id, order_id, product_id),
  FOREIGN KEY (org_id, order_id) REFERENCES sales.orders (org_id, order_id),
  FOREIGN KEY (org_id, product_id) REFERENCES sales.products (org_id, product_id),
  CHECK (quantity > 0),
  CHECK (unit_price > 0)
);

-- Canonical 3NF facts for the demo company. Ayesha lives in Karachi (one row).
-- ORD-2025-012 sold a scanner at 11900 while list_price stays 12500.

INSERT INTO sales.categories (org_id, category_id, name) VALUES
  ('11111111-1111-4111-8111-111111111111', '21111111-1111-4111-8111-111111111111', 'Paper'),
  ('11111111-1111-4111-8111-111111111111', '21111111-1111-4111-8111-111111111112', 'Hardware'),
  ('11111111-1111-4111-8111-111111111111', '21111111-1111-4111-8111-111111111113', 'Furniture');

INSERT INTO sales.customers (org_id, customer_id, name, email, city) VALUES
  ('11111111-1111-4111-8111-111111111111', '31111111-1111-4111-8111-111111111111', 'Ayesha Khan', 'ayesha@example.com', 'Karachi'),
  ('11111111-1111-4111-8111-111111111111', '31111111-1111-4111-8111-111111111112', 'Bilal Ahmed', 'bilal@example.com', 'Lahore'),
  ('11111111-1111-4111-8111-111111111111', '31111111-1111-4111-8111-111111111113', 'Fatima Noor', 'fatima@example.com', 'Islamabad'),
  ('11111111-1111-4111-8111-111111111111', '31111111-1111-4111-8111-111111111114', 'Omar Sheikh', 'omar@example.com', 'Karachi');

INSERT INTO sales.products (org_id, product_id, category_id, name, list_price) VALUES
  ('11111111-1111-4111-8111-111111111111', '41111111-1111-4111-8111-111111111111', '21111111-1111-4111-8111-111111111111', 'Thermal receipt roll', 450),
  ('11111111-1111-4111-8111-111111111111', '41111111-1111-4111-8111-111111111112', '21111111-1111-4111-8111-111111111111', 'Inventory labels', 800),
  ('11111111-1111-4111-8111-111111111111', '41111111-1111-4111-8111-111111111113', '21111111-1111-4111-8111-111111111112', 'Barcode scanner', 12500),
  ('11111111-1111-4111-8111-111111111111', '41111111-1111-4111-8111-111111111114', '21111111-1111-4111-8111-111111111112', 'POS terminal', 45000),
  ('11111111-1111-4111-8111-111111111111', '41111111-1111-4111-8111-111111111115', '21111111-1111-4111-8111-111111111113', 'Shop display stand', 6200);

INSERT INTO sales.orders (org_id, order_id, order_ref, customer_id, ordered_at)
SELECT
  n.org_id,
  ('51111111-1111-4111-8111-' || lpad((row_number() OVER (ORDER BY n.order_ref))::text, 12, '0'))::uuid,
  n.order_ref,
  c.customer_id,
  n.order_date
FROM staging.nf2_orders n
JOIN sales.customers c
  ON c.org_id = n.org_id AND c.email = n.customer_email
WHERE n.org_id = '11111111-1111-4111-8111-111111111111';

INSERT INTO sales.order_items (org_id, order_id, product_id, quantity, unit_price)
SELECT
  i.org_id,
  o.order_id,
  p.product_id,
  i.quantity,
  i.unit_price
FROM staging.nf2_order_items i
JOIN sales.orders o
  ON o.org_id = i.org_id AND o.order_ref = i.order_ref
JOIN sales.products p
  ON p.org_id = i.org_id AND p.name = i.product_name
WHERE i.org_id = '11111111-1111-4111-8111-111111111111';
