<?php
/**
 * Plugin Name: Luna Luce 検証受注 → OMS v2
 * Description: Hostinger検証店で確定した注文をOMS v2に送信します。
 * Version: 0.4.1
 */

defined( 'ABSPATH' ) || exit;

function luna_oms_intake_test_site() {
	return wp_parse_url( home_url(), PHP_URL_HOST ) === 'methodic-ivory-capybara-47.hostingersite.com';
}

function luna_oms_intake_order( $id ) {
	global $wpdb;

	if ( ! function_exists( 'usces_get_ordercartdata' ) || ! function_exists( 'usces_get_deco_order_id' ) ) {
		throw new RuntimeException( 'Welcartの受注明細を読み出せません。' );
	}

	$row = $wpdb->get_row(
		$wpdb->prepare(
			"SELECT order_date, order_delivery_date, order_delivery_time, order_delivery,
			 CAST(order_item_total_price - order_usedpoint + order_discount +
			 order_shipping_charge + order_cod_fee + order_tax AS DECIMAL(14,2)) AS total
			 FROM {$wpdb->prefix}usces_order WHERE ID = %d",
			$id
		),
		ARRAY_A
	);
	$cart = usces_get_ordercartdata( $id );
	if ( ! $row || ! is_array( $cart ) || ! $cart ) {
		throw new RuntimeException( '保存済みの注文または明細がありません。' );
	}

	$lines = array();
	foreach ( $cart as $line ) {
		$quantity = (float) $line['quantity'];
		if ( ! is_finite( $quantity ) || floor( $quantity ) !== $quantity || $quantity < 1 || $quantity > 1000000 ) {
			throw new RuntimeException( '数量をそのまま取り込めません。' );
		}
		$price = (string) $line['price'];
		if ( ! preg_match( '/\A([0-9]{1,12})(?:\.([0-9]{1,2}))?\z/', $price, $parts ) ) {
			throw new RuntimeException( '単価の書式が不明です。' );
		}
		$lines[] = array(
			'id'          => (string) $line['cart_id'],
			'productId'   => (string) $line['post_id'],
			'productCode' => (string) $line['item_code'],
			'sku'         => (string) $line['sku'],
			'name'        => (string) $line['item_name'],
			'quantity'    => (int) $quantity,
			'unitPrice'   => $parts[1] . '.' . str_pad( $parts[2] ?? '', 2, '0' ),
			'options'     => (object) $line['options'],
		);
	}

	$delivery_date = trim( (string) $row['order_delivery_date'] );
	$delivery_time = (string) $row['order_delivery_time'];
	// Welcart stores this placeholder when the chosen delivery method has no schedule choices.
	$no_preference = array( '', 'Non-request', __( 'Non-request', 'usces_dual' ), 'There is not a choice.',
		'指定できません', __( 'There is not a choice.', 'usces' ) );
	$ship_to = function_exists( 'wel_safe_unserialize' ) ? wel_safe_unserialize( $row['order_delivery'] ) : null;
	$shipment = null;
	if ( is_array( $ship_to ) && in_array( $ship_to['country'] ?? 'JP', array( '', 'JP' ), true ) ) {
		$postal_code = trim( (string) ( $ship_to['zipcode'] ?? '' ) );
		$name = trim( ( $ship_to['name1'] ?? '' ) . ' ' . ( $ship_to['name2'] ?? '' ) );
		$address = trim( ( $ship_to['pref'] ?? '' ) . ( $ship_to['address1'] ?? '' ) . ( $ship_to['address2'] ?? '' ) );
		$phone = trim( (string) ( $ship_to['tel'] ?? '' ) );
		if ( preg_match( '/\A[0-9]{3}-?[0-9]{4}\z/', $postal_code ) && $name && $address && $phone ) {
			$shipment = array(
				'postalCode' => $postal_code,
				'name'       => $name,
				'address'    => $address,
				'building'   => trim( (string) ( $ship_to['address3'] ?? '' ) ),
				'phone'      => $phone,
			);
		}
	}

	return array(
		'version'       => 1,
		'source'        => wp_parse_url( home_url(), PHP_URL_HOST ),
		'orderId'       => (string) $id,
		'displayNumber' => (string) usces_get_deco_order_id( $id ),
		'placedAt'      => get_gmt_from_date( $row['order_date'], 'Y-m-d\TH:i:s' ) . '.000Z',
		'currency'      => 'JPY',
		'amount'        => (string) $row['total'],
		'lines'         => $lines,
		'delivery'      => array(
			'date' => $delivery_date === '0000-00-00' || in_array( $delivery_date, $no_preference, true ) ? null : $delivery_date,
			'time' => in_array( $delivery_time, $no_preference, true ) ? null : $delivery_time,
		),
		'shipment'      => $shipment,
	);
}

