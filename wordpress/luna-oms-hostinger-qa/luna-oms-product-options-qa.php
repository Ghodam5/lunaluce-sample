<?php
/**
 * Plugin Name: Luna Luce OMS 検証商品の注文欄
 * Version: 1.1.0
 */

defined( 'ABSPATH' ) || exit;
if ( 'methodic-ivory-capybara-47.hostingersite.com' !== wp_parse_url( home_url(), PHP_URL_HOST ) ) {
	return;
}

const LUNA_HQ_OPTIONS_VERSION = '注文欄の受付版';

function luna_hqo_fee( $fee ) {
	if ( null === $fee ) {
		return null;
	}
	if ( ! is_array( $fee ) || ! is_int( $fee['amt'] ?? null ) || $fee['amt'] < 0 || $fee['amt'] > 100000 ||
		! in_array( $fee['per'] ?? '', array( 'unit', 'order' ), true ) ) {
		throw new RuntimeException( '選択肢の追加料金を確認してください。' );
	}
	return array( 'amount' => $fee['amt'], 'unit' => 'unit' === $fee['per'], 'quote' => ! empty( $fee['from'] ) );
}

function luna_hqo_over( $over ) {
	if ( null === $over ) {
		return null;
	}
	if ( ! is_array( $over ) || ! is_int( $over['base'] ?? null ) || ! is_int( $over['per'] ?? null ) ||
		$over['base'] < 0 || $over['base'] > 100000 || $over['per'] < 0 || $over['per'] > 10000 ) {
		throw new RuntimeException( '文字数超過の追加料金を確認してください。' );
	}
	return array( 'base' => $over['base'], 'per' => $over['per'], 'unit' => ! empty( $over['perUnit'] ) );
}

function luna_hqo_profile( $product ) {
	$min = filter_var( $product['minq'] ?? 1, FILTER_VALIDATE_INT, array( 'options' => array( 'min_range' => 1, 'max_range' => 9999 ) ) );
	$source = $product['spec']['fields'] ?? array();
	if ( false === $min || ! is_array( $source ) || ! array_is_list( $source ) || count( $source ) > 30 ) {
		throw new RuntimeException( '最低数量と注文時の入力欄を確認してください。' );
	}
	if ( ! $source && 1 === $min ) {
		return null;
	}
	$fields = array();
	$labels = array( LUNA_HQ_OPTIONS_VERSION, '名入れのお名前', '刺繍受付版' );
	foreach ( $source as $field ) {
		$label = sanitize_text_field( $field['label'] ?? '' );
		$type = match ( $field['form'] ?? '' ) {
			'選択（1つ）' => 'select',
			'テキスト1行' => 'text',
			'テキスト複数行' => 'area',
			default => '',
		};
		if ( ! $type || ! $label || mb_strlen( $label, 'UTF-8' ) > 200 || in_array( $label, $labels, true ) ) {
			throw new RuntimeException( '注文欄の名前と形式を確認してください。' );
		}
		$labels[] = $label;
		$limit = $field['lim'] ?? null;
		$over = luna_hqo_over( $field['over'] ?? null );
		if ( ( $limit !== null && ( ! is_int( $limit ) || $limit < 1 || $limit > 1000 ) ) ||
			( $over && ( ! $limit || 'select' === $type ) ) ) {
			throw new RuntimeException( $label . 'の文字数を確認してください。' );
		}
		$choices = array();
		if ( 'select' === $type ) {
			$opts = $field['opts'] ?? array();
			if ( ! $opts && ! empty( $field['hqChoices'] ) ) {
				$lines = preg_split( '/\R/u', trim( $field['hqChoices'] ), -1, PREG_SPLIT_NO_EMPTY );
				$opts = array_map( static fn( $text ) => array( 't' => $text ), $lines );
			}
			if ( ! is_array( $opts ) || ! $opts || count( $opts ) > 80 ) {
				throw new RuntimeException( 'サイトビルダーで「' . $label . '」の選択肢を入力してください。' );
			}
			foreach ( $opts as $opt ) {
				$text = sanitize_text_field( $opt['full'] ?? $opt['t'] ?? '' );
				if ( '' === $text || mb_strlen( $text, 'UTF-8' ) > 250 || '#NONE#' === $text ||
					isset( $choices[ $text ] ) || ! empty( $opt['over'] ) ) {
					throw new RuntimeException( '「' . $label . '」の選択肢と料金を確認してください。' );
				}
				$choices[ $text ] = array( 'text' => $text, 'fee' => luna_hqo_fee( $opt['fee'] ?? null ) );
			}
		}
		$fields[] = array(
			'id' => substr( hash( 'sha256', ( $field['k'] ?? '' ) . "\n" . $label ), 0, 16 ),
			'label' => $label, 'type' => $type, 'required' => ! empty( $field['req'] ),
			'limit' => $limit, 'choices' => array_values( $choices ), 'over' => $over,
			'role' => sanitize_key( $field['role'] ?? '' ), 'hint' => sanitize_text_field( $field['ph'] ?? '' ),
			'when' => $field['showIf'] ?? null,
		);
	}
	foreach ( $fields as &$field ) {
		if ( null !== $field['when'] ) {
			$when = $field['when'];
			if ( ! is_int( $when['f'] ?? null ) || ! isset( $fields[ $when['f'] ] ) ||
				'select' !== $fields[ $when['f'] ]['type'] || ! is_string( $when['has'] ?? null ) || '' === trim( $when['has'] ) ) {
				throw new RuntimeException( $field['label'] . 'を表示する条件を確認してください。' );
			}
			$field['when'] = array( 'label' => $fields[ $when['f'] ]['label'], 'contains' => $when['has'] );
		}
	}
	unset( $field );
	$profile = array( 'minimum' => $min, 'fields' => $fields, 'seal' => ! empty( $product['seal'] ) );
	$profile['version'] = substr( hash( 'sha256', wp_json_encode( $profile ) ), 0, 16 );
	return $profile;
}

