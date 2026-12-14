<?php
// Standalone check of the fee rules. Run with php -d extension=mbstring test-embroidery.php.
define( 'ABSPATH', __DIR__ );
function home_url() { return 'https://methodic-ivory-capybara-47.hostingersite.com'; }
function wp_parse_url( $url, $part ) { return parse_url( $url, $part ); }
function add_filter( ...$args ) {}
function sanitize_text_field( $value ) { return trim( strip_tags( $value ) ); }
require __DIR__ . '/luna-oms-embroidery-qa.php';

function check_embroidery( $expected, $actual ) {
	if ( $expected !== $actual ) {
		throw new RuntimeException( 'Expected ' . var_export( $expected, true ) . ' but got ' . var_export( $actual, true ) );
	}
}
$draft = array( 'id' => 'qa-emb', 'name' => '試験', 'mode' => 'free', 'included' => 20, 'max' => 30, 'fee' => 300, 'phrases' => array() );
$prices = array( 'prices' => array( 'qa' => 864 ), 'version' => '12345678' );
$free = luna_emb_profile( $draft ) + $prices;
check_embroidery( 864, luna_emb_quote( $free, 'qa', 'おふたりの記念日をみんなでお祝いします！', '12345678' ) );
check_embroidery( 864, luna_emb_quote( $free, 'qa', "愿你幸福快乐\n祝福永远相伴", '12345678' ) );
check_embroidery( 1164, luna_emb_quote( $free, 'qa', 'おふたりの記念日をみんなでお祝いしますね！', '12345678' ) );
check_embroidery( 1164, luna_emb_quote( $free, 'qa', str_repeat( '🌙', 21 ), '12345678' ) );
check_embroidery( null, luna_emb_quote( $free, 'qa', str_repeat( 'a', 31 ), '12345678' ) );
check_embroidery( null, luna_emb_quote( $free, 'qa', '同じ文字', '旧' ) );
check_embroidery( null, luna_emb_quote( $free, 'other', '同じ文字', '12345678' ) );
check_embroidery( null, luna_emb_quote( $free, 'qa', " \t\n", '12345678' ) );
$letter = luna_emb_profile( array_replace( $draft, array( 'mode' => 'letter', 'included' => 1, 'max' => 1, 'fee' => 0 ) ) ) + $prices;
check_embroidery( 864, luna_emb_quote( $letter, 'qa', '花', '12345678' ) );
check_embroidery( null, luna_emb_quote( $letter, 'qa', '花子', '12345678' ) );
$latin = luna_emb_profile( array_replace( $draft, array( 'charset' => 'latin' ) ) ) + $prices;
check_embroidery( 864, luna_emb_quote( $latin, 'qa', 'Luna', '12345678' ) );
check_embroidery( null, luna_emb_quote( $latin, 'qa', 'Ｌuna', '12345678' ) );
check_embroidery( null, luna_emb_quote( $latin, 'qa', 'Luna1', '12345678' ) );
check_embroidery( null, luna_emb_quote( $latin, 'qa', "Luna\n", '12345678' ) );
check_embroidery( null, luna_emb_quote( $latin, 'qa', '花', '12345678' ) );
$phrase = luna_emb_profile( array_replace( $draft, array( 'mode' => 'phrase', 'included' => 0, 'max' => 100, 'fee' => 0, 'phrases' => array( 'ありがとう' ) ) ) ) + $prices;
check_embroidery( 864, luna_emb_quote( $phrase, 'qa', 'ありがとう', '12345678' ) );
check_embroidery( null, luna_emb_quote( $phrase, 'qa', 'ありがとうございます', '12345678' ) );
echo "Embroidery quote: 17 checks passed\n";
