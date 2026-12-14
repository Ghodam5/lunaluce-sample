<?php
/**
 * Plugin Name: Luna Luce OMS 検証店の刺繍
 * Version: 1.1.0
 */

defined( 'ABSPATH' ) || exit;
if ( 'methodic-ivory-capybara-47.hostingersite.com' !== wp_parse_url( home_url(), PHP_URL_HOST ) ) {
	return;
}

const LUNA_EMB_TEXT = '名入れのお名前';
const LUNA_EMB_VERSION = '刺繍受付版';

function luna_emb_profile( $input ) {
	if ( ! is_array( $input ) || ! is_string( $input['id'] ?? null ) || ! is_string( $input['name'] ?? null ) ||
		! preg_match( '/\A[A-Za-z0-9-]{1,64}\z/', $input['id'] ) || '' === sanitize_text_field( $input['name'] ) ||
		mb_strlen( $input['name'], 'UTF-8' ) > 50 || ! in_array( $input['mode'] ?? '', array( 'letter', 'free', 'phrase' ), true ) ) {
		throw new RuntimeException( 'OMSで刺繍の種類を確認してください。' );
	}
	$mode = $input['mode'];
	$charset = $input['charset'] ?? '';
	if ( ! in_array( $charset, array( '', 'latin' ), true ) || ( 'phrase' === $mode && '' !== $charset ) ) {
		throw new RuntimeException( '刺繍に使える文字の範囲を確認してください。' );
	}
	$included = $input['included'] ?? null;
	$max = $input['max'] ?? null;
	$fee = $input['fee'] ?? null;
	$phrases = $input['phrases'] ?? null;
	if ( ! is_int( $included ) || ! is_int( $max ) || ! is_int( $fee ) || ! is_array( $phrases ) ||
		$max < 1 || $max > 200 || $included < 0 || $included > $max || $fee < 0 || $fee > 10000 ) {
		throw new RuntimeException( '刺繍の文字数と追加料金を確認してください。' );
	}
	if ( 'phrase' === $mode ) {
		if ( ! $phrases || count( $phrases ) > 30 || 100 !== $max || 0 !== $fee || 0 !== $included ) {
			throw new RuntimeException( '刺繍の定型文を確認してください。' );
		}
		foreach ( $phrases as $phrase ) {
			if ( ! is_string( $phrase ) || '' === $phrase || $phrase !== sanitize_text_field( $phrase ) ||
				mb_strlen( $phrase, 'UTF-8' ) > 100 || '#NONE#' === $phrase ) {
				throw new RuntimeException( '定型文を確認してください。1行100文字までです。' );
			}
		}
		if ( count( $phrases ) !== count( array_unique( $phrases ) ) ) {
			throw new RuntimeException( '同じ定型文が複数あります。' );
		}
	}
	if ( ( 'letter' === $mode && ( 1 !== $max || 1 !== $included || 0 !== $fee ) ) || ( 'phrase' !== $mode && $phrases ) ) {
		throw new RuntimeException( '刺繍の入力形式と条件を確認してください。' );
	}
	$rule = array( 'id' => $input['id'], 'name' => sanitize_text_field( $input['name'] ), 'mode' => $mode,
		'included' => $included, 'max' => $max, 'fee' => $fee, 'phrases' => array_values( $phrases ) );
	if ( 'latin' === $charset ) {
		$rule['charset'] = $charset;
	}
	return $rule;
}

function luna_emb_save_options( $post_id, $profile ) {
	$choices = 'phrase' === $profile['mode'] ? implode( "\n", $profile['phrases'] ) : '';
	$means = 'phrase' === $profile['mode'] ? 0 : ( 'letter' === $profile['mode'] ? 2 : 5 );
	$opts = (array) wel_get_opts( $post_id, 'name', false );
	$wanted = array(
		LUNA_EMB_TEXT => array( 'means' => $means, 'value' => $choices, 'sort' => 0 ),
		LUNA_EMB_VERSION => array( 'means' => 2, 'value' => '', 'sort' => 1 ),
	);
	foreach ( $wanted as $name => $value ) {
		$option = array_merge( $value, array( 'name' => $name, 'code' => $name, 'essential' => 1 ) );
		if ( isset( $opts[ $name ] ) ) {
			wel_update_opt_data_by_id( $opts[ $name ]['meta_id'], $post_id, $option );
		} else {
			wel_add_opt_data( $post_id, $option );
		}
	}
	$saved = (array) wel_get_opts( $post_id, 'name', false );
	foreach ( $wanted as $name => $option ) {
		if ( ! isset( $saved[ $name ] ) || 1 !== (int) $saved[ $name ]['essential'] ||
			(int) $saved[ $name ]['means'] !== $option['means'] ||
			str_replace( "\r\n", "\n", $saved[ $name ]['value'] ?? '' ) !== $option['value'] ) {
			throw new RuntimeException( 'Welcartの商品オプションを保存できませんでした。' );
		}
	}
}

function luna_emb_rule( $post_id ) {
	$managed = get_post_meta( (int) $post_id, '_luna_oms_hostinger_catalog', true );
	return is_array( $managed ) ? ( $managed['embroidery'] ?? null ) : null;
}

