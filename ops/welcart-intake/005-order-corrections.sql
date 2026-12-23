-- 受注ブロックの表。最初に受け付けた内容（orders・order_items など）は書き換えず、ここに重ねる。
CREATE TABLE IF NOT EXISTS ord_revision (
  order_id BIGINT UNSIGNED PRIMARY KEY,
  shop_id VARCHAR(40) CHARACTER SET ascii NOT NULL DEFAULT 'lunaluce',
  latest JSON,            -- Welcartから最後に届いた内容
  latest_digest BINARY(32),
  accepted JSON,          -- スタッフが確認して反映した内容
  accepted_digest BINARY(32),
  lines_changed BOOLEAN NOT NULL DEFAULT FALSE,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;

-- 誰が・いつ・何を直したか。他のブロックへの変更の知らせもこの表を読む。
CREATE TABLE IF NOT EXISTS ord_changes (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  shop_id VARCHAR(40) CHARACTER SET ascii NOT NULL DEFAULT 'lunaluce',
  order_id BIGINT UNSIGNED NOT NULL,
  field VARCHAR(20) CHARACTER SET ascii NOT NULL,
  before_value JSON,
  after_value JSON,       -- NULL は「手直しをやめてWelcartの内容に戻す」
  route VARCHAR(10) CHARACTER SET ascii NOT NULL DEFAULT '',
  note VARCHAR(500) NOT NULL DEFAULT '',
  case_id BIGINT UNSIGNED, -- 顧客対応の記録番号（顧客対応ブロックをつないだ後に入れる）
  changed_by VARCHAR(100) NOT NULL,
  changed_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY ord_changes_order (order_id, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_bin;
