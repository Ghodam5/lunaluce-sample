<?php
/**
 * Plugin Name: Luna Luce OMS 検証店口コミ反映
 * Version: 1.0.0
 */

defined( 'ABSPATH' ) || exit;
if ( 'methodic-ivory-capybara-47.hostingersite.com' !== wp_parse_url( home_url(), PHP_URL_HOST ) ) {
	return;
}

add_action( 'admin_menu', static function () {
	add_management_page( 'OMS口コミ反映（Hostinger検証店）', 'OMS口コミ反映（Hostinger検証店）', 'manage_options',
		'luna-oms-hostinger-reviews', 'luna_oms_reviews_screen' );
} );

function luna_oms_reviews_screen() {
	if ( ! current_user_can( 'manage_options' ) ) {
		return;
	}
	?>
	<div class="wrap">
		<h1>OMS口コミ反映（Hostinger検証店）</h1>
		<p>OMSで選んだ掲載候補と表示設定を確認してください。</p>
		<form method="post" action="<?php echo esc_url( admin_url( 'admin-post.php' ) ); ?>">
			<input type="hidden" name="action" value="luna_oms_update_reviews">
			<?php wp_nonce_field( 'luna_oms_update_reviews' ); ?>
			<textarea id="luna-reviews-payload" name="payload" rows="12" cols="80" readonly required></textarea>
			<p><label><input type="checkbox" name="approved" required> 掲載する内容と掲載許可を確認しました</label></p>
			<button type="submit" class="button button-primary" disabled>ブラウン版の検証店に反映する</button>
		</form>
		<p role="status"><?php if ( isset( $_GET['saved'] ) ) { echo '検証店に保存しました。'; } ?></p>
		<p><a href="<?php echo esc_url( home_url( '/renewal-options-qa/top-design.html' ) ); ?>">検証店のブラウン版を開く</a></p>
	</div>
	<script>
	(() => {
		const oms = 'https://oms-v2.srv2050136.hstgr.cloud';
		const payload = document.getElementById('luna-reviews-payload');
		window.addEventListener('message', event => {
			if (event.origin !== oms || event.source !== window.opener || event.data?.type !== 'luna-hostinger-reviews') return;
			payload.value = JSON.stringify(event.data.data, null, 2);
			payload.form.querySelector('button').disabled = false;
		});
		if (window.opener) window.opener.postMessage({type: 'luna-hostinger-reviews-ready'}, oms);
	})();
	</script>
	<?php
}

add_action( 'admin_post_luna_oms_update_reviews', static function () {
	if ( ! current_user_can( 'manage_options' ) ) {
		wp_die( '管理者権限が必要です。', '', array( 'response' => 403 ) );
	}
	check_admin_referer( 'luna_oms_update_reviews' );
	$payload = isset( $_POST['payload'] ) && is_string( $_POST['payload'] ) ? wp_unslash( $_POST['payload'] ) : '';
	$data = json_decode( $payload, true );
	if ( empty( $_POST['approved'] ) || ! is_array( $data ) || 'luna-selected-reviews-v1' !== ( $data['kind'] ?? '' ) ||
		! is_array( $data['items'] ?? null ) ) {
		wp_die( '口コミの内容と確認欄を見直してください。', '', array( 'response' => 400 ) );
	}
	$items = array();
	foreach ( $data['items'] as $item ) {
		if ( ! is_array( $item ) || ! is_string( $item['text'] ?? null ) || '' === trim( $item['text'] ) ||
			strlen( $item['text'] ) > 6000 ) {
			wp_die( '掲載できる口コミは1件2,000文字までです。本文を確認してください。', '', array( 'response' => 400 ) );
		}
		$rating = (int) ( $item['rating'] ?? 0 );
		$items[] = array(
			'who' => 'ご購入者',
			'item' => sanitize_text_field( is_string( $item['item'] ?? null ) ? $item['item'] : '' ),
			'cat' => sanitize_text_field( is_string( $item['cat'] ?? null ) ? $item['cat'] : '' ),
			'rating' => $rating >= 1 && $rating <= 5 ? $rating : 0,
			'text' => sanitize_textarea_field( $item['text'] ),
			'sample' => false,
		);
	}
	$settings = array(
		'visible' => true === ( $data['visible'] ?? false ) && ! empty( $items ),
		'frame' => true === ( $data['frame'] ?? false ),
		'items' => $items,
	);
	if ( ! update_option( 'luna_oms_qa_review_settings', $settings, false ) && get_option( 'luna_oms_qa_review_settings' ) !== $settings ) {
		wp_die( '口コミを保存できませんでした。内容は反映されていません。', '', array( 'response' => 500 ) );
	}
	wp_safe_redirect( admin_url( 'tools.php?page=luna-oms-hostinger-reviews&saved=1' ) );
	exit;
} );

add_action( 'template_redirect', static function () {
	if ( '1' === ( $_GET['luna_oms_hostinger_reviews_ready'] ?? '' ) ) {
		nocache_headers();
		header( 'Access-Control-Allow-Origin: https://oms-v2.srv2050136.hstgr.cloud' );
		wp_send_json( array( 'ready' => true ) );
	}
	if ( '1' !== ( $_GET['luna_oms_hostinger_reviews'] ?? '' ) ) {
		return;
	}
	$settings = get_option( 'luna_oms_qa_review_settings', null );
	nocache_headers();
	header( 'Content-Type: application/javascript; charset=utf-8' );
	echo '(() => {const settings = ', wp_json_encode( $settings, JSON_HEX_TAG | JSON_HEX_AMP | JSON_HEX_APOS | JSON_HEX_QUOT ), ';';
	?>
	if (!settings) return;
	const source = document.getElementById('td-voices-data');
	const section = source?.closest('[data-td-sec="voices"]');
	if (!section) return;
	source.textContent = JSON.stringify(settings.items);
	if (!settings.visible) {
		section.hidden = true;
		section.style.display = 'none';
		return;
	}
	section.querySelector('#td-voices-h').textContent = 'お店が選んだお客様の声';
	const note = section.querySelector('.td-voices-note');
	if (note) note.hidden = true;
	if (!settings.frame) {
		const frame = section.querySelector('.td-voices-sheet');
		if (frame) Object.assign(frame.style, {border: 'none', boxShadow: 'none', background: 'transparent'});
	}
	})();
	<?php
	exit;
}, 1 );
