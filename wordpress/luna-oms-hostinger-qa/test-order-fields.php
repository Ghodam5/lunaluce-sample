<?php

define( 'ABSPATH', __DIR__ );
function home_url() { return 'https://methodic-ivory-capybara-47.hostingersite.com'; }
function wp_parse_url( $url, $part ) { return parse_url( $url, $part ); }
function add_filter( ...$args ) {
	if ( 'usces_filter_cart_check' === $args[0] ) {
		$GLOBALS['cart_checks'][] = $args[1];
	}
}
function get_post_meta( $id, $key, $single ) {
	return $GLOBALS['test_post_meta'][$id][$key] ?? null;
}
function usces_get_sku( $id, $sku ) {
	return $GLOBALS['test_skus'][$id][$sku] ?? null;
}
function wp_json_encode( $value ) { return json_encode( $value, JSON_UNESCAPED_UNICODE | JSON_THROW_ON_ERROR ); }
function sanitize_text_field( $value ) { return trim( strip_tags( $value ) ); }
function sanitize_key( $value ) { return preg_replace( '/[^a-z0-9_\-]/', '', strtolower( $value ) ); }
require __DIR__ . '/luna-oms-product-options-qa.php';
require __DIR__ . '/luna-oms-embroidery-qa.php';

function check( $same, $description ) {
	if ( ! $same ) {
		throw new RuntimeException( $description );
	}
	echo 'PASS ' . $description . PHP_EOL;
}
function rejected( $call, $includes ) {
	try {
		$call();
	} catch ( RuntimeException $error ) {
		return str_contains( $error->getMessage(), $includes );
	}
	return false;
}

function check_free_text_variants( $rule, $input, $skus ) {
	foreach ( array( 'A', 'B', 'C' ) as $index => $type ) {
		$name = $skus[ $index ]['t'];
		check( str_contains( $name, $type . '.' ), 'fixture has variant ' . $type );
		if ( 'C' === $type ) {
			luna_hqo_check_sku( $rule, $input, $name );
			echo "PASS free embroidery is accepted for C\n";
		} else {
			check( rejected( static fn() => luna_hqo_check_sku( $rule, $input, $name ), 'Cタイプ' ),
				'free embroidery is rejected for ' . $type );
		}
	}
}

$catalog = json_decode( file_get_contents( $argv[1] ?? __DIR__ . '/../../oms/builder-products.json' ), true, 512, JSON_THROW_ON_ERROR )['products'];
$products = array_column( $catalog, null, 'code' );
$plush = luna_hqo_profile( $products['2024ag-d5as'] );
check( count( $plush['fields'] ) === 8, 'all eight plush fields survive reflection' );
$values = array( LUNA_HQ_OPTIONS_VERSION => $plush['version'] );
$testing = array( '希望しない(通常納期・約14～20日でお届け)', '自由文（20文字まで・C.タイプのみ）',
	'2002.04.05', '3280', '51', '試験もも', str_repeat( '花', 21 ), '3500g以内です' );
foreach ( $plush['fields'] as $i => $field ) {
	$values[ $field['label'] ] = $testing[ $i ];
}
check( luna_hqo_quote( $plush, $values )['unit'] === 300, '21st stitch character adds 300 yen per unit' );
check_free_text_variants( $plush, $values, $products['2024ag-d5as']['skus'] );
$message = $plush['fields'][6]['label'];
$values[ $message ] = str_repeat( '花', 20 );
check( luna_hqo_quote( $plush, $values )['unit'] === 0, '20 stitch characters are included' );
$invalid = $values;
unset( $invalid[ $plush['fields'][2]['label'] ] );
check( rejected( static fn() => luna_hqo_quote( $plush, $invalid ), '生年月日' ), 'birth date is required' );
$invalid = $values;
$invalid[ $plush['fields'][1]['label'] ] = $plush['fields'][1]['choices'][0]['text'];
check( rejected( static fn() => luna_hqo_quote( $plush, $invalid ), '入力条件' ), 'inactive free text is rejected' );
unset( $invalid[ $message ] );
$invalid[ $plush['fields'][7]['label'] ] = '3501g以上で体重再現希望(有料+700円)';
check( array_values( luna_hqo_quote( $plush, $invalid )['order'] ) === array( 700 ), 'one-time weight fee is distinct from the unit price' );
$invalid[ $plush['fields'][7]['label'] ] = '4000g以上は要相談(有料+1500円より)';
check( rejected( static fn() => luna_hqo_quote( $plush, $invalid ), '金額が確定' ), 'estimate-only selection cannot confirm a purchase' );
$invalid = $values;
$invalid[ LUNA_HQ_OPTIONS_VERSION ] = 'stale';
check( rejected( static fn() => luna_hqo_quote( $plush, $invalid ), '開き直し' ), 'stale input definitions are rejected' );

