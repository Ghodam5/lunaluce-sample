<?php
/**
 * WordPress(Welcart)のメディアに登録されている写真を、圧縮版(WebP)に差し替える。
 * 元のファイルは消さず上書きもしない。添付のIDと題名は変えないので、商品と写真のつながりはそのまま。
 *
 *   php wp-recompress.php --wp=<WordPressのフォルダ>            試し(サイトは何も変えない)
 *   php wp-recompress.php --wp=<フォルダ> --apply [--limit=20]  差し替える
 *   php wp-recompress.php --wp=<フォルダ> --restore             差し替える前に戻す
 * 本店(luna-luce.jp)では動かない。
 */
if ( 'cli' !== PHP_SAPI ) {
	exit( 1 );
}
$opt = getopt( '', array( 'wp:', 'apply', 'restore', 'limit:' ) );
foreach ( array_slice( $argv, 1 ) as $a ) {
	// 打ち間違いを「試し」と取り違えないように、知らない指定は止める
	if ( ! preg_match( '/^--(wp=.+|apply|restore|limit=\d+)$/', $a ) ) {
		fwrite( STDERR, "知らない指定です: $a\n" );
		exit( 1 );
	}
}
if ( empty( $opt['wp'] ) || ! is_file( rtrim( $opt['wp'], '/\\' ) . '/wp-load.php' ) ) {
	fwrite( STDERR, "--wp=<WordPressのフォルダ> を指定してください\n" );
	exit( 1 );
}
const LUNA_MAX_EDGE = 2000; // profiles.json の zoom と同じ
const LUNA_QUALITY  = 82;
const LUNA_META     = '_luna_before_compress';

require rtrim( $opt['wp'], '/\\' ) . '/wp-load.php';
require_once ABSPATH . 'wp-admin/includes/image.php';

$host = (string) wp_parse_url( home_url(), PHP_URL_HOST );
if ( preg_match( '/(^|\.)luna-luce\.jp$/i', $host ) ) {
	fwrite( STDERR, "本店(luna-luce.jp)では動かしません\n" );
	exit( 1 );
}
$apply   = isset( $opt['apply'] );
$restore = isset( $opt['restore'] );
$limit   = isset( $opt['limit'] ) ? (int) $opt['limit'] : 0;
if ( $apply && $restore ) {
	fwrite( STDERR, "--apply と --restore は一緒に使えません\n" );
	exit( 1 );
}
echo "サイト: " . home_url() . "\n";

$ids = get_posts( array( 'post_type' => 'attachment', 'post_status' => 'any', 'numberposts' => -1, 'fields' => 'ids', 'orderby' => 'ID', 'order' => 'ASC',
	'post_mime_type' => $restore ? '' : array( 'image/jpeg', 'image/png', 'image/webp' ) ) );

if ( $restore ) {
	$n = 0;
	foreach ( $ids as $id ) {
		$old = get_post_meta( $id, LUNA_META, true );
		if ( ! is_array( $old ) ) {
			continue;
		}
		update_post_meta( $id, '_wp_attached_file', wp_slash( $old['file'] ) );
		wp_update_attachment_metadata( $id, $old['metadata'] );
		wp_update_post( array( 'ID' => $id, 'post_mime_type' => $old['mime'] ) );
		delete_post_meta( $id, LUNA_META );
		$n++;
	}
	echo "元に戻した写真: {$n}枚\n";
	exit( 0 );
}

if ( ! wp_image_editor_supports( array( 'mime_type' => 'image/webp' ) ) ) {
	fwrite( STDERR, "このサーバーはWebPを作れません\n" );
	exit( 1 );
}
$count = array( 'target' => 0, 'done' => 0, 'keep' => 0, 'already' => 0, 'fail' => 0 );
$before = 0;
$after  = 0;
foreach ( $ids as $id ) {
	if ( $limit && $count['target'] >= $limit ) {
		break;
	}
	if ( get_post_meta( $id, LUNA_META, true ) ) {
		$count['already']++;
		continue;
	}
	$current = get_attached_file( $id );
	$source  = wp_get_original_image_path( $id ); // 大きい写真はWordPressが縮めた版を使うので、元の写真から作る
	$source  = $source && is_file( $source ) ? $source : $current;
	if ( ! $current || ! is_file( $current ) ) {
		echo "ID $id: ファイルがありません\n";
		$count['fail']++;
		continue;
	}
	$editor = wp_get_image_editor( $source );
	if ( is_wp_error( $editor ) ) {
		echo "ID $id: 読めません " . $editor->get_error_message() . "\n";
		$count['fail']++;
		continue;
	}
	$count['target']++;
	$editor->maybe_exif_rotate();
	$size = $editor->get_size();
	$big  = max( $size['width'], $size['height'] ) > LUNA_MAX_EDGE;
	if ( $big ) {
		$editor->resize( LUNA_MAX_EDGE, LUNA_MAX_EDGE, false );
	}
	$editor->set_quality( LUNA_QUALITY );
	$dir  = dirname( $current );
	$name = wp_unique_filename( $dir, pathinfo( $source, PATHINFO_FILENAME ) . '-lc.webp' );
	$tmp  = $apply ? "$dir/$name" : get_temp_dir() . 'luna-dry-' . getmypid() . '.webp';
	$saved = $editor->save( $tmp, 'image/webp' );
	if ( is_wp_error( $saved ) ) {
		echo "ID $id: 作れません " . $saved->get_error_message() . "\n";
		$count['fail']++;
		continue;
	}
	clearstatcache();
	$old_bytes = filesize( $current );
	$new_bytes = filesize( $saved['path'] );
	$before   += $old_bytes;
	// 小さくならないものは差し替えない
	if ( $new_bytes >= $old_bytes * 0.9 ) {
		unlink( $saved['path'] );
		$after += $old_bytes;
		$count['keep']++;
		continue;
	}
	$after += $new_bytes;
	$count['done']++;
	if ( ! $apply ) {
		unlink( $saved['path'] );
		continue;
	}
	update_post_meta( $id, LUNA_META, wp_slash( array(
		'file'     => get_post_meta( $id, '_wp_attached_file', true ),
		'mime'     => get_post_mime_type( $id ),
		'metadata' => wp_get_attachment_metadata( $id, true ),
	) ) );
	update_attached_file( $id, $saved['path'] );
	wp_update_post( array( 'ID' => $id, 'post_mime_type' => 'image/webp' ) );
	wp_update_attachment_metadata( $id, wp_generate_attachment_metadata( $id, $saved['path'] ) );
}
printf( "%s\n対象 %d枚 / %s %d枚 / 小さくならないのでそのまま %d枚 / 済み %d枚 / 失敗 %d枚\n写真の容量(大元の1枚ずつの合計): %.1fMB → %.1fMB\n",
	$apply ? '差し替えました(元のファイルは残っています)' : '試し(サイトは何も変えていません)',
	$count['target'], $apply ? '差し替えた' : '差し替える予定', $count['done'], $count['keep'], $count['already'], $count['fail'], $before / 1e6, $after / 1e6 );
exit( $count['fail'] ? 2 : 0 );
