CREATE TABLE IF NOT EXISTS welcart_order_delivery (
  order_id BIGINT UNSIGNED PRIMARY KEY,
  requested_date DATE,
  requested_time VARCHAR(64),
  CONSTRAINT welcart_order_delivery_order_fk FOREIGN KEY (order_id) REFERENCES orders(id),
  CHECK (requested_date IS NOT NULL OR requested_time IS NOT NULL)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
