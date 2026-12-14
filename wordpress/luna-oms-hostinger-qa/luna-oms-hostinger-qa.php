<?php
/**
 * Plugin Name: Luna Luce OMS 商品反映（Hostinger検証店）
 * Description: 管理者が確認したOMSの商品を検証用Welcartに反映する。
 * Version: 1.3.0
 */
defined( 'ABSPATH' ) || exit;

if ( 'methodic-ivory-capybara-47.hostingersite.com' !== wp_parse_url( home_url(), PHP_URL_HOST ) ) {
	return;
}

const LUNA_HQ_OMS_ORIGIN = 'https://oms-v2.srv2050136.hstgr.cloud';
const LUNA_HQ_META = '_luna_oms_hostinger_catalog';

add_filter( 'single_item_stock_field', 'luna_hq_welcart_eta' );
add_filter( 'single_item_multi_sku_after_field', 'luna_hq_welcart_eta' );

function luna_hq_welcart_eta( $html ) {
	$saved = get_post_meta( get_queried_object_id(), LUNA_HQ_META, true );
	if ( is_array( $saved ) && 'wait' === ( $saved['stock'] ?? '' ) && ! empty( $saved['eta'] ) ) {
		return $html . '<p class="luna-oms-arrival">入荷予定日：' . esc_html( $saved['eta'] ) . '</p>';
	}
	return $html;
}

add_action( 'admin_menu', function () {
	add_management_page( 'OMS商品反映（Hostinger検証店）', 'OMS商品反映（Hostinger検証店）', 'manage_options', 'luna-oms-hostinger-catalog', 'luna_hq_page' );
} );

function luna_hq_page() {
	if ( ! current_user_can( 'manage_options' ) ) {
		wp_die( '操作権限がありません。', '', array( 'response' => 403 ) );
	}
	$config = array(
		'origin' => LUNA_HQ_OMS_ORIGIN,
		'ajax'   => admin_url( 'admin-ajax.php' ),
		'nonce'  => wp_create_nonce( 'luna_hq_product' ),
	);
	?>
	<div class="wrap">
		<h1>OMS商品反映（Hostinger検証店）</h1>
		<p id="luna-hq-status" role="status">OMSの商品編集画面から、対象商品を選んで開いてください。</p>
		<button id="luna-hq-preview" type="button" class="button" disabled>変更を確認する</button>
		<button id="luna-hq-apply" type="button" class="button button-primary" disabled>この商品を反映する</button>
		<p><a id="luna-hq-item" target="_blank" rel="noopener" hidden>反映後のWelcart商品を開く</a></p>
		<p><a id="luna-hq-brown" target="_blank" rel="noopener" hidden>反映後のブラウン版商品を開く</a></p>
	</div>
	<script>
	(() => {
	  const config = <?php echo wp_json_encode( $config, JSON_HEX_TAG ); ?>;
	  const status = document.getElementById('luna-hq-status');
	  const preview = document.getElementById('luna-hq-preview');
	  const apply = document.getElementById('luna-hq-apply');
	  const openerWindow = window.opener;
	  if (!openerWindow) return;
	  let product;
	  let previewToken = '';
	  window.addEventListener('message', event => {
	    if (product || event.source !== openerWindow || event.origin !== config.origin ||
	        event.data?.type !== 'luna-hostinger-product' || !event.data.product?.row?.product?.code) return;
	    product = event.data.product;
	    status.textContent = product.row.product.title + '（' + product.row.product.code + '）の下書きを受け取りました。';
	    preview.disabled = false;
	  });
	  async function reflect(dry) {
	    preview.disabled = true;
	    apply.disabled = true;
	    status.textContent = dry ? '変更を確認しています…' : '検証店へ反映しています…';
	    try {
	      const body = new FormData();
	      body.set('action', 'luna_hq_product');
	      body.set('_ajax_nonce', config.nonce);
	      body.set('draft', JSON.stringify(product));
	      body.set('preview_token', dry ? '' : previewToken);
	      const response = await fetch(config.ajax, {method: 'POST', credentials: 'same-origin', body});
	      const result = await response.json();
	      if (!result.success) throw new Error(result.data?.message || '反映の応答を確認できませんでした。');
	      status.textContent = result.data.message;
	      previewToken = dry ? result.data.previewToken : '';
	      for (const [id, property] of [['luna-hq-item','itemUrl'], ['luna-hq-brown','brownUrl']]) {
	        const link = document.getElementById(id);
	        if (!dry && result.data[property]) {
	          link.href = result.data[property];
	          link.hidden = false;
	        }
	      }
	      if (!dry) openerWindow.postMessage({type: 'luna-hostinger-reflected', code: product.row.product.code}, config.origin);
	    } catch (error) {
	      previewToken = '';
	      status.textContent = error.message;
	    } finally {
	      preview.disabled = false;
	      apply.disabled = !previewToken;
	    }
	  }
	  preview.addEventListener('click', () => reflect(true));
	  apply.addEventListener('click', () => reflect(false));
	  openerWindow.postMessage({type: 'luna-hostinger-ready'}, config.origin);
	})();
	</script>
	<?php
}