function luna_emb_quote( $rule, $sku, $text, $version ) {
	if ( ! is_array( $rule ) || ! isset( $rule['prices'][ $sku ] ) || ! is_string( $version ) || $version !== $rule['version'] ||
		! is_string( $text ) || ! preg_match( '/\S/u', $text ) || ! preg_match( '/\A[^\x00-\x08\x0B-\x1F\x7F]*\z/u', $text ) ) {
		return null;
	}
	$chars = mb_strlen( $text, 'UTF-8' );
	if ( 'latin' === ( $rule['charset'] ?? '' ) && ! preg_match( '/\A[A-Za-z]+\z/', $text ) ) {
		return null;
	}
	if ( $chars > $rule['max'] || ( 'letter' === $rule['mode'] && 1 !== $chars ) ||
		( 'phrase' === $rule['mode'] && ! in_array( $text, $rule['phrases'], true ) ) ) {
		return null;
	}
	return $rule['prices'][ $sku ] + max( 0, $chars - $rule['included'] ) * $rule['fee'];
}

add_filter( 'usces_filter_in_serialize', static function ( $record, $id, $sku ) {
	if ( ! luna_emb_rule( $id ) ) {
		return $record;
	}
	$key = urlencode( LUNA_EMB_TEXT );
	$text = $record[ $id ][ $sku ][ $key ] ?? null;
	if ( is_string( $text ) ) {
		$record[ $id ][ $sku ][ $key ] = urlencode( str_replace( array( "\r\n", "\r" ), "\n", urldecode( $text ) ) );
	}
	return $record;
}, 10, 3 );

function luna_emb_option_name( $id, $sku, $option ) {
	return 'itemOption[' . (int) $id . '][' . urlencode( $sku ) . '][' . urlencode( $option ) . ']';
}

add_filter( 'usces_filter_the_itemOption', static function ( $html, $options, $name, $label, $id, $sku ) {
	$rule = luna_emb_rule( $id );
	if ( ! $rule ) {
		return $html;
	}
	if ( LUNA_EMB_VERSION === $name ) {
		return '<input type="hidden" name="' . esc_attr( luna_emb_option_name( $id, $sku, $name ) ) .
			'" value="' . esc_attr( $rule['version'] ) . '">';
	}
	if ( LUNA_EMB_TEXT === $name && 'free' === $rule['mode'] ) {
		$html .= '<small>基本価格に' . (int) $rule['included'] . '文字・上限' . (int) $rule['max'] .
			'文字・超過1文字につき1個あたり' . (int) $rule['fee'] . '円。追加料金はカートでご確認ください。</small>';
	}
	if ( LUNA_EMB_TEXT === $name && 'latin' === ( $rule['charset'] ?? '' ) ) {
		$html .= '<small>半角英字（A–Z、a–z）だけで入力してください。</small>';
	}
	return $html;
}, 10, 6 );

add_filter( 'usces_filter_incart_check', static function ( $messages, $id, $sku ) {
	$rule = luna_emb_rule( $id );
	if ( ! $rule ) {
		return $messages;
	}
	$values = $_POST['itemOption'][ $id ][ $sku ] ?? array();
	$text = $values[ urlencode( LUNA_EMB_TEXT ) ] ?? null;
	$version = $values[ urlencode( LUNA_EMB_VERSION ) ] ?? null;
	$text = is_string( $text ) ? str_replace( array( "\r\n", "\r" ), "\n", wp_unslash( $text ) ) : null;
	if ( null === luna_emb_quote( $rule, urldecode( $sku ), $text, $version ) ) {
		$hint = 'latin' === ( $rule['charset'] ?? '' ) ? '半角英字（A–Z、a–z）と文字数を確認してください。' :
			'刺繍内容と文字数を確認してください。';
		$messages[ $id ][ $sku ] = ( $messages[ $id ][ $sku ] ?? '' ) .
			'商品を開き直し、' . $hint . '<br />';
	}
	return $messages;
}, 10, 3 );

function luna_emb_quote_options( $id, $sku, $options ) {
	$rule = luna_emb_rule( $id );
	if ( ! $rule ) {
		return null;
	}
	$text = $options[ urlencode( LUNA_EMB_TEXT ) ] ?? null;
	$version = $options[ urlencode( LUNA_EMB_VERSION ) ] ?? null;
	return luna_emb_quote( $rule, $sku, is_string( $text ) ? urldecode( $text ) : null,
		is_string( $version ) ? urldecode( $version ) : null );
}

add_filter( 'usces_filter_realprice', static function ( $price, $serial ) {
	$record = is_string( $serial ) ? wel_safe_unserialize( $serial ) : null;
	if ( ! is_array( $record ) || 1 !== count( $record ) ) {
		return $price;
	}
	$id = array_key_first( $record );
	$skus = $record[ $id ];
	if ( ! is_array( $skus ) || 1 !== count( $skus ) ) {
		return $price;
	}
	$key = array_key_first( $skus );
	return luna_emb_quote_options( $id, urldecode( (string) $key ), $skus[ $key ] ) ?? $price;
}, 20, 2 );

function luna_emb_cart_check( $message, $cart ) {
	foreach ( $cart as $line ) {
		$id = $line['post_id'];
		if ( ! luna_emb_rule( $id ) ) {
			continue;
		}
		$quote = luna_emb_quote_options( $id, urldecode( (string) $line['sku'] ), $line['options'] );
		if ( null === $quote || (float) $line['price'] !== (float) $quote ) {
			return $message . '刺繍の条件または金額が変わった商品があります。カートからその明細を外し、商品ページから入れ直してください。<br />';
		}
	}
	return $message;
}
add_filter( 'usces_filter_cart_check', static function ( $message ) {
	global $usces;
	return luna_emb_cart_check( $message, $usces->cart->get_cart() );
} );
add_filter( 'usces_filter_purchase_recheck', static function ( $message, $entry, $cart ) {
	return luna_emb_cart_check( $message, $cart );
}, 10, 3 );
