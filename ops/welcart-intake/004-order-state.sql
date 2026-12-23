-- Mutable facts about an order. Unlike orders/order_items these follow later changes in Welcart.
CREATE TABLE IF NOT EXISTS welcart_order_state (
  order_id BIGINT UNSIGNED PRIMARY KEY,
  payment_method VARCHAR(100) NOT NULL DEFAULT '',
  payment VARCHAR(10) CHARACTER SET ascii NOT NULL DEFAULT 'none',
  cancelled BOOLEAN NOT NULL DEFAULT FALSE,
  changed BOOLEAN NOT NULL DEFAULT FALSE,
  note TEXT NOT NULL,
  overseas VARCHAR(10),
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT welcart_order_state_order_fk FOREIGN KEY (order_id) REFERENCES orders(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
