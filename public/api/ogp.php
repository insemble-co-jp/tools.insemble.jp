<?php
/**
 * OGPチェッカー：ページの <head> を取得して、メタ情報を JSON で返す
 * 置き場所：公開ディレクトリ直下 /api/ogp.php（Astro の public/ に入れてあるので、build で dist/api/ に出る）
 * 必要なもの：PHP 8.0 以上、cURL、DOM、mbstring（Xserver は標準で有効）
 *
 * 採点は src/lib/ogp.js（ブラウザ側）で行う。ここは取得だけ。
 * URLは POST の本文で受け取る（GET の ?url= だとサーバーのアクセスログに30日残るため）。
 * 入力URLと結果は保存しない（レート制限用に、IPから作った元に戻せない値と回数だけを、公開フォルダの外に約2分だけ置く）。
 * エラーのログにも、入力URLやIPアドレスは書かない。
 */

// 警告やエラーの文言を、レスポンス（JSON）に混ぜない。サーバーが「画面に出す」設定になっていても、ここで止めてログにだけ残す
// （文言にはファイルの場所が入るうえ、JSON の前に出ると結果が壊れるため）。例外のログに関数の引数（URLなど）を載せない
ini_set('display_errors', '0');
ini_set('html_errors', '0');
ini_set('log_errors', '1');
ini_set('zend.exception_ignore_args', '1');
error_reporting(E_ALL);

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');
header('X-Robots-Tag: noindex, nofollow');
header('X-Content-Type-Options: nosniff');
header("Content-Security-Policy: default-src 'none'; frame-ancestors 'none'");

const MAX_BYTES = 2 * 1024 * 1024; // 2MB まで読む
const MAX_REDIRECTS = 5;
const TOTAL_SECONDS = 12;           // 取得全体（リダイレクトをたどる分も含む）の締め切り。1件でサーバーを長く占有させない
const RATE_PER_MIN = 20;            // 1IPあたり1分20回まで
const PORTS = [80, 443];            // 接続してよいポート
const META_MAX = 60;                // 返すメタタグの数の上限
const UA = 'Mozilla/5.0 (compatible; insemble-tools-ogp/1.0; +https://tools.insemble.jp/ogp/)';

function out(array $a, int $code = 200): void {
  http_response_code($code);
  // ページ側の文字コードがおかしくても JSON が空にならないよう、壊れた文字は「�」に置き換える
  echo json_encode($a, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_INVALID_UTF8_SUBSTITUTE);
  exit;
}
function fail(string $msg, int $code = 400): void { out(['ok' => false, 'error' => $msg], $code); }

// 思いがけない例外でも、JSON の形でエラーを返す（ログには例外の種類と行だけ。URLは書かない）
set_exception_handler(function (Throwable $e): void {
  error_log('ogp.php: ' . get_class($e) . ' (line ' . $e->getLine() . ')');
  fail('ページを読み取れませんでした。少し時間をおいて、もう一度お試しください。', 500);
});

if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') fail('POST でリクエストしてください。', 405);
// ほかのサイトのページから、訪問者のブラウザ経由で使われないようにする（ヘッダーを送らない古いブラウザは通す）
$sfs = $_SERVER['HTTP_SEC_FETCH_SITE'] ?? '';
if ($sfs !== '' && $sfs !== 'same-origin') fail('このページからは使えません。', 403);

/* ---- レート制限（簡易） ----
   置き場所は公開フォルダの外（Xserver なら /home/ユーザー/ドメイン/.ogp-rl）。作れないときは一時フォルダ。
   サブドメインは public_html/サブドメイン名/ に置かれるので、「2つ上」ではなく public_html の1つ上を探す。
   ファイル名は秘密の鍵で作ったハッシュなので、ファイルからIPは割り出せない。古いものは毎回消す。 */