function luna_hqo_attach_embroidery( $profile, $rule ) {
	$messages = array_keys( array_filter( $profile['fields'], static fn( $field ) =>
		'm' === $field['role'] && 'area' === $field['type'] ) );
	if ( 1 !== count( $messages ) || 'free' !== $rule['mode'] || $rule['included'] < 1 ) {
		throw new RuntimeException( '手本にメッセージ欄がある場合は、基本文字数を1文字以上にした自由文の刺繍ルールを選んでください。' );
	}
	$field = &$profile['fields'][ $messages[0] ];
	$field['label'] = preg_replace( '/（※.*$/u', '', $field['label'] );
	if ( 1 !== count( array_keys( array_column( $profile['fields'], 'label' ), $field['label'], true ) ) ) {
		throw new RuntimeException( '刺繍のメッセージ欄と同じ名前の注文欄があります。' );
	}
	$field['limit'] = $rule['included'];
	$field['max'] = $rule['max'];
	$field['charset'] = $rule['charset'] ?? '';
	$field['over'] = array( 'base' => 0, 'per' => $rule['fee'], 'unit' => true );
	if ( $field['when'] ) {
		foreach ( $profile['fields'] as &$selector ) {
			if ( $field['when']['label'] !== $selector['label'] ) {
				continue;
			}
			foreach ( $selector['choices'] as &$choice ) {
				if ( str_contains( $choice['text'], $field['when']['contains'] ) ) {
					$choice['text'] = preg_replace( '/[0-9０-９]+文字まで/u', $rule['included'] . '文字まで基本料金', $choice['text'] );
				}
			}
			unset( $choice );
		}
		unset( $selector );
	}
	unset( $field, $profile['version'] );
	$profile['embroidery'] = $rule;
	$profile['version'] = substr( hash( 'sha256', wp_json_encode( $profile ) ), 0, 16 );
	return $profile;
}

