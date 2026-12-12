-- Spreadsheet dump: one row per order line, customer and product facts copied onto every line.
-- A few rows put several products in one cell (breaks 1NF). Same customer has two cities
-- (update anomaly). A product only appears on one order (delete anomaly).

CREATE SCHEMA IF NOT EXISTS staging;

CREATE TABLE staging.flat_sales (
  org_id uuid NOT NULL,
  order_ref text NOT NULL,
  order_date date NOT NULL,
  customer_name text NOT NULL,
  customer_email text NOT NULL,
  customer_city text NOT NULL,
  products text NOT NULL,
  category text NOT NULL,
  unit_price text NOT NULL,
  quantity integer NOT NULL
);

INSERT INTO staging.flat_sales (
  org_id, order_ref, order_date, customer_name, customer_email, customer_city,
  products, category, unit_price, quantity
) VALUES
  ('11111111-1111-4111-8111-111111111111', 'ORD-2025-001', '2025-01-08', 'Ayesha Khan', 'ayesha@example.com', 'Karachi', 'Thermal receipt roll', 'Paper', '450', 12),
  ('11111111-1111-4111-8111-111111111111', 'ORD-2025-001', '2025-01-08', 'Ayesha Khan', 'ayesha@example.com', 'Karachi', 'Inventory labels', 'Paper', '800', 4),
  ('11111111-1111-4111-8111-111111111111', 'ORD-2025-002', '2025-01-22', 'Bilal Ahmed', 'bilal@example.com', 'Lahore', 'Barcode scanner', 'Hardware', '12500', 1),
  ('11111111-1111-4111-8111-111111111111', 'ORD-2025-003', '2025-02-04', 'Fatima Noor', 'fatima@example.com', 'Islamabad', 'POS terminal', 'Hardware', '45000', 1),
  ('11111111-1111-4111-8111-111111111111', 'ORD-2025-003', '2025-02-04', 'Fatima Noor', 'fatima@example.com', 'Islamabad', 'Thermal receipt roll', 'Paper', '450', 20),
  -- 1NF break: two products and two prices in one cell
  ('11111111-1111-4111-8111-111111111111', 'ORD-2025-004', '2025-02-18', 'Omar Sheikh', 'omar@example.com', 'Karachi', 'Thermal receipt roll, Inventory labels', 'Paper, Paper', '450, 800', 1),
  ('11111111-1111-4111-8111-111111111111', 'ORD-2025-005', '2025-03-03', 'Ayesha Khan', 'ayesha@example.com', 'Karachi', 'Barcode scanner', 'Hardware', '12500', 2),
  -- Update anomaly: Ayesha's city is Lahore on later rows, Karachi on earlier ones
  ('11111111-1111-4111-8111-111111111111', 'ORD-2025-006', '2025-03-19', 'Ayesha Khan', 'ayesha@example.com', 'Lahore', 'Inventory labels', 'Paper', '800', 10),
  ('11111111-1111-4111-8111-111111111111', 'ORD-2025-007', '2025-04-02', 'Bilal Ahmed', 'bilal@example.com', 'Lahore', 'Thermal receipt roll', 'Paper', '450', 30),
  ('11111111-1111-4111-8111-111111111111', 'ORD-2025-007', '2025-04-02', 'Bilal Ahmed', 'bilal@example.com', 'Lahore', 'Shop display stand', 'Furniture', '6200', 1),
  ('11111111-1111-4111-8111-111111111111', 'ORD-2025-008', '2025-04-21', 'Omar Sheikh', 'omar@example.com', 'Karachi', 'POS terminal', 'Hardware', '45000', 1),
  ('11111111-1111-4111-8111-111111111111', 'ORD-2025-009', '2025-05-06', 'Fatima Noor', 'fatima@example.com', 'Islamabad', 'Barcode scanner', 'Hardware', '12500', 1),
  ('11111111-1111-4111-8111-111111111111', 'ORD-2025-009', '2025-05-06', 'Fatima Noor', 'fatima@example.com', 'Islamabad', 'Inventory labels', 'Paper', '800', 6),
  ('11111111-1111-4111-8111-111111111111', 'ORD-2025-010', '2025-05-27', 'Ayesha Khan', 'ayesha@example.com', 'Lahore', 'Thermal receipt roll', 'Paper', '450', 8),
  ('11111111-1111-4111-8111-111111111111', 'ORD-2025-011', '2025-06-11', 'Bilal Ahmed', 'bilal@example.com', 'Lahore', 'POS terminal', 'Hardware', '45000', 1),
  ('11111111-1111-4111-8111-111111111111', 'ORD-2025-012', '2025-06-28', 'Omar Sheikh', 'omar@example.com', 'Karachi', 'Barcode scanner', 'Hardware', '11900', 1),
  ('11111111-1111-4111-8111-111111111111', 'ORD-2025-013', '2025-07-09', 'Fatima Noor', 'fatima@example.com', 'Islamabad', 'Thermal receipt roll', 'Paper', '450', 16),
  ('11111111-1111-4111-8111-111111111111', 'ORD-2025-014', '2025-07-24', 'Ayesha Khan', 'ayesha@example.com', 'Lahore', 'POS terminal', 'Hardware', '45000', 1),
  ('11111111-1111-4111-8111-111111111111', 'ORD-2025-015', '2025-08-08', 'Bilal Ahmed', 'bilal@example.com', 'Lahore', 'Inventory labels', 'Paper', '800', 12),
  ('11111111-1111-4111-8111-111111111111', 'ORD-2025-016', '2025-08-26', 'Omar Sheikh', 'omar@example.com', 'Karachi', 'Thermal receipt roll', 'Paper', '450', 24),
  ('11111111-1111-4111-8111-111111111111', 'ORD-2025-017', '2025-09-10', 'Fatima Noor', 'fatima@example.com', 'Islamabad', 'Inventory labels', 'Paper', '800', 5),
  ('11111111-1111-4111-8111-111111111111', 'ORD-2025-018', '2025-09-29', 'Ayesha Khan', 'ayesha@example.com', 'Lahore', 'Barcode scanner', 'Hardware', '12500', 1),
  ('11111111-1111-4111-8111-111111111111', 'ORD-2025-019', '2025-10-14', 'Bilal Ahmed', 'bilal@example.com', 'Lahore', 'Thermal receipt roll', 'Paper', '450', 18),
  ('11111111-1111-4111-8111-111111111111', 'ORD-2025-020', '2025-10-30', 'Omar Sheikh', 'omar@example.com', 'Karachi', 'Inventory labels', 'Paper', '800', 9),
  ('11111111-1111-4111-8111-111111111111', 'ORD-2025-021', '2025-11-12', 'Fatima Noor', 'fatima@example.com', 'Islamabad', 'POS terminal', 'Hardware', '45000', 1),
  ('11111111-1111-4111-8111-111111111111', 'ORD-2025-022', '2025-11-28', 'Ayesha Khan', 'ayesha@example.com', 'Lahore', 'Thermal receipt roll', 'Paper', '450', 14),
  ('11111111-1111-4111-8111-111111111111', 'ORD-2025-023', '2025-12-09', 'Bilal Ahmed', 'bilal@example.com', 'Lahore', 'Barcode scanner', 'Hardware', '12500', 1),
  ('11111111-1111-4111-8111-111111111111', 'ORD-2025-024', '2025-12-20', 'Omar Sheikh', 'omar@example.com', 'Karachi', 'Thermal receipt roll', 'Paper', '450', 40);
