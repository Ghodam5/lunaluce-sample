CREATE TABLE IF NOT EXISTS orders (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  channel VARCHAR(20) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  source_site VARCHAR(190) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  channel_order_id VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  display_number VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  placed_at_utc DATETIME NOT NULL,
  currency CHAR(3) CHARACTER SET ascii NOT NULL,
  amount DECIMAL(14,2) NOT NULL,
  source_hash BINARY(32) NOT NULL,
  imported_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY source_order (channel, source_site, channel_order_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

CREATE TABLE IF NOT EXISTS order_items (
  order_id BIGINT UNSIGNED NOT NULL,
  source_line_id VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  source_product_id VARCHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  source_product_code VARCHAR(100) NOT NULL,
  source_sku VARCHAR(100) NOT NULL,
  product_name VARCHAR(250) NOT NULL,
  quantity INT UNSIGNED NOT NULL CHECK (quantity > 0),
  unit_price DECIMAL(14,2) NOT NULL,
  options JSON NOT NULL,
  PRIMARY KEY (order_id, source_line_id),
  CONSTRAINT order_items_order_fk FOREIGN KEY (order_id) REFERENCES orders(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
