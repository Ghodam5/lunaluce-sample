<?php
/**
 * Plugin Name: ルナ・ルーチェ 納品書・領収書のリンク（マイページ）
 *
 * Welcartの会員の購入履歴に、注文ごとの「納品書・領収書」リンクを出す。
 * wp-config.php に LUNALUCE_RECEIPT_API（書類サーバーのURL）と LUNALUCE_RECEIPT_TOKEN（合言葉）を置く。値はここに書かない。
 * 聞くのは、ログイン中の会員本人の購入履歴にある注文だけ。サーバーが応えないときはリンクを出さないだけで、画面は変わらない。
 */

defined( 'ABSPATH' ) || exit;

function lunaluce_receipt_links( $history ) {
	global $lunaluce_receipt_urls;
	$lunaluce_receipt_urls = array();
	if ( ! defined( 'LUNALUCE_RECEIPT_API' ) || ! defined( 'LUNALUCE_RECEIPT_TOKEN' ) || ! is_array( $history ) || ! $history ) {
		return $history;
	}
	$ids = array();
	foreach ( array_slice( $history, 0, 100 ) as $order ) {
		$ids[] = (string) (int) $order['ID'];
	}
	$response = wp_remote_post(
		LUNALUCE_RECEIPT_API . '/api/links',
		array(
			'timeout' => 3,
			'headers' => array(
				'Authorization' => 'Bearer ' . LUNALUCE_RECEIPT_TOKEN,
				'Content-Type'  => 'application/json',
			),
			'body'    => wp_json_encode( array( 'orderIds' => $ids ) ),
		)
	);
	if ( 200 === (int) wp_remote_retrieve_response_code( $response ) ) {
		$data = json_decode( wp_remote_retrieve_body( $response ), true );
		if ( isset( $data['links'] ) && is_array( $data['links'] ) ) {
			$lunaluce_receipt_urls = $data['links'];
		}
	}
	return $history;
}
add_filter( 'usces_filter_get_member_history', 'lunaluce_receipt_links' );

function lunaluce_receipt_row( $html, $order, $columns ) {
	global $lunaluce_receipt_urls;
	$id = (string) (int) $order['ID'];
	if ( empty( $lunaluce_receipt_urls[ $id ] ) ) {
		return $html;
	}
	return $html . '<tr><td class="lunaluce-receipt" colspan="' . (int) $columns . '"><a href="'
		. esc_url( $lunaluce_receipt_urls[ $id ] ) . '" target="_blank" rel="noopener noreferrer">納品書・領収書</a></td></tr>';
}
add_filter( 'usces_filter_member_history_header', 'lunaluce_receipt_row', 10, 3 );