add_action( 'wp_ajax_luna_hq_product', function () {
	if ( ! current_user_can( 'manage_options' ) || ! check_ajax_referer( 'luna_hq_product', '_ajax_nonce', false ) ) {
		wp_send_json_error( array( 'message' => 'Hostingerから検証WordPressへ入り直してください。' ), 403 );
	}
	$raw = isset( $_POST['draft'] ) && is_string( $_POST['draft'] ) ? wp_unslash( $_POST['draft'] ) : '';
	$token = isset( $_POST['preview_token'] ) && is_string( $_POST['preview_token'] ) ? wp_unslash( $_POST['preview_token'] ) : '';
	$intent = 'luna_hq_preview_' . hash( 'sha256', $raw );
	if ( strlen( $raw ) > 12 * 1024 * 1024 || ( $token && ! wp_verify_nonce( $token, $intent ) ) ) {
		wp_send_json_error( array( 'message' => '下書きが大きすぎるか、確認の有効期限が切れています。' ), 400 );
	}
	try {
		$result = luna_hq_reflect( json_decode( $raw, true, 32, JSON_THROW_ON_ERROR ), '' === $token );
		if ( ! $token ) {
			$result['previewToken'] = wp_create_nonce( $intent );
		}
		wp_send_json_success( $result );
	} catch ( Throwable $error ) {
		wp_send_json_error( array( 'message' => $error instanceof RuntimeException ? $error->getMessage() : '下書きの形式を確認してください。' ), 400 );
	}
} );

