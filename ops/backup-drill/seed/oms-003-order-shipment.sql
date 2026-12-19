CREATE TABLE IF NOT EXISTS welcart_order_shipment (
  order_id BIGINT UNSIGNED PRIMARY KEY,
  destination JSON NOT NULL,
  CONSTRAINT welcart_order_shipment_order_fk FOREIGN KEY (order_id) REFERENCES orders(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
