<?php
declare(strict_types=1);

/** Router for `php -S` during local Vite development; not included in release. */
$path = parse_url($_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH) ?: '/';
$root = dirname(__DIR__);

if (preg_match('#^/(?:\.env(?:\..*)?|cache(?:/|$)|\.git(?:/|$))#', $path)) {
    http_response_code(403);
    return true;
}
if ($path === '/api/tts.php') {
    require $root . '/api/tts.php';
    return true;
}
if (str_starts_with($path, '/api/')) {
    http_response_code(403);
    return true;
}
if (str_starts_with($path, '/win98-assets/')) {
    $base = realpath($root . '/dist');
    $file = realpath($root . '/dist' . $path);
    if ($base !== false && $file !== false && is_file($file) && str_starts_with($file, $base . DIRECTORY_SEPARATOR)) {
        $mime = function_exists('mime_content_type') ? mime_content_type($file) : false;
        header('Content-Type: ' . ($mime ?: 'application/octet-stream'));
        readfile($file);
        return true;
    }
}
http_response_code(404);
return true;