function luna_oms_intake_result( $id, &$outcome ) {
	global $wpdb;

	$outcome = 'retry';
	if ( $id < 1001 ) {
		return 'この注文番号は連携対象外です。';
	}
	$token = defined( 'LUNA_OMS_INTAKE_TOKEN' ) ? LUNA_OMS_INTAKE_TOKEN : get_option( 'luna_oms_intake_qa_key', '' );
	if ( ! is_string( $token ) || ! preg_match( '/\A[a-f0-9]{64}\z/', $token ) ) {
		return '連携用のキーが設定されていません。';
	}
	if ( false === $wpdb->query( 'START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY' ) ) {
		return '受注と明細を同じ時点のデータとして読み出せません。';
	}
	try {
		$order = luna_oms_intake_order( $id );
	} finally {
		$wpdb->query( 'ROLLBACK' );
	}
	$body = wp_json_encode( $order, JSON_UNESCAPED_UNICODE );
	if ( false === $body ) {
		return '受注をJSONに変換できませんでした。';
	}

	$response = wp_safe_remote_post(
		'https://oms-v2.srv2050136.hstgr.cloud/welcart-intake/v1/orders',
		array(
			'headers'             => array( 'Authorization' => 'Bearer ' . $token, 'Content-Type' => 'application/json' ),
			'body'                => $body,
			'timeout'             => 10,
			'redirection'         => 0,
			'limit_response_size' => 4096,
		)
	);
	if ( is_wp_error( $response ) ) {
		return 'OMSへの通信に失敗しました。時間をおいて再送してください。';
	}
	$status = wp_remote_retrieve_response_code( $response );
	$result = json_decode( wp_remote_retrieve_body( $response ), true )['result'] ?? '';
	if ( 201 === $status && 'created' === $result ) {
		$outcome = 'stored';
		return '注文' . $order['displayNumber'] . 'をOMSのデータベースに保存しました。';
	}
	if ( 200 === $status && 'duplicate' === $result ) {
		$outcome = 'stored';
		return '同じ注文がすでに保存されています。件数は増えていません。';
	}
	if ( 409 === $status && 'conflict' === $result ) {
		$outcome = 'conflict';
		return '保存済み注文と内容が異なります。上書きせず保留しました。';
	}
	return 'OMSから保存の確認が取れませんでした。応答コード ' . $status;
}

function luna_oms_intake_job( $id ) {
	return 'luna_oms_intake_pending_' . $id;
}

add_action( 'usces_action_reg_orderdata', function ( $args ) {
	if ( ! luna_oms_intake_test_site() ) {
		return;
	}
	$id = absint( $args['order_id'] ?? 0 );
	if ( $id > 1001 ) {
		add_option( luna_oms_intake_job( $id ), time(), '', false );
	}
} );

add_filter( 'cron_schedules', function ( $schedules ) {
	$schedules['luna_oms_intake_minute'] = array( 'interval' => 60, 'display' => 'Luna Luce OMS受注連携' );
	return $schedules;
} );

add_action( 'init', function () {
	if ( luna_oms_intake_test_site() && ! wp_next_scheduled( 'luna_oms_intake_drain' ) ) {
		wp_schedule_event( time() + 15, 'luna_oms_intake_minute', 'luna_oms_intake_drain' );
	}
} );

