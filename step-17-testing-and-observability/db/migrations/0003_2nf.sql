-- 2NF: every non-key column depends on the whole key, not part of it.
-- sales_1nf is keyed by (org_id, order_ref, product_name):
--   category and catalog-ish unit_price depend only on product_name
--   customer_* and order_date depend only on order_ref
-- Split into products, orders, and order lines. Customer city still sits on the order
-- (it depends on the customer, not the order — that is the 3NF leftover).

CREATE TABLE staging.nf2_products (
  org_id uuid NOT NULL,
  product_name text NOT NULL,
  category text NOT NULL,
  list_price numeric(12, 2) NOT NULL,
  PRIMARY KEY (org_id, product_name)
);

CREATE TABLE staging.nf2_orders (
  org_id uuid NOT NULL,
  order_ref text NOT NULL,
  order_date date NOT NULL,
  customer_name text NOT NULL,
  customer_email text NOT NULL,
  customer_city text NOT NULL,
  PRIMARY KEY (org_id, order_ref)
);

CREATE TABLE staging.nf2_order_items (
  org_id uuid NOT NULL,
  order_ref text NOT NULL,
  product_name text NOT NULL,
  quantity integer NOT NULL,
  unit_price numeric(12, 2) NOT NULL,
  PRIMARY KEY (org_id, order_ref, product_name),
  FOREIGN KEY (org_id, order_ref) REFERENCES staging.nf2_orders (org_id, order_ref),
  FOREIGN KEY (org_id, product_name) REFERENCES staging.nf2_products (org_id, product_name),
  CHECK (quantity > 0),
  CHECK (unit_price > 0)
);

INSERT INTO staging.nf2_products (org_id, product_name, category, list_price)
SELECT org_id, product_name, MIN(category), MAX(unit_price)
FROM staging.sales_1nf
GROUP BY org_id, product_name;

INSERT INTO staging.nf2_orders (
  org_id, order_ref, order_date, customer_name, customer_email, customer_city
)
SELECT DISTINCT ON (org_id, order_ref)
  org_id, order_ref, order_date, customer_name, customer_email, customer_city
FROM staging.sales_1nf
ORDER BY org_id, order_ref, order_date;

INSERT INTO staging.nf2_order_items (
  org_id, order_ref, product_name, quantity, unit_price
)
SELECT org_id, order_ref, product_name, quantity, unit_price
FROM staging.sales_1nf;
