#!/usr/bin/env bash
set -euo pipefail
umask 077
cd -- "$(dirname -- "$0")"

db=oms-v2-db-1
net=oms-v2_oms-v2-db
if [[ $(docker inspect -f '{{.Config.Image}}' "$db") != mysql:8.4* ]]; then
  echo 'Expected the existing OMS v2 MySQL 8.4 container.' >&2
  exit 1
fi
subnet=$(docker network inspect -f '{{range .IPAM.Config}}{{println .Subnet}}{{end}}' "$net")
if [[ ! $subnet =~ ^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+/[0-9]{1,2}$ ]]; then
  echo 'Expected a single IPv4 database subnet.' >&2
  exit 1
fi

if [[ ! -f secrets/intake_token ]] || ! grep -Eqx '[a-f0-9]{64}' secrets/intake_token; then
  echo 'Set the shared intake token in secrets/intake_token before deployment.' >&2
  exit 1
fi

mysql_admin() {
  docker exec -i "$db" sh -c 'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" exec mysql -uroot --default-character-set=utf8mb4 -N "$@"' sh "$@"
}

count=$(mysql_admin -e "SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA='oms';" </dev/null)
if [[ $count != 0 ]]; then
  if [[ ${1:-} != --prepared-schema ]] ||
     [[ $(mysql_admin -e 'SHOW TABLES FROM oms;' </dev/null) != $'order_items\norders' ]] ||
     [[ $(mysql_admin -e 'SELECT (SELECT COUNT(*) FROM oms.orders) + (SELECT COUNT(*) FROM oms.order_items);' </dev/null) != 0 ]]; then
    echo 'OMS already has other tables or data. Compare the existing schema before installing.' >&2
    exit 1
  fi
fi

docker compose -p welcart-mysql-intake build
docker cp "$db":/var/lib/mysql/ca.pem mysql-ca.pem
chmod 0444 mysql-ca.pem
install -d -m 0700 backups
backup="backups/oms-before-intake-$(date -u +%Y%m%dT%H%M%SZ).sql"
docker exec "$db" sh -c 'MYSQL_PWD="$MYSQL_ROOT_PASSWORD" exec mysqldump -uroot --single-transaction --no-tablespaces --databases oms' > "$backup"
test -s "$backup"

if [[ -e secrets/db_password ]]; then
  echo 'A database password file already exists. Inspect the previous deployment.' >&2
  exit 1
fi

if [[ $(mysql_admin -e "SELECT COUNT(*) FROM mysql.user WHERE User='welcart_intake';" </dev/null) != 0 ]]; then
  echo 'The service account already exists. Inspect the previous deployment.' >&2
  exit 1
fi

openssl rand -hex 32 > secrets/db_password
chmod 0400 secrets/db_password secrets/intake_token
chown 1000:1000 secrets/db_password secrets/intake_token

mysql_admin oms < 001-orders.sql
mysql_admin oms < 002-order-delivery.sql
mysql_admin oms < 003-order-shipment.sql
mysql_admin oms < 004-order-state.sql
mysql_admin oms < 005-order-corrections.sql
{
  printf "CREATE USER 'welcart_intake'@'%s' IDENTIFIED BY '%s' REQUIRE SSL;\n" "$subnet" "$(<secrets/db_password)"
  printf "GRANT SELECT, INSERT ON oms.orders TO 'welcart_intake'@'%s';\n" "$subnet"
  printf "GRANT SELECT, INSERT ON oms.order_items TO 'welcart_intake'@'%s';\n" "$subnet"
  printf "GRANT SELECT, INSERT ON oms.welcart_order_delivery TO 'welcart_intake'@'%s';\n" "$subnet"
  printf "GRANT SELECT, INSERT ON oms.welcart_order_shipment TO 'welcart_intake'@'%s';\n" "$subnet"
  printf "GRANT SELECT, INSERT, UPDATE ON oms.welcart_order_state TO 'welcart_intake'@'%s';\n" "$subnet"
  printf "GRANT SELECT, INSERT, UPDATE ON oms.ord_revision TO 'welcart_intake'@'%s';\n" "$subnet"
  printf "GRANT SELECT, INSERT ON oms.ord_changes TO 'welcart_intake'@'%s';\n" "$subnet"
} | mysql_admin

docker compose -p welcart-mysql-intake up -d