function rl_dir(): string {
  $pos = strpos(__DIR__, '/public_html/');
  $d = ($pos !== false ? substr(__DIR__, 0, $pos) : dirname(__DIR__, 2)) . '/.ogp-rl';
  // 念のため：公開フォルダの中になってしまうときは使わない
  $root = realpath($_SERVER['DOCUMENT_ROOT'] ?? '') ?: '';
  if (strpos($d, '/public_html/') !== false || ($root !== '' && strpos($d . '/', $root . '/') === 0)) return sys_get_temp_dir();
  if (is_dir($d) || @mkdir($d, 0700)) return $d;
  return sys_get_temp_dir();
}
// 鍵を読めない・書いて残せないときは null（毎回ちがう鍵になると、回数が数えられないため）
function rl_secret(string $dir): ?string {
  $f = $dir . '/ogp_rl_key';
  $k = is_file($f) ? (string) @file_get_contents($f) : '';
  if (strlen($k) >= 32) return $k;
  $k = bin2hex(random_bytes(32));
  if (@file_put_contents($f, $k, LOCK_EX) === false) return null;
  @chmod($f, 0600);
  return $k;
}
// IPv6 は /64 でまとめて数える（1台でアドレスを変えながら回避されないように）
function rl_client(string $ip): string {
  $bin = @inet_pton($ip);
  return ($bin !== false && strlen($bin) === 16) ? bin2hex(substr($bin, 0, 8)) : $ip;
}
/* 今の1分の回数を1つ足して、足す前の回数を返す。置き場所に書けない（開けない・ロックできない）ときは null */
function rl_hit(string $dir): ?int {
  foreach (glob($dir . '/ogp_rl_*.cnt') ?: [] as $f) if (@filemtime($f) < time() - 120) @unlink($f);
  $key = rl_secret($dir);
  if ($key === null) return null;
  $bucket = $dir . '/ogp_rl_' . hash_hmac('sha256', rl_client((string) ($_SERVER['REMOTE_ADDR'] ?? '0')) . '|' . date('YmdHi'), $key) . '.cnt';
  // 読んで足して書くまでをロックして、同時アクセスですり抜けないようにする
  $fp = @fopen($bucket, 'c+');
  if (!$fp) return null;
  if (!flock($fp, LOCK_EX)) { fclose($fp); return null; }
  $n = (int) stream_get_contents($fp);
  if ($n < RATE_PER_MIN) { ftruncate($fp, 0); rewind($fp); fwrite($fp, (string) ($n + 1)); fflush($fp); }
  flock($fp, LOCK_UN);
  fclose($fp);
  return $n;
}
$rlDir = rl_dir();
$n = rl_hit($rlDir);
// 置き場所に書けないときは、一時フォルダで数える。それも書けないときは、ツールを止めずに通し、ログにだけ残す
// （全員が使えなくなるのを避けるため。ログには入力URLもIPも書かない）
if ($n === null && $rlDir !== sys_get_temp_dir()) $n = rl_hit(sys_get_temp_dir());
if ($n === null) error_log('ogp.php: rate limit skipped (the counter file could not be written)');
elseif ($n >= RATE_PER_MIN) fail('短い時間にチェックが続いたため、いったん受け付けを止めています。1分ほど待ってから、もう一度お試しください。', 429);

/* ---- 入力チェック ---- */
// url[]= のように配列で送られたときも、警告を出さずにエラーにする
$raw = $_POST['url'] ?? '';
if (!is_string($raw)) fail('URLを読み取れませんでした。URLを1つだけ入れて、もう一度お試しください。');
$url = trim($raw);
if ($url === '' || strlen($url) > 2048) fail('URLを読み取れませんでした。URLが空でないか、2048文字を超えていないかを確かめてください。');
if (!preg_match('#^https?://#i', $url)) $url = 'https://' . $url;
$p = parse_url($url);
if (!$p || empty($p['host']) || !in_array(strtolower($p['scheme'] ?? ''), ['http', 'https'], true)) fail('URLとして読み取れませんでした。空白や全角の文字が混ざっていないかを確かめて、もう一度お試しください。');