function luna_hqo_save( $id, $profile, $previous ) {
	$wanted = array( LUNA_HQ_OPTIONS_VERSION => array( 'means' => 2, 'value' => '', 'essential' => 1 ) );
	foreach ( $profile['fields'] as $field ) {
		$wanted[ $field['label'] ] = array(
			'means' => match ( $field['type'] ) { 'select' => 0, 'area' => 5, default => 2 },
			'value' => implode( "\n", array_column( $field['choices'], 'text' ) ),
			'essential' => (int) ( $field['required'] && ! $field['when'] ),
		);
	}
	$known = array_merge( array( LUNA_HQ_OPTIONS_VERSION ), array_column( $previous['fields'] ?? array(), 'label' ) );
	$old = (array) wel_get_opts( $id, 'name', false );
	foreach ( $wanted as $label => $opt ) {
		$entry = $opt + array( 'name' => $label, 'code' => $label, 'sort' => array_search( $label, array_keys( $wanted ), true ) + 10 );
		if ( isset( $old[ $label ] ) ) {
			wel_update_opt_data_by_id( $old[ $label ]['meta_id'], $id, $entry );
		} else {
			wel_add_opt_data( $id, $entry );
		}
	}
	foreach ( array_diff( $known, array_keys( $wanted ) ) as $name ) {
		if ( isset( $old[ $name ] ) ) {
			wel_delete_opt_data_by_id( $old[ $name ]['meta_id'], $id );
		}
	}
	$saved = (array) wel_get_opts( $id, 'name', false );
	foreach ( $wanted as $label => $entry ) {
		if ( ! isset( $saved[ $label ] ) || (int) $saved[ $label ]['means'] !== $entry['means'] ||
			(int) $saved[ $label ]['essential'] !== $entry['essential'] ||
			str_replace( "\r\n", "\n", $saved[ $label ]['value'] ?? '' ) !== $entry['value'] ) {
			throw new RuntimeException( 'Welcartで「' . $label . '」を保存できませんでした。' );
		}
	}
}

function luna_hqo_rule( $id ) {
	$data = get_post_meta( (int) $id, '_luna_oms_hostinger_catalog', true );
	return is_array( $data ) ? ( $data['orderFields'] ?? null ) : null;
}

function luna_hqo_values( $data, $serialized ) {
	$values = array();
	foreach ( (array) $data as $key => $value ) {
		if ( is_string( $value ) ) {
			$value = $serialized ? urldecode( $value ) : wp_unslash( $value );
			$values[ urldecode( (string) $key ) ] = str_replace( array( "\r\n", "\r" ), "\n", $value );
		}
	}
	return $values;
}

function luna_hqo_quote( $rule, $values ) {
	if ( $rule['version'] !== ( $values[ LUNA_HQ_OPTIONS_VERSION ] ?? '' ) ) {
		throw new RuntimeException( '商品ページを開き直し、注文欄を入れ直してください。' );
	}
	$unit = 0;
	$line = 0;
	$order = array();
	foreach ( $rule['fields'] as $field ) {
		$label = $field['label'];
		$value = $values[ $label ] ?? '';
		$when = $field['when'];
		if ( $when && ! str_contains( $values[ $when['label'] ] ?? '', $when['contains'] ) ) {
			if ( '' !== $value && '#NONE#' !== $value ) {
				throw new RuntimeException( $label . 'の入力条件を確認してください。' );
			}
			continue;
		}
		if ( '#NONE#' === $value || ! preg_match( '/\S/u', $value ) ) {
			if ( $field['required'] || $when ) {
				throw new RuntimeException( $label . 'を入力してください。' );
			}
			continue;
		}
		if ( 'select' === $field['type'] ) {
			$by_text = array_column( $field['choices'], 'fee', 'text' );
			if ( ! array_key_exists( $value, $by_text ) ) {
				throw new RuntimeException( $label . 'の選択肢を確認してください。' );
			}
			$fee = $by_text[ $value ];
			if ( $fee && $fee['quote'] ) {
				throw new RuntimeException( $label . 'で選んだ内容は、金額が確定するまでご注文いただけません。' );
			}
			if ( $fee && $fee['unit'] ) {
				$unit += $fee['amount'];
			} elseif ( $fee ) {
				$order[ $field['id'] ] = $fee['amount'];
			}
			continue;
		}
		$length = mb_strlen( $value, 'UTF-8' );
		$over = $field['over'];
		$max = $field['max'] ?? ( $over ? 1000 : ( $field['limit'] ?? ( 'area' === $field['type'] ? 1000 : 250 ) ) );
		if ( 'latin' === ( $field['charset'] ?? '' ) && ! preg_match( '/\A[A-Za-z]+\z/', $value ) ) {
			throw new RuntimeException( $label . 'は半角英字だけで入力してください。' );
		}
		if ( $length > $max || ! preg_match( '/\A[^\x00-\x08\x0B-\x1F\x7F]*\z/u', $value ) ||
			( 'text' === $field['type'] && str_contains( $value, "\n" ) ) ) {
			throw new RuntimeException( $label . 'の文字数または入力形式を確認してください。' );
		}
		if ( $over && $length > $field['limit'] ) {
			$extra = ( $length - $field['limit'] ) * $over['per'];
			$order[ $field['id'] ] = $over['base'];
			$unit += $over['unit'] ? $extra : 0;
			$line += $over['unit'] ? 0 : $extra;
		}
	}
	return array( 'unit' => $unit, 'line' => $line, 'order' => $order );
}

