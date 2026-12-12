-- 1NF: one value per cell, no repeating groups.
-- The flat row "Thermal receipt roll, Inventory labels" becomes two rows.
-- Customer and product facts are still copied onto every line (2NF/3NF still broken).

CREATE TABLE staging.sales_1nf (
  org_id uuid NOT NULL,
  order_ref text NOT NULL,
  order_date date NOT NULL,
  customer_name text NOT NULL,
  customer_email text NOT NULL,
  customer_city text NOT NULL,
  product_name text NOT NULL,
  category text NOT NULL,
  unit_price numeric(12, 2) NOT NULL,
  quantity integer NOT NULL,
  PRIMARY KEY (org_id, order_ref, product_name)
);

INSERT INTO staging.sales_1nf (
  org_id, order_ref, order_date, customer_name, customer_email, customer_city,
  product_name, category, unit_price, quantity
)
SELECT
  org_id,
  order_ref,
  order_date,
  customer_name,
  customer_email,
  customer_city,
  products,
  category,
  unit_price::numeric,
  quantity
FROM staging.flat_sales
WHERE products NOT LIKE '%,%';

-- The one repeating-group row: two products, quantity 1 each (the cell could not say otherwise).
INSERT INTO staging.sales_1nf (
  org_id, order_ref, order_date, customer_name, customer_email, customer_city,
  product_name, category, unit_price, quantity
) VALUES
  ('11111111-1111-4111-8111-111111111111', 'ORD-2025-004', '2025-02-18', 'Omar Sheikh', 'omar@example.com', 'Karachi', 'Thermal receipt roll', 'Paper', 450, 1),
  ('11111111-1111-4111-8111-111111111111', 'ORD-2025-004', '2025-02-18', 'Omar Sheikh', 'omar@example.com', 'Karachi', 'Inventory labels', 'Paper', 800, 1);