/* ---- SSRF対策：公開IPだけに接続する ---- */
function resolve_public(string $host): ?string {
  if (filter_var($host, FILTER_VALIDATE_IP)) $ips = [$host];
  else {
    $ips = gethostbynamel($host) ?: [];
    $v6 = @dns_get_record($host, DNS_AAAA) ?: [];
    foreach ($v6 as $r) if (!empty($r['ipv6'])) $ips[] = $r['ipv6'];
  }
  if (!$ips) return null;
  // PHP 8.2 以上は GLOBAL_RANGE（共有アドレス 100.64.0.0/10 なども弾く）。古い PHP は従来の組み合わせ
  $flags = defined('FILTER_FLAG_GLOBAL_RANGE') ? FILTER_FLAG_GLOBAL_RANGE : (FILTER_FLAG_NO_PRIV_RANGE | FILTER_FLAG_NO_RES_RANGE);
  foreach ($ips as $ip) {
    if (!filter_var($ip, FILTER_VALIDATE_IP, $flags)) return null;
  }
  return $ips[0];
}

/* ---- 取得（リダイレクトは1回ずつ検証しながら追う） ----
   全体の締め切り（TOTAL_SECONDS）を持ち、1回ごとの待ち時間は残りの時間までに縮める */
const TOO_SLOW = 'ページの応答に時間がかかりすぎたため、読み取れませんでした。少し時間をおいて、もう一度お試しください。';
$deadline = microtime(true) + TOTAL_SECONDS;
$cur = $url;
$body = '';
$status = 0;
for ($i = 0; $i <= MAX_REDIRECTS; $i++) {
  if ($deadline - microtime(true) < 1) fail(TOO_SLOW, 504);
  $u = parse_url($cur);
  $host = $u['host'] ?? '';
  $scheme = strtolower($u['scheme'] ?? '');
  if (!in_array($scheme, ['http', 'https'], true)) fail('このページは、このツールでは読み取れない形のURLへ移動するため、確かめられませんでした。ブラウザでページを開き、最後に表示されたURLを入れて、もう一度お試しください。');
  // ID・パスワード入りのURLは使わない（相手のサーバーに送ったり、結果に残したりしないように）
  if (isset($u['user']) || isset($u['pass'])) fail($i === 0
    ? 'IDやパスワードが入ったURLは、安全のためチェックしていません。URLの中の「ID:パスワード@」の部分を消して、もう一度お試しください。'
    : 'このページは、このツールでは読み取れない形のURLへ移動するため、確かめられませんでした。ブラウザでページを開き、最後に表示されたURLを入れて、もう一度お試しください。');
  $ipAddr = $host ? resolve_public($host) : null;
  if (!$ipAddr) fail('ページが見つかりませんでした。URLに入力の誤りがないか、インターネットに公開されているページかを確かめてください。社内だけのページや localhost のページは読み取れません。');
  $port = (int) ($u['port'] ?? ($scheme === 'https' ? 443 : 80));
  // 入力したURLか、転送先のURLかで伝え方を変える
  if (!in_array($port, PORTS, true)) fail($i === 0
    ? "ポート番号（:{$port}）が付いたURLは読み取れません。URLから「:{$port}」を消して、もう一度お試しください。"
    : 'このページは、このツールでは読み取れない形のURLへ移動するため、確かめられませんでした。ブラウザでページを開き、最後に表示されたURLを入れて、もう一度お試しください。');

  // 名前の解決（DNS）にかかった分も差し引いて、残りの時間で待つ
  $left = $deadline - microtime(true);
  if ($left < 1) fail(TOO_SLOW, 504);

  $buf = '';
  $ch = curl_init($cur);
  curl_setopt_array($ch, [
    CURLOPT_RETURNTRANSFER => false,
    CURLOPT_FOLLOWLOCATION => false,
    CURLOPT_TIMEOUT_MS => (int) min(10000, $left * 1000),
    CURLOPT_CONNECTTIMEOUT_MS => (int) min(5000, $left * 1000),
    CURLOPT_NOSIGNAL => true,
    CURLOPT_USERAGENT => UA,
    CURLOPT_HTTPHEADER => ['Accept: text/html,application/xhtml+xml;q=0.9,*/*;q=0.5', 'Accept-Language: ja,en;q=0.8'],
    CURLOPT_ENCODING => '',
    CURLOPT_PROTOCOLS => CURLPROTO_HTTP | CURLPROTO_HTTPS,
    CURLOPT_RESOLVE => [$host . ':' . $port . ':' . (strpos($ipAddr, ':') !== false ? '[' . $ipAddr . ']' : $ipAddr)],
    CURLOPT_WRITEFUNCTION => function ($ch, $chunk) use (&$buf) {
      $buf .= $chunk;
      // </head> まで読めたら、または上限に達したら打ち切る
      if (strlen($buf) > MAX_BYTES || stripos($buf, '</head>') !== false) return -1;
      return strlen($chunk);
    },
  ]);
  curl_exec($ch);
  $errno = curl_errno($ch);
  $status = (int) curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
  $loc = (string) curl_getinfo($ch, CURLINFO_REDIRECT_URL);
  // PHP 8 からは、変数を手放せば接続も閉じる（curl_close は 8.5 で非推奨。何もしない関数になっている）
  unset($ch);

  // 23 = 書き込み中断（自分で打ち切った）は正常扱い。28 = 時間切れ
  if ($errno === 28 && $buf === '') fail(TOO_SLOW, 504);
  if ($errno && $errno !== 23 && $buf === '') fail('ページを読み取れませんでした。URLに誤りがないか、ページが公開されているかを確かめて、もう一度お試しください。', 502);
  if ($status >= 300 && $status < 400 && $loc !== '') { $cur = $loc; continue; }
  $body = $buf;
  break;
}
// 移動が5回を超えたときと、移動先が書かれていないときで伝え方を変える
if ($status >= 300 && $status < 400) fail($i > MAX_REDIRECTS
  ? 'ページの転送（リダイレクト）が何度も続いたため、たどり着けませんでした。ブラウザでページを開き、最後に表示されたURLを入れて、もう一度お試しください。'
  : "ページを開けませんでした。サーバーから「HTTP {$status}」という応答が返っています。URLに誤りがないか、ページが公開されているかを確かめてください。");