function luna_hqo_check_sku( $rule, $values, $sku_name ) {
	foreach ( $rule['fields'] as $field ) {
		if ( 'select' !== $field['type'] ) {
			continue;
		}
		// 例: お手本の「自由文（20文字まで・C.タイプのみ）」はCのSKUでのみ受け付ける。
		$choice = mb_convert_kana( $values[ $field['label'] ] ?? '', 'r', 'UTF-8' );
		if ( preg_match( '/(?:^|[・／\/（(\s])([A-Z])[.．]?\s*(?:タイプのみ|をご注文の方のみ)/u', $choice, $match ) ) {
			$name = mb_convert_kana( (string) $sku_name, 'r', 'UTF-8' );
			if ( ! preg_match( '/(?:^|[）)・\s])' . $match[1] . '[.．:：]/u', $name ) ) {
				throw new RuntimeException( $field['label'] . 'で選んだ内容は' . $match[1] . 'タイプでご注文ください。' );
			}
		}
	}
}

add_filter( 'usces_filter_the_itemOption', static function ( $html, $opts, $name, $label, $id, $sku ) {
	$rule = luna_hqo_rule( $id );
	if ( $rule && LUNA_HQ_OPTIONS_VERSION === $name ) {
		$key = 'itemOption[' . (int) $id . '][' . urlencode( $sku ) . '][' . urlencode( $name ) . ']';
		return '<input type="hidden" name="' . esc_attr( $key ) . '" value="' . esc_attr( $rule['version'] ) . '">';
	}
	return $html;
}, 10, 6 );

add_filter( 'usces_filter_incart_check', static function ( $messages, $id, $sku ) {
	$rule = luna_hqo_rule( $id );
	if ( $rule ) {
		try {
			if ( (int) ( $_POST['quant'][ $id ][ $sku ] ?? 0 ) < $rule['minimum'] ) {
				throw new RuntimeException( $rule['minimum'] . '個以上でご注文ください。' );
			}
			$values = luna_hqo_values( $_POST['itemOption'][ $id ][ $sku ] ?? array(), false );
			luna_hqo_quote( $rule, $values );
			$current = usces_get_sku( $id, urldecode( (string) $sku ) );
			luna_hqo_check_sku( $rule, $values, $current['name'] ?? '' );
		} catch ( RuntimeException $error ) {
			$messages[ $id ][ $sku ] = ( $messages[ $id ][ $sku ] ?? '' ) . esc_html( $error->getMessage() ) . '<br />';
		}
	}
	return $messages;
}, 15, 3 );

add_filter( 'usces_filter_in_serialize', static function ( $record, $id, $sku ) {
	$rule = luna_hqo_rule( $id );
	if ( $rule && is_array( $record[ $id ][ $sku ] ?? null ) ) {
		foreach ( $rule['fields'] as $field ) {
			$key = urlencode( $field['label'] );
			$value = $record[ $id ][ $sku ][ $key ] ?? null;
			if ( is_string( $value ) ) {
				$record[ $id ][ $sku ][ $key ] = urlencode( str_replace( array( "\r\n", "\r" ), "\n", urldecode( $value ) ) );
			}
		}
	}
	return $record;
}, 15, 3 );