$embroidery = luna_emb_profile( array( 'id' => 'qa-doll', 'name' => '自由文の検証', 'mode' => 'free',
	'included' => 20, 'max' => 60, 'fee' => 300, 'phrases' => array() ) );
$linked = luna_hqo_attach_embroidery( $plush, $embroidery );
check( count( $linked['fields'] ) === 8 && $linked['fields'][6]['id'] === $plush['fields'][6]['id'] &&
	$linked['fields'][6]['when'] === $plush['fields'][6]['when'] && $linked['version'] !== $plush['version'],
	'selected rule preserves the eight field identifiers and the existing message condition' );
$selected = array( LUNA_HQ_OPTIONS_VERSION => $linked['version'] );
foreach ( $linked['fields'] as $i => $field ) {
	$selected[ $field['label'] ] = 1 === $i ? end( $field['choices'] )['text'] : $testing[ $i ];
}
$message_label = $linked['fields'][6]['label'];
check( luna_hqo_quote( $linked, $selected )['unit'] === 300, 'linked rule adds the 21st character only once' );
check_free_text_variants( $linked, $selected, $products['2024ag-d5as']['skus'] );
$selected[ $message_label ] = str_repeat( '花', 60 );
check( luna_hqo_quote( $linked, $selected )['unit'] === 12000, 'selected total maximum permits exactly 60 characters' );
$selected[ $message_label ] .= '花';
check( rejected( static fn() => luna_hqo_quote( $linked, $selected ), '文字数' ), 'selected total maximum rejects 61 characters' );
check( luna_hqo_quote( $plush, $values )['unit'] === 0, 'previous snapshot retains the original terms' );

$mini = luna_hqo_profile( $products['pb-goen'] );
check( $mini['minimum'] === 10 && $mini['seal'] && count( $mini['fields'][0]['choices'] ) === 10, 'mini seal design and minimum are kept' );
check( rejected( static fn() => luna_hqo_profile( $products['pb277pirotowel'] ), '選択肢を入力' ), 'unverified wrapping choices are never invented' );
$noshi = $products['pb277pirotowel'];
$noshi['spec']['fields'][1]['hqChoices'] = "希望しない※SDGsに協力\r\n希望する";
$noshi['spec']['fields'][2]['hqChoices'] = '御礼';
$rule = luna_hqo_profile( $noshi );
check( luna_hqo_quote( $rule, array( LUNA_HQ_OPTIONS_VERSION => $rule['version'], $rule['fields'][0]['label'] => '検証さくら',
	$rule['fields'][1]['label'] => '希望しない※SDGsに協力', $rule['fields'][2]['label'] => '御礼' ) )['unit'] === 0, 'noshi fields and selected values validate' );
check( luna_hqo_values( array( 'field' => urlencode( "おめでとう & ありがとう\r\n二行目" ) ), true )['field'] ===
	"おめでとう & ありがとう\n二行目", 'original text and ampersands are preserved across cart serialization' );

$selected[ $message_label ] = str_repeat( '花', 21 );
$GLOBALS['test_post_meta'][1]['_luna_oms_hostinger_catalog']['orderFields'] = $linked;
$GLOBALS['test_skus'][1]['test-c'] = array( 'name' => $products['2024ag-d5as']['skus'][2]['t'], 'price' => 1000 );
$cart_line = array(
	'post_id' => 1,
	'sku' => 'test-c',
	'options' => array_combine( array_map( 'urlencode', array_keys( $selected ) ), array_map( 'urlencode', $selected ) ),
	'quantity' => max( 1, $linked['minimum'] ),
	'price' => 1300,
);
$usces = (object) array( 'cart' => new class {
	public $lines;
	public function get_cart() {
		return $this->lines;
	}
} );
$check_cart = static function ( $message, $lines ) use ( $usces ) {
	$usces->cart->lines = $lines;
	foreach ( $GLOBALS['cart_checks'] as $callback ) {
		$message = $callback( $message );
	}
	return $message;
};
check( '' === $check_cart( '', array( $cart_line ) ), 'checkout accepts a current cart at the quoted price' );
$old_cart = $cart_line;
$old_cart['options'][ urlencode( LUNA_HQ_OPTIONS_VERSION ) ] = urlencode( $plush['version'] );
check( str_contains( $check_cart( '', array( $old_cart ) ), '商品ページから入れ直し' ),
	'checkout requests re-entry for the previous cart version' );
$old_cart['options'] = array();
check( str_contains( $check_cart( '', array( $old_cart ) ), '商品ページから入れ直し' ),
	'checkout requests re-entry for a cart without an acceptance version' );
check( str_contains( $check_cart( '', array( array_replace( $cart_line, array( 'price' => 1000 ) ) ) ), '商品ページから入れ直し' ),
	'checkout rejects a cart whose price excludes the embroidery fee' );
