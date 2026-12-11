-- Public CI fixture. All rows and identifiers are generated for regression tests.
CREATE OR REPLACE TABLE fiat_transactions AS
SELECT
  printf('CI-%03d', i) AS fiat_order_id,
  CASE WHEN i <= 5 THEN 'wire_transfer' WHEN i <= 9 THEN 'ach' ELSE 'card' END AS channel,
  (100 + i * 17.25)::DECIMAL(18, 2) AS amount,
  CASE WHEN i <= 12 THEN 'USD' ELSE 'EUR' END AS currency,
  CASE WHEN i <= 9 OR i > 12 THEN 'completed' ELSE 'pending' END AS status
FROM range(1, 26) AS source(i);