add_filter( 'usces_filter_realprice', static function ( $price, $serial ) {
	$record = is_string( $serial ) ? wel_safe_unserialize( $serial ) : null;
	if ( ! is_array( $record ) || 1 !== count( $record ) ) {
		return $price;
	}
	$id = array_key_first( $record );
	$rule = luna_hqo_rule( $id );
	if ( $rule && is_array( $record[ $id ] ) && 1 === count( $record[ $id ] ) ) {
		try {
			$quote = luna_hqo_quote( $rule, luna_hqo_values( reset( $record[ $id ] ), true ) );
			return $price + $quote['unit'];
		} catch ( RuntimeException $error ) {
			// The cart and purchase checks also reject invalid or stale lines.
		}
	}
	return $price;
}, 30, 2 );

function luna_hqo_cart_fee( $cart, $saved = false ) {
	$line_fees = 0;
	$order = array();
	foreach ( $cart as $line ) {
		$id = $line['post_id'];
		$rule = luna_hqo_rule( $id );
		if ( $rule ) {
			try {
				$values = $saved ? (array) $line['options'] : luna_hqo_values( $line['options'], true );
				$quote = luna_hqo_quote( $rule, $values );
				$line_fees += $quote['line'];
				foreach ( $quote['order'] as $field => $fee ) {
					$key = $id . ':' . $field;
					$order[ $key ] = max( $order[ $key ] ?? 0, $fee );
				}
			} catch ( RuntimeException $error ) {
				// Invalid lines are rejected before payment.
			}
		}
	}
	return $line_fees + array_sum( $order );
}

add_filter( 'usces_order_discount', static fn( $discount, $cart ) => $discount + luna_hqo_cart_fee( $cart ), 20, 2 );
add_filter( 'usces_filter_after_cart_table', static function ( $html ) {
	global $usces;
	$fee = luna_hqo_cart_fee( $usces->cart->get_cart() );
	return $html . ( $fee ? '<p data-luna-order-fields-fee="' . esc_attr( $fee ) . '">注文欄の追加料金：' . esc_html( number_format( $fee ) ) . '円</p>' : '' );
}, 20 );
add_filter( 'usces_confirm_discount_label', static function ( $label ) {
	global $usces;
	return luna_hqo_cart_fee( $usces->cart->get_cart() ) ? '調整額（注文欄の追加料金など）' : $label;
}, 20 );

function luna_hqo_cart_check( $message, $cart ) {
	foreach ( $cart as $line ) {
		$id = $line['post_id'];
		$rule = luna_hqo_rule( $id );
		if ( ! $rule ) {
			continue;
		}
		try {
			$sku = urldecode( (string) $line['sku'] );
			$current = usces_get_sku( $id, $sku );
			$values = luna_hqo_values( $line['options'], true );
			$quote = luna_hqo_quote( $rule, $values );
			luna_hqo_check_sku( $rule, $values, $current['name'] ?? '' );
			$base = function_exists( 'luna_emb_quote_options' ) ? luna_emb_quote_options( $id, $sku, $line['options'] ) : null;
			$base = $base ?? ( $current['price'] ?? null );
			if ( (int) $line['quantity'] < $rule['minimum'] || ! is_numeric( $base ) ||
				(float) $line['price'] !== (float) $base + $quote['unit'] ) {
				throw new RuntimeException( '数量または金額が変更されました。' );
			}
		} catch ( RuntimeException $error ) {
			return $message . '注文欄・料金・数量をご確認ください。カートから該当商品を外し、商品ページから入れ直してください。<br />';
		}
	}
	return $message;
}
add_filter( 'usces_filter_cart_check', static function ( $message ) {
	global $usces;
	return luna_hqo_cart_check( $message, $usces->cart->get_cart() );
}, 20 );
add_filter( 'usces_filter_purchase_recheck', static fn( $message, $entry, $cart ) => luna_hqo_cart_check( $message, $cart ), 20, 3 );