if ($status >= 400) fail("ページを開けませんでした。サーバーから「HTTP {$status}」という応答が返っています。URLに誤りがないか、ページが公開されているかを確かめてください。");
if ($body === '') fail('ページは開けましたが、中身が空でした。URLに誤りがないかを確かめて、もう一度お試しください。');

/* ---- 文字コードをUTF-8へ ---- */
$head = preg_match('#<head\b[^>]*>(.*?)(</head>|$)#is', $body, $m) ? $m[1] : $body;
$cs = 'UTF-8';
if (preg_match('#<meta[^>]+charset=["\']?\s*([\w-]+)#i', $head, $c)) $cs = strtoupper($c[1]);
if ($cs !== 'UTF-8' && $cs !== 'UTF8') {
  // PHP 8 は知らない文字コード名だと例外を投げる（@ では止まらない）ので、そのときは変換せずに読む
  try {
    $conv = mb_convert_encoding($head, 'UTF-8', $cs);
    if ($conv !== false) $head = $conv;
  } catch (ValueError $e) {}
}

/* ---- 解析 ---- */
libxml_use_internal_errors(true);
$doc = new DOMDocument();
$doc->loadHTML('<?xml encoding="UTF-8"><html><head>' . $head . '</head><body></body></html>', LIBXML_NONET | LIBXML_NOERROR | LIBXML_NOWARNING);

$meta = [];
foreach ($doc->getElementsByTagName('meta') as $el) {
  $k = strtolower(trim($el->getAttribute('property') ?: $el->getAttribute('name')));
  // 採点に使う og:* / twitter:* / description だけを、数を決めて返す
  if (!preg_match('#^(?:(?:og|twitter):[a-z0-9:_.-]{1,50}|description)$#', $k) || isset($meta[$k])) continue;
  if (count($meta) >= META_MAX) break;
  $meta[$k] = mb_substr(trim($el->getAttribute('content')), 0, 1000);
}
$titleEl = $doc->getElementsByTagName('title')->item(0);
$title = $titleEl ? mb_substr(trim($titleEl->textContent), 0, 300) : '';
$canonical = '';
foreach ($doc->getElementsByTagName('link') as $l) {
  if (strtolower(trim($l->getAttribute('rel'))) === 'canonical') { $canonical = mb_substr(trim($l->getAttribute('href')), 0, 2048); break; }
}

out([
  'ok' => true,
  'url' => $url,
  'finalUrl' => $cur,
  'status' => $status,
  'title' => $title,
  'canonical' => $canonical,
  'meta' => $meta,
]);