function luna_hq_reflect( $draft, $dry ) {
	if ( ! function_exists( 'wel_get_id_by_item_code' ) || ! function_exists( 'wel_add_sku_data' ) ||
		! function_exists( 'wel_update_item_data' ) || ! function_exists( 'wel_update_sku_data_by_id' ) ) {
		throw new RuntimeException( '検証店でWelcart 2.xの商品機能を確認できません。' );
	}
	$row = $draft['row'] ?? array();
	$p = $row['product'] ?? array();
	$code = $p['code'] ?? '';
	$id = (string) ( $p['id'] ?? '' );
	$title = sanitize_text_field( $p['title'] ?? '' );
	$state = $row['stock']['status'] ?? 'in';
	$eta = $row['stock']['eta'] ?? '';
	$states = array( 'in' => 0, 'few' => 1, 'out' => 2, 'wait' => 3, 'end' => 4 );
	$labels = array( 'in' => '販売中', 'few' => '残りわずか', 'out' => '欠品', 'wait' => '入荷待ち', 'end' => '販売終了' );
	if ( ! preg_match( '/\A[a-z0-9][a-z0-9-]{1,31}\z/', $code ) || ! ctype_digit( $id ) || ! $title || ! isset( $states[ $state ] ) ||
		( 'wait' === $state && ( ! preg_match( '/\A(\d{4})-(\d{2})-(\d{2})\z/', $eta, $date ) || ! checkdate( (int) $date[2], (int) $date[3], (int) $date[1] ) ) ) ) {
		throw new RuntimeException( '商品番号、商品コード、商品名、在庫状態、または入荷予定日を確認してください。' );
	}
	$embroidery = null;
	$needs_fields = ! empty( $p['spec']['fields'] ) || (int) ( $p['minq'] ?? 1 ) !== 1;
	if ( $needs_fields && ( ! function_exists( 'luna_hqo_profile' ) || ! function_exists( 'wel_add_opt_data' ) ||
		! function_exists( 'wel_update_opt_data_by_id' ) || ! function_exists( 'wel_delete_opt_data_by_id' ) ||
		! function_exists( 'wel_get_opts' ) ) ) {
		throw new RuntimeException( '検証店に商品別の注文欄を登録する機能がありません。' );
	}
	$order_fields = $needs_fields ? luna_hqo_profile( $p ) : null;
	$inherited_message = $order_fields && array_filter( $order_fields['fields'], static fn( $field ) =>
		'm' === $field['role'] && 'area' === $field['type'] );
	if ( isset( $row['embroidery'] ) ) {
		if ( ! function_exists( 'luna_emb_profile' ) || ! function_exists( 'wel_add_opt_data' ) ||
			! function_exists( 'wel_update_opt_data_by_id' ) || ! function_exists( 'wel_get_opts' ) ) {
			throw new RuntimeException( '検証店で刺繍の受付を利用できません。' );
		}
		$embroidery = luna_emb_profile( $row['embroidery'] );
		if ( $inherited_message ) {
			if ( ! function_exists( 'luna_hqo_attach_embroidery' ) ) {
				throw new RuntimeException( '注文欄と刺繍の連携に必要な検証プラグインが更新されていません。' );
			}
			$order_fields = luna_hqo_attach_embroidery( $order_fields, $embroidery );
			$embroidery = null;
		}
	}
	if ( ! $embroidery && empty( $order_fields['fields'] ) && ! empty( $p['hasName'] ) ) {
		throw new RuntimeException( '名入れ対応の商品には、商品別の入力欄か刺繍の種類が必要です。' );
	}
	if ( ! empty( $row['sale'] ) ) {
		throw new RuntimeException( 'この検証店への反映は販売期間の設定に対応していません。' );
	}
	$desired = array();
	foreach ( $p['skus'] ?? array() as $index => $sku ) {
		$key = $sku['code'] ?? '';
		$price = $sku['price'] ?? '';
		if ( ! preg_match( '/\A[A-Za-z0-9][A-Za-z0-9_.-]{0,49}\z/', $key ) || ! is_numeric( $price ) ||
			(float) $price < 1 || (float) $price > 10000000 || isset( $desired[ $key ] ) ) {
			throw new RuntimeException( 'SKUと税込価格を確認してください。' );
		}
		$desired[ $key ] = array( 'code' => $key, 'name' => sanitize_text_field( $sku['t'] ?? $title ),
			'price' => (string) $price, 'stock' => $states[ $state ], 'sort' => (int) $index );
	}
	if ( $embroidery ) {
		$embroidery['prices'] = array();
		foreach ( $desired as $sku ) {
			if ( floor( (float) $sku['price'] ) !== (float) $sku['price'] ) {
				throw new RuntimeException( '刺繍商品の税込単価は1円単位で入力してください。' );
			}
			$embroidery['prices'][ $sku['code'] ] = (int) $sku['price'];
		}
		$embroidery['version'] = substr( hash( 'sha256', wp_json_encode( $embroidery ) ), 0, 16 );
	}
	$photos = array_values( array_unique( $row['photos'] ?? array() ) );
	if ( ! $desired || count( $desired ) > 20 || ! $photos || count( $photos ) > 20 ) {
		throw new RuntimeException( 'SKUと写真を1点以上、20点以内で登録してください。' );
	}
	foreach ( $photos as $photo ) {
		if ( ! preg_match( '#\Aimages/(?:[A-Za-z0-9_-]+/)*[A-Za-z0-9_.-]+\.(?:jpe?g|png|gif|webp)\z#i', $photo ) ) {
			throw new RuntimeException( '写真の形式を確認してください。' );
		}
	}
	// Serialize changes to a single SKU group and release the lock even after a failed import.
	global $wpdb;
	$lock = 'luna_hq_' . substr( hash( 'sha256', $wpdb->prefix . $code ), 0, 48 );
	if ( ! $dry && '1' !== (string) $wpdb->get_var( $wpdb->prepare( 'SELECT GET_LOCK(%s, 5)', $lock ) ) ) {
		throw new RuntimeException( '同じ商品を反映中です。終わってからやり直してください。' );
	}
	try {
		$post_id = (int) wel_get_id_by_item_code( $code, false );
		if ( ! $post_id ) {
			$pending = get_posts( array(
				'post_type' => 'post', 'post_status' => 'draft', 'fields' => 'ids', 'numberposts' => 2,
				'meta_key' => '_luna_hq_code', 'meta_value' => $code,
			) );
			if ( count( $pending ) > 1 ) {
				throw new RuntimeException( '検証用の下書きが重複しています。Welcartで確認してください。' );
			}
			$post_id = (int) ( $pending[0] ?? 0 );
		}
		$managed = $post_id ? get_post_meta( $post_id, LUNA_HQ_META, true ) : array();
		if ( $post_id && ( ! is_array( $managed ) || $id !== ( $managed['omsId'] ?? '' ) ) ) {
			throw new RuntimeException( '同じ商品コードの既存商品があります。元の商品とSKUを照合してください。' );
		}
		if ( ! $embroidery && ! empty( $managed['embroidery'] ) ) {
			throw new RuntimeException( 'この商品は刺繍の受付中です。商品に割り当てる刺繍の種類を確認してください。' );
		}
		if ( ! $order_fields && ! empty( $managed['orderFields'] ) ) {
			throw new RuntimeException( '登録済みの商品別入力欄を確認してください。' );
		}
		$shipping = array();
		if ( ( $embroidery || $order_fields ) && ( ! $post_id || empty( wel_get_item( $post_id, false )['itemDeliveryMethod'] ) ) ) {
			// Reuse the delivery settings of the ordinary SKU already verified at this test shop.
			$template_id = (int) wel_get_id_by_item_code( 'hf61404', false );
			$template = $template_id ? (array) wel_get_item( $template_id, false ) : array();
			if ( empty( $template['itemDeliveryMethod'] ) || ! is_array( $template['itemDeliveryMethod'] ) ) {
				throw new RuntimeException( '検証店の通常商品の配送方法を確認できません。' );
			}
			$shipping = array_intersect_key( $template, array_flip( array(
				'itemDeliveryMethod', 'itemShipping', 'itemShippingCharge', 'itemIndividualSCharge',
			) ) );
		}
		$current = array_column( (array) ( $post_id ? wel_get_skus( $post_id, 'sort', false ) : array() ), null, 'code' );
		if ( array_diff_key( $current, $desired ) || ( ! empty( $managed['skuCodes'] ) && $managed['skuCodes'] !== array_keys( $desired ) ) ) {
			throw new RuntimeException( 'Welcartに登録済みのSKUと一致しません。SKUを照合してください。' );
		}
		$result = array( 'message' => ( $post_id ? '更新' : '新規登録' ) . ' ' . $title . '（' . $code . '）・写真' .
			count( $photos ) . '枚・' . $labels[ $state ] . ( 'wait' === $state ? '（入荷予定日 ' . $eta . '）' : '' ) );
		$selected_rule = $order_fields['embroidery'] ?? $embroidery;
		if ( $selected_rule ) {
			$result['message'] .= '・刺繍：' . $selected_rule['name'] . ( 'free' === $selected_rule['mode'] ?
				'（基本価格に' . $selected_rule['included'] . '文字、上限' . $selected_rule['max'] . '文字、超過1文字' . $selected_rule['fee'] . '円／個）' : '' );
			if ( 'latin' === ( $selected_rule['charset'] ?? '' ) ) {
				$result['message'] .= '・半角英字のみ';
			}
		}
		if ( $order_fields ) {
			$result['message'] .= '・注文欄' . count( $order_fields['fields'] ) . '項目・最低' . $order_fields['minimum'] . '点';
		}
		if ( ! empty( $order_fields['embroidery'] ) ) {
			$result['message'] .= '・選んだ刺繍ルールを引き継いだメッセージ欄に適用';
		}
		if ( $shipping ) {
			$result['message'] .= '・検証店の通常商品の配送設定を使用';
		}
		if ( $dry ) {
			return $result;
		}
		$content = '';
		foreach ( array( 'description' => '', 'contents' => '内容', 'size' => 'サイズ', 'notice' => '注意事項' ) as $key => $label ) {
			if ( ! empty( $p[ $key ] ) ) {
				$content .= '<p>' . ( $label ? esc_html( $label ) . '：' : '' ) . nl2br( esc_html( $p[ $key ] ) ) . '</p>';
			}
		}
		// A draft with an ownership marker can be resumed after a media or SKU write failure.
		if ( ! $post_id ) {
			$post_id = wp_insert_post( array(
				'post_type' => 'post', 'post_mime_type' => 'item', 'post_status' => 'draft',
				'post_title' => $title, 'post_name' => $code,
				'post_category' => defined( 'USCES_ITEM_CAT_PARENT_ID' ) && USCES_ITEM_CAT_PARENT_ID ? array( (int) USCES_ITEM_CAT_PARENT_ID ) : array(),
			), true );
			if ( is_wp_error( $post_id ) || ! $post_id ) {
				throw new RuntimeException( 'Welcartの商品を作成できませんでした。' );
			}
			$managed = array( 'omsId' => $id, 'skuCodes' => array_keys( $desired ), 'pending' => true );
			update_post_meta( $post_id, LUNA_HQ_META, $managed );
			update_post_meta( $post_id, '_luna_hq_code', $code );
		}
		if ( ! empty( $managed['pending'] ) && ! wel_get_id_by_item_code( $code, false ) ) {
			wel_update_item_data( array( 'itemCode' => $code, 'itemName' => $title ), $post_id );
		}
		if ( (int) wel_get_id_by_item_code( $code, false ) !== (int) $post_id ) {
			throw new RuntimeException( 'Welcartの商品コードを保存できませんでした。' );
		}
		$attachments = luna_hq_photos( $post_id, $code, $photos, $draft['uploads'] ?? array() );
		$item = (array) wel_get_item( $post_id, false );
		unset( $item['post_id'] );
		wel_update_item_data( array_merge( $item, $shipping, array( 'itemCode' => $code, 'itemName' => $title, 'itemPicts' => $attachments ) ), $post_id );
		if ( ( $embroidery || $order_fields ) && empty( wel_get_item( $post_id, false )['itemDeliveryMethod'] ) ) {
			throw new RuntimeException( '検証店の配送設定を保存できませんでした。' );
		}
		foreach ( $desired as $key => $sku ) {
			if ( isset( $current[ $key ] ) ) {
				$old = $current[ $key ];
				$meta_id = $old['meta_id'];
				unset( $old['meta_id'] );
				wel_update_sku_data_by_id( $meta_id, $post_id, array_merge( $old, $sku ) );
			} else {
				wel_add_sku_data( $post_id, array_merge( array( 'stocknum' => '', 'unit' => '個', 'cprice' => '0' ), $sku ) );
			}
		}
		$saved = array_column( (array) wel_get_skus( $post_id, 'sort', false ), null, 'code' );
		foreach ( $desired as $key => $sku ) {
			if ( ! isset( $saved[ $key ] ) || (int) $saved[ $key ]['stock'] !== $sku['stock'] ||
				(float) $saved[ $key ]['price'] !== (float) $sku['price'] ) {
				throw new RuntimeException( 'WelcartのSKUまたは在庫状態を保存できませんでした。' );
			}
		}
		if ( $embroidery ) {
			luna_emb_save_options( $post_id, $embroidery );
		}
		if ( $order_fields ) {
			luna_hqo_save( $post_id, $order_fields, $managed['orderFields'] ?? array() );
		}
		set_post_thumbnail( $post_id, $attachments[0] );
		$public = array(
			'omsId' => $id, 'skuCodes' => array_keys( $desired ), 'stock' => $state, 'eta' => 'wait' === $state ? $eta : '',
			'cats' => array_map( 'sanitize_key', is_array( $p['categories'] ?? null ) ? $p['categories'] : array() ),
			'subs' => array_map( 'sanitize_key', is_array( $p['subs'] ?? null ) ? $p['subs'] : array() ),
		);
		if ( $embroidery ) {
			$public['embroidery'] = $embroidery;
		}
		if ( $order_fields ) {
			$public['orderFields'] = $order_fields;
		}
		$public['hasName'] = ! empty( $p['hasName'] );
		update_post_meta( $post_id, '_luna_oms_eta', $public['eta'] );
		update_post_meta( $post_id, LUNA_HQ_META, $public );
		$status = false !== ( $row['active'] ?? true ) && 'end' !== $state ? 'publish' : 'draft';
		$updated = wp_update_post( array( 'ID' => $post_id, 'post_title' => $title, 'post_content' => $content, 'post_status' => $status ), true );
		if ( is_wp_error( $updated ) || ! $updated ) {
			throw new RuntimeException( 'Welcart商品の公開状態を保存できませんでした。' );
		}
		$result['message'] .= ' を反映しました。';
		if ( 'publish' === $status ) {
			$result['itemUrl'] = get_permalink( $post_id );
			$result['brownUrl'] = home_url( '/renewal-options-qa/item-design.html?id=wc' . $post_id );
		}
		return $result;
	} finally {
		if ( ! $dry ) {
			$wpdb->get_var( $wpdb->prepare( 'SELECT RELEASE_LOCK(%s)', $lock ) );
		}
	}
}