add_action( 'luna_oms_intake_drain', function () {
	global $wpdb;
	if ( ! luna_oms_intake_test_site() ) {
		return;
	}
	$prefix = 'luna_oms_intake_pending_';
	$jobs = $wpdb->get_col( $wpdb->prepare(
		"SELECT option_name FROM {$wpdb->options}
		 WHERE option_name LIKE %s AND CAST(option_value AS UNSIGNED) BETWEEN 1 AND %d
		 ORDER BY CAST(option_value AS UNSIGNED), option_id LIMIT 4",
		$wpdb->esc_like( $prefix ) . '%',
		time()
	) );
	foreach ( $jobs as $job ) {
		$id = absint( substr( $job, strlen( $prefix ) ) );
		if ( $id <= 1001 || $job !== luna_oms_intake_job( $id ) ) {
			continue;
		}
		update_option( $job, time() + 180, false );
		try {
			luna_oms_intake_result( $id, $outcome );
			if ( 'stored' === $outcome ) {
				delete_option( $job );
			} elseif ( 'conflict' === $outcome ) {
				update_option( $job, 'conflict', false );
			}
		} catch ( Throwable $error ) {
			// Keep the job for the next attempt without logging order contents.
		}
	}
} );

add_action( 'admin_menu', function () {
	if ( ! luna_oms_intake_test_site() ) {
		return;
	}
	add_management_page( 'OMS受注連携の確認', 'OMS受注連携の確認', 'manage_options', 'luna-oms-intake-qa', function () {
		if ( ! current_user_can( 'manage_options' ) || ! luna_oms_intake_test_site() ) {
			wp_die( '操作権限がありません。', '', array( 'response' => 403 ) );
		}
		echo '<div class="wrap"><h1>OMS受注連携の確認</h1>';
		if ( 'POST' === $_SERVER['REQUEST_METHOD'] ) {
			check_admin_referer( 'luna_oms_intake_send' );
			if ( isset( $_POST['luna_oms_intake_key'] ) && ! defined( 'LUNA_OMS_INTAKE_TOKEN' ) ) {
				$key = is_string( $_POST['luna_oms_intake_key'] ) ? wp_unslash( $_POST['luna_oms_intake_key'] ) : '';
				if ( preg_match( '/\A[a-f0-9]{64}\z/', $key ) ) {
					update_option( 'luna_oms_intake_qa_key', $key, false );
					$message = '受注連携キーを保存しました。';
				} else {
					$message = '受注連携キーの形式を確認してください。';
				}
			} else {
				try {
					$id = absint( $_POST['luna_oms_order_id'] ?? 0 );
					$message = luna_oms_intake_result( $id, $outcome );
					if ( 'stored' === $outcome ) {
						delete_option( luna_oms_intake_job( $id ) );
					}
				} catch ( RuntimeException $error ) {
					$message = $error->getMessage();
				} catch ( Throwable $error ) {
					$message = '受注を読み出せませんでした。';
				}
			}
			echo '<p role="status">' . esc_html( $message ) . '</p>';
		}
		if ( ! defined( 'LUNA_OMS_INTAKE_TOKEN' ) ) {
			echo '<form method="post"><label for="luna-oms-intake-key">受注連携キー</label> ';
			echo '<input id="luna-oms-intake-key" type="password" name="luna_oms_intake_key" required autocomplete="new-password" maxlength="64">';
			wp_nonce_field( 'luna_oms_intake_send' );
			submit_button( 'キーを保存する' );
			echo '</form>';
		}
		echo '<p>検証店の新規注文は自動でOMS v2へ送信します。保存済みの注文はここから再送できます。</p><form method="post">';
		echo '<label for="luna-oms-order-id">Welcart注文番号</label> ';
		echo '<input id="luna-oms-order-id" type="text" inputmode="numeric" pattern="[0-9]+" name="luna_oms_order_id" required>';
		wp_nonce_field( 'luna_oms_intake_send' );
		submit_button( '指定した注文を送信・再送する' );
		echo '</form></div>';
	} );
} );