function luna_hq_photos( $post_id, $code, $photos, $uploads ) {
	require_once ABSPATH . 'wp-admin/includes/file.php';
	require_once ABSPATH . 'wp-admin/includes/media.php';
	require_once ABSPATH . 'wp-admin/includes/image.php';
	$images = array_column( $uploads, 'dataUrl', 'path' );
	$previous = (array) get_post_meta( $post_id, '_luna_hq_photos', true );
	$next = array();
	foreach ( $photos as $index => $photo ) {
		$bytes = $images[ $photo ] ?? '';
		$key = hash( 'sha256', $photo . '\0' . $bytes );
		$attachment_id = (int) ( $previous[ $key ] ?? 0 );
		if ( ! $attachment_id || ! wp_get_attachment_url( $attachment_id ) ) {
			if ( $bytes ) {
				if ( ! preg_match( '#\Adata:image/(?:jpeg|png|gif|webp);base64,([A-Za-z0-9+/=]+)\z#', $bytes, $matches ) ||
					false === ( $decoded = base64_decode( $matches[1], true ) ) ) {
					throw new RuntimeException( '取り込んだ写真の形式を確認してください。' );
				}
				$tmp = wp_tempnam( basename( $photo ) );
				if ( ! $tmp || false === file_put_contents( $tmp, $decoded ) ) {
					throw new RuntimeException( '写真を一時保存できませんでした。' );
				}
			} else {
				$tmp = download_url( 'https://ghodam5.github.io/lunaluce-sample/' . $photo, 15 );
			}
			if ( is_wp_error( $tmp ) ) {
				throw new RuntimeException( '写真を取得できません。サイトビルダーで写真を取り込み直してください。' );
			}
			try {
				$attachment_id = media_handle_sideload( array(
					'name' => $code . '-' . ( $index + 1 ) . '.' . strtolower( pathinfo( $photo, PATHINFO_EXTENSION ) ),
					'tmp_name' => $tmp,
				), $post_id );
				if ( is_wp_error( $attachment_id ) || ! wp_attachment_is_image( $attachment_id ) ) {
					throw new RuntimeException( '写真をメディアに保存できませんでした。' );
				}
			} finally {
				if ( is_file( $tmp ) ) {
					unlink( $tmp );
				}
			}
			$previous[ $key ] = $attachment_id;
			update_post_meta( $post_id, '_luna_hq_photos', $previous );
		}
		$next[] = $attachment_id;
	}
	return $next;
}

add_action( 'template_redirect', function () {
	if ( '1' !== ( $_GET['luna_oms_hostinger_catalog'] ?? null ) ) {
		return;
	}
	$catalog = array();
	if ( function_exists( 'wel_get_item' ) && function_exists( 'wel_get_skus' ) ) {
		$ids = get_posts( array( 'post_type' => 'post', 'post_status' => 'publish', 'meta_key' => LUNA_HQ_META, 'fields' => 'ids', 'numberposts' => -1 ) );
		foreach ( $ids as $id ) {
			$saved = get_post_meta( $id, LUNA_HQ_META, true );
			$item = wel_get_item( $id );
			$skus = wel_get_skus( $id, 'sort' );
			if ( ! is_array( $saved ) || ! empty( $saved['pending'] ) || empty( $item['itemCode'] ) || ! $skus ) {
				continue;
			}
			$name = (string) $item['itemName'];
			$images = array();
			foreach ( (array) ( $item['itemPicts'] ?? array() ) as $i => $attachment_id ) {
				$src = wp_get_attachment_image_src( (int) $attachment_id, 'large' );
				if ( $src ) {
					$images[] = array( 'src' => $src[0], 'alt' => $name . ' 商品写真' . ( $i + 1 ), 'width' => $src[1], 'height' => $src[2] );
				}
			}
			$options = array();
			foreach ( $skus as $sku ) {
				$options[] = array(
					'code' => $sku['code'], 't' => $sku['name'], 'price' => (float) $sku['price'],
					'basisPrice' => (float) $sku['price'], 'soldout' => (int) $sku['stock'] >= 2 ||
						( '' !== (string) $sku['stocknum'] && (int) $sku['stocknum'] < 1 ),
				);
			}
			$catalog[] = array(
				'id' => 'wc' . $id, 'code' => $item['itemCode'], 'title' => $name,
				'price' => min( array_column( $options, 'price' ) ), 'skus' => $options,
				'image' => $images[0]['src'] ?? '', 'photos' => $images, 'sourceUrl' => get_permalink( $id ),
				'categories' => $saved['cats'], 'subs' => $saved['subs'],
				'stockState' => $saved['stock'], 'eta' => $saved['eta'], 'minq' => $saved['orderFields']['minimum'] ?? 1, 'pack' => 1,
				'embroidery' => $saved['embroidery'] ?? null,
				'orderFields' => $saved['orderFields'] ?? null,
				'hasName' => ! empty( $saved['hasName'] ) || ! empty( $saved['embroidery'] ),
			);
		}
	}
	nocache_headers();
	header( 'Content-Type: application/javascript; charset=UTF-8' );
	echo 'window.LUNA_HQ_CATALOG = ' . wp_json_encode( $catalog, JSON_HEX_TAG | JSON_HEX_AMP ) . ";\n";
	echo <<<'JS'
(() => {
  'use strict';
  const data = window.SAMPLE_CATALOG;
  if (!data || !Array.isArray(data.products)) return;
  const items = new Map();
  for (const item of window.LUNA_HQ_CATALOG || []) {
    if (data.products.some(p => String(p.id) === item.id || String(p.code).toLowerCase() === item.code.toLowerCase())) continue;
    const embroidery = item.embroidery;
    const joined = item.orderFields?.embroidery;
    const profileFields = joined ? item.orderFields.fields : [];
    const fields = joined ? profileFields.map(field => ({
      k: field.id, part: field.type === 'select' ? 'choice' : field.type, role: field.role,
      label: field.label, req: field.required || !!field.when, ph: field.hint, lim: field.limit,
      ...(field.type === 'select' ? {opts: field.choices.map(({text, fee}) => ({
        t: text, fee: fee && {amt: fee.amount, per: fee.unit ? 'unit' : 'order', from: fee.quote}
      }))} : {}),
      ...(field.over ? {over: {base: field.over.base, per: field.over.per, perUnit: field.over.unit}} : {}),
      ...(field.when ? {showIf: {f: profileFields.findIndex(source => source.label === field.when.label), has: field.when.contains}} : {})
    })) : !embroidery ? [] : embroidery.mode === 'phrase' ?
      [{k:'embroidery', part:'choice', label:'刺繍内容', req:true, opts:embroidery.phrases.map(t => ({t}))}] :
      [{k:'embroidery', part:'area', label:'刺繍内容', req:true, lim:embroidery.max}];
    const notes = !embroidery || embroidery.mode !== 'free' ? [] :
      ['基本価格に' + embroidery.included + '文字を含みます。超過1文字につき1個あたり' + embroidery.fee + '円です。'];
    if (embroidery?.charset === 'latin') notes.push('刺繍の入力は半角英字（A–Z、a–z）のみです。');
    if (joined) {
      notes.push('刺繍「' + joined.name + '」：基本価格に' + joined.included + '文字、上限' + joined.max +
        '文字、超過1文字につき1個あたり' + joined.fee + '円です。');
      if (joined.charset === 'latin') notes.push('刺繍の入力は半角英字（A–Z、a–z）のみです。');
    }
    data.products.push(Object.assign({
      spec: {code: item.code, pid: item.id, fields, skus: [], notes, requireInput: !!(embroidery || joined)},
      tags: item.hasName ? ['名入れ'] : [], category: '', petit: (item.categories || []).includes('petit')
    }, item));
    items.set(item.id, item);
  }
  if (/\/sample-cart\.html$/.test(location.pathname)) {
    document.addEventListener('DOMContentLoaded', function () {
      const orderForm = window.OrderForm;
      if (!orderForm) return;
      const evaluate = orderForm.evaluate;
      orderForm.evaluate = function (product, row) {
        const details = evaluate(product, row);
        const text = row.values?.f0;
        if (product?.embroidery?.charset === 'latin' && typeof text === 'string' && /[^A-Za-z]/.test(text)) {
          details.bad.push('刺繍内容には半角英字（A–Z、a–z）のみ入力できます。');
        }
        if (product?.orderFields?.embroidery) {
          const skuName = product.skus[row.sku]?.t.normalize('NFKC') || '';
          for (const field of product.orderFields.fields) {
            const value = details.summary.find(entry => entry.label === field.label)?.text;
            if (typeof value !== 'string') continue;
            if (field.max && Array.from(value).length > field.max) details.bad.push(field.label + 'は' + field.max + '文字までです。');
            if (field.charset === 'latin' && /[^A-Za-z]/.test(value)) details.bad.push(field.label + 'は半角英字のみです。');
            if (field.choices.some(choice => choice.text === value && choice.fee?.quote)) details.bad.push(field.label + 'は要見積りです。');
            const variant = field.type === 'select' && value.normalize('NFKC').match(/(?:^|[・/（(\s])([A-Z])\.?\s*(?:タイプのみ|をご注文の方のみ)/u);
            if (variant && !new RegExp('(?:^|[)・\\s])' + variant[1] + '[.:]').test(skuName)) {
              details.bad.push(field.label + 'は' + variant[1] + 'タイプでご注文ください。');
            }
          }
        }
        return details;
      };
    }, { once: true });
  }
  if (!/\/item-design\.html$/.test(location.pathname)) return;
  const item = items.get(new URLSearchParams(location.search).get('id'));
  if (!item) return;
  const sku = () => item.skus[Number(document.getElementById('product-sku')?.value || 0)];
  function addOrderFields(form) {
    const profile = item.orderFields;
    if (!profile || form.querySelector('[data-hq-fields]')) return;
    const box = document.createElement('fieldset');
    box.dataset.hqFields = '';
    box.style.cssText = 'margin:12px 0;padding:12px;border:1px solid #cdbca8;border-radius:10px;display:grid;gap:10px;min-width:0';
    const title = document.createElement('legend');
    title.textContent = '注文時に指定する内容';
    box.append(title);
    const fields = profile.fields.slice();
    if (item.embroidery) {
      const rule = item.embroidery;
      fields.push({
        label: '名入れのお名前', type: rule.mode === 'phrase' ? 'select' : 'area', required: true, limit: rule.max,
        choices: rule.phrases.map(text => ({text})), when: null, over: null, charset: rule.charset
      });
    }
    const controls = new Map();
    for (const field of fields) {
      const label = document.createElement('label');
      label.style.cssText = 'display:grid;gap:4px';
      label.append(field.label + (field.required || field.when ? '（必須）' : ''));
      const input = document.createElement(field.type === 'area' ? 'textarea' : field.type === 'select' ? 'select' : 'input');
      input.style.cssText = 'max-width:100%;min-height:38px;padding:5px 8px';
      if (field.type === 'select') {
        input.add(new Option('選んでください', ''));
        for (const choice of field.choices) {
          const fee = choice.fee;
          const note = fee ? fee.quote ? '（要見積り）' : fee.amount ? '（+' + fee.amount.toLocaleString('ja-JP') + '円' + (fee.unit ? '／個' : '／注文') + '）' : '' : '';
          const option = new Option(choice.text + note, choice.text);
          option.disabled = !!fee?.quote;
          input.add(option);
        }
      } else {
        if (field.hint) input.placeholder = field.hint;
        if (field.type === 'area') input.rows = 3;
        if (field.limit) {
          const hint = document.createElement('small');
          hint.textContent = field.over ? field.limit + '文字まで基本料金。超過1文字あたり' +
            field.over.per + '円' + (field.over.unit ? '／個' : '') +
            (field.over.base ? '、超過時の基本料' + field.over.base + '円／注文' : '') : field.limit + '文字まで';
          label.append(hint);
        }
      }
      label.append(input);
      box.append(label);
      controls.set(field.label, {field, label, input});
    }
    function update() {
      for (const {field, label, input} of controls.values()) {
        const active = !field.when || !!controls.get(field.when.label)?.input.value.includes(field.when.contains);
        label.hidden = !active;
        label.style.display = active ? 'grid' : 'none';
        input.disabled = !active;
        input.required = active && !!(field.required || field.when);
        const max = field.over ? 1000 : field.limit || (field.type === 'area' ? 1000 : 250);
        const invalid = field.charset === 'latin' && /[^A-Za-z]/.test(input.value);
        input.setCustomValidity(invalid ? '半角英字（A–Z、a–z）だけで入力してください。' :
          field.type !== 'select' && [...input.value].length > max ? max + '文字まで入力してください。' : '');
      }
    }
    box.addEventListener('input', update);
    box.addEventListener('change', update);
    form.prepend(box);
    update();
    return {controls, update};
  }
  let orderControls;
  function paint() {
    const form = document.getElementById('product-buy');
    if (!form) return;
    if (item.orderFields && !item.orderFields.embroidery && !orderControls) orderControls = addOrderFields(form);
    let status = form.parentElement.querySelector('.service-stock, [data-hq-stock]');
    if (!status) {
      status = document.createElement('p');
      status.className = 'service-stock';
      status.dataset.hqStock = '';
      form.before(status);
    }
    const waiting = item.stockState === 'wait';
    const blocked = !sku() || sku().soldout;
    status.textContent = waiting && item.eta ? '入荷待ち　入荷予定日：' + item.eta : blocked ? '欠品・注文できません' :
      item.stockState === 'few' ? '残りわずか' : '在庫あり';
    const notice = form.parentElement.querySelector('.demo-notice');
    if (notice) notice.textContent = 'Hostinger検証店の商品です。';
    for (const button of document.querySelectorAll('#product-buy .pcbuy, .sticky-buy button')) {
      button.disabled = blocked;
      button.setAttribute('aria-disabled', String(blocked));
      button.textContent = blocked ? (waiting ? '入荷待ち' : '欠品') :
        item.embroidery || item.orderFields?.embroidery ? 'カートに入れる' : 'Welcartで購入手続きへ';
    }
    const feedback = document.getElementById('product-feedback');
    if (feedback) feedback.textContent = '';
  }
  document.addEventListener('DOMContentLoaded', () => setTimeout(paint, 0));
  window.addEventListener('load', paint);
  document.addEventListener('change', event => {
    if (event.target.id === 'product-sku') setTimeout(paint, 0);
  }, true);
  function buy(event) {
    if ((!item.orderFields && item.embroidery || item.orderFields?.embroidery) && sku() && !sku().soldout) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    const selected = sku();
    if (!selected || selected.soldout) return;
    if (!item.orderFields) {
      location.assign(item.sourceUrl);
      return;
    }
    const form = document.getElementById('product-buy');
    if (!orderControls) orderControls = addOrderFields(form);
    const quantity = form.querySelector('input[type="number"]');
    if (quantity) {
      quantity.min = String(item.minq);
      quantity.setCustomValidity(Number(quantity.value) < item.minq ? item.minq + '個以上でご注文ください。' : '');
    }
    orderControls.update();
    if (!form.reportValidity()) return;
    const post = document.createElement('form');
    post.method = 'POST';
    post.action = '/usces-cart/';
    const key = '[' + item.id.slice(2) + '][' + encodeURIComponent(selected.code) + ']';
    function value(name, text) {
      const input = document.createElement('input');
      input.type = 'hidden';
      input.name = name;
      input.value = text;
      post.append(input);
    }
    function option(name, text) {
      value('itemOption' + key + '[' + encodeURIComponent(name).replace(/%20/g, '+').replace(/[!'()*~]/g, ch => '%' + ch.charCodeAt(0).toString(16).toUpperCase()) + ']', text);
    }
    value('quant' + key, quantity?.value || String(item.minq));
    value('inCart' + key, 'カートへ入れる');
    value('usces_referer', item.sourceUrl);
    option('注文欄の受付版', item.orderFields.version);
    if (item.embroidery) option('刺繍受付版', item.embroidery.version);
    for (const [label, {input}] of orderControls.controls) {
      option(label, input.disabled ? '' : input.value || (input.tagName === 'SELECT' ? '#NONE#' : ''));
    }
    document.body.append(post);
    post.submit();
  }
  document.addEventListener('submit', event => {
    if (event.target.id === 'product-buy') buy(event);
  }, true);
  document.addEventListener('click', event => {
    if (event.target.closest('#product-buy .pcbuy, .sticky-buy button')) buy(event);
  }, true);
})();
JS;
	exit;
}, 0 );
