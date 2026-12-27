<?php
declare(strict_types=1);

/**
 * Win98 Speech Studio — PHP 8.4 endpoint for Apache shared hosting.
 * Edge Read Aloud is keyless; no framework, Composer, Node.js, or .env is needed.
 */

require_once __DIR__ . '/edge-tts.php';

final class TtsException extends RuntimeException
{
    public int $httpStatus;
    public string $errorCode;

    public function __construct(int $httpStatus, string $errorCode, string $message)
    {
        parent::__construct($message);
        $this->httpStatus = $httpStatus;
        $this->errorCode = $errorCode;
    }
}

function ttsEnvValue(string $key, string $default = ''): string
{
    $value = getenv($key);
    return $value === false || $value === '' ? $default : $value;
}

function ttsEnvInt(string $key, int $default): int
{
    $value = ttsEnvValue($key, (string) $default);
    if (!preg_match('/^[0-9]+$/', $value)) {
        return $default;
    }
    $number = (int) $value;
    return $number > 0 ? $number : $default;
}

function ttsProjectRoot(): string
{
    global $ttsRoot;
    return $ttsRoot ?? dirname(__DIR__);
}

function ttsLog(string $message): void
{
    // Deliberately log only fixed, non-sensitive diagnostics.
    error_log('[tts] ' . $message);
}

function ttsEnsureDirectory(string $directory): bool
{
    if (is_dir($directory)) {
        return is_writable($directory);
    }
    if (!@mkdir($directory, 0775, true) && !is_dir($directory)) {
        ttsLog('Cannot create cache directory.');
        return false;
    }
    return is_writable($directory);
}

function ttsCacheDir(): string
{
    $setting = ttsEnvValue('TTS_CACHE_DIR', 'cache');
    if ($setting === '') {
        $setting = 'cache';
    }
    $isAbsolute = $setting[0] === '/' || $setting[0] === '\\' || preg_match('/^[A-Za-z]:[\\\\\/]/', $setting) === 1;
    $directory = $isAbsolute ? $setting : ttsProjectRoot() . DIRECTORY_SEPARATOR . $setting;
    return rtrim($directory, DIRECTORY_SEPARATOR);
}

function ttsEdgeClient(): EdgeTtsClient
{
    return new EdgeTtsClient(
        ttsEnvInt('TTS_CONNECT_TIMEOUT_SEC', 15),
        ttsEnvInt('TTS_RECEIVE_TIMEOUT_SEC', 60)
    );
}

function ttsJsonResponse(int $status, array $payload): void
{
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    header('X-Content-Type-Options: nosniff');
    $json = json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_INVALID_UTF8_SUBSTITUTE);
    echo $json === false ? '{"error":"Internal server error.","code":"INTERNAL"}' : $json;
    exit;
}

function ttsError(int $status, string $code, string $message, array $headers = []): void
{
    foreach ($headers as $name => $value) {
        header($name . ': ' . $value);
    }
    // All endpoint messages are fixed safe strings; upstream bodies, URLs and
    // filesystem paths are never returned to the browser.
    ttsJsonResponse($status, ['error' => $message, 'code' => $code]);
}

function ttsReadJsonBody(int $maxBytes): array
{
    $contentLength = $_SERVER['CONTENT_LENGTH'] ?? '';
    if (is_numeric($contentLength) && (int) $contentLength > $maxBytes) {
        ttsError(413, 'TOO_LARGE', 'Request body is too large.');
    }
    $raw = file_get_contents('php://input', false, null, 0, $maxBytes + 1);
    if ($raw === false) {
        ttsError(400, 'BAD_JSON', 'Cannot read request body.');
    }
    if (strlen($raw) > $maxBytes) {
        ttsError(413, 'TOO_LARGE', 'Request body is too large.');
    }
    try {
        $data = json_decode($raw, true, 512, JSON_THROW_ON_ERROR);
    } catch (JsonException $exception) {
        ttsError(400, 'BAD_JSON', 'Invalid JSON body.');
    }
    if (!is_array($data)) {
        ttsError(400, 'BAD_JSON', 'JSON body must be an object.');
    }
    return $data;
}

function ttsTextLength(string $value): int
{
    if (function_exists('mb_strlen')) {
        return mb_strlen($value, 'UTF-8');
    }
    if (function_exists('iconv_strlen')) {
        $length = iconv_strlen($value, 'UTF-8');
        if ($length !== false) {
            return $length;
        }
    }
    $count = preg_match_all('/./us', $value, $matches);
    return $count === false ? strlen($value) : $count;
}

function ttsWriteFileAtomic(string $path, string $contents): bool
{
    $directory = dirname($path);
    if (!ttsEnsureDirectory($directory)) {
        return false;
    }
    $temporary = tempnam($directory, '.tts-');
    if ($temporary === false) {
        return false;
    }
    $written = file_put_contents($temporary, $contents, LOCK_EX);
    if ($written === false || !@rename($temporary, $path)) {
        @unlink($temporary);
        ttsLog('Cannot write cache file.');
        return false;
    }
    @chmod($path, 0664);
    return true;
}

function ttsTextValue(mixed $value): ?string
{
    return is_string($value) && $value !== '' ? $value : null;
}

function ttsNormalizeVoice(mixed $raw): ?array
{
    if (!is_array($raw)) {
        return null;
    }
    $shortName = ttsTextValue($raw['shortName'] ?? null)
        ?? ttsTextValue($raw['ShortName'] ?? null);
    $longName = ttsTextValue($raw['name'] ?? null)
        ?? ttsTextValue($raw['Name'] ?? null);
    if ($shortName === null && $longName !== null && str_starts_with($longName, 'Microsoft Server Speech Text to Speech Voice')) {
        $shortName = $longName;
    }
    if ($shortName === null) {
        return null;
    }
    $supported = true;
    try {
        EdgeTtsClient::normalizeVoiceName($shortName);
    } catch (EdgeTtsException $exception) {
        $supported = false;
    }
    $locale = ttsTextValue($raw['locale'] ?? null)
        ?? ttsTextValue($raw['Locale'] ?? null);
    if ($locale === null) {
        if (preg_match('/^([a-z]{2,}(?:-[A-Z][a-z]{3})?-[A-Z]{2,})/', $shortName, $matches) === 1) {
            $locale = $matches[1];
        } elseif (preg_match('/\(([^,()]+),/', $shortName, $matches) === 1) {
            $locale = trim($matches[1]);
        } else {
            $locale = 'en-US';
        }
    }
    $gender = ttsTextValue($raw['gender'] ?? null) ?? ttsTextValue($raw['Gender'] ?? null) ?? 'Unknown';
    $voiceType = ttsTextValue($raw['voiceType'] ?? null)
        ?? ttsTextValue($raw['VoiceType'] ?? null)
        ?? (stripos($shortName, 'neural') !== false ? 'Neural' : 'Standard');
    $displayName = ttsTextValue($raw['displayName'] ?? null)
        ?? ttsTextValue($raw['FriendlyName'] ?? null)
        ?? ttsTextValue($raw['LocalName'] ?? null)
        ?? $shortName;
    return [
        'name' => $displayName,
        'shortName' => $shortName,
        'locale' => $locale,
        'gender' => $gender,
        'voiceType' => $voiceType,
        // Edge personalities are not Azure speaking styles. Keep this empty so
        // old style/styledegree controls cannot send unsupported markup.
        'styleList' => [],
        'status' => ttsTextValue($raw['status'] ?? null) ?? ttsTextValue($raw['Status'] ?? null),
        'displayName' => $displayName,
        'description' => ttsTextValue($raw['description'] ?? null) ?? ttsTextValue($raw['Description'] ?? null),
        'supported' => $supported,
    ];
}

function ttsFetchEdgeVoices(?EdgeTtsClient $client = null): array
{
    $data = ($client ?? ttsEdgeClient())->listVoices();
    $voices = [];
    $seen = [];
    foreach ($data as $rawVoice) {
        $voice = ttsNormalizeVoice($rawVoice);
        if ($voice === null || isset($seen[$voice['shortName']])) {
            continue;
        }
        $seen[$voice['shortName']] = true;
        $voices[] = $voice;
    }
    if ($voices === []) {
        throw new TtsException(502, 'EMPTY_VOICES', 'Edge returned an empty voice list.');
    }
    return $voices;
}

function ttsReadVoicesCache(): ?array
{
    $path = ttsCacheDir() . DIRECTORY_SEPARATOR . 'voices.json';
    if (!is_file($path) || !is_readable($path)) {
        return null;
    }
    $raw = file_get_contents($path);
    if ($raw === false) {
        return null;
    }
    $data = json_decode($raw, true);
    if (!is_array($data) || !isset($data['voices']) || !is_array($data['voices'])) {
        return null;
    }
    $timestamp = isset($data['timestamp']) ? (int) $data['timestamp'] : 0;
    if ($timestamp <= 0 && isset($data['cachedAt'])) {
        $timestamp = strtotime((string) $data['cachedAt']) ?: 0;
    }
    $voices = [];
    foreach ($data['voices'] as $rawVoice) {
        $voice = ttsNormalizeVoice($rawVoice);
        if ($voice !== null) {
            $voices[] = $voice;
        }
    }
    return $voices === [] || $timestamp <= 0 ? null : ['voices' => $voices, 'timestamp' => $timestamp];
}

function ttsFallbackVoices(): array
{
    $rows = [
        ['en-US-AriaNeural', 'en-US', 'Female'],
        ['en-US-GuyNeural', 'en-US', 'Male'],
        ['en-US-JennyNeural', 'en-US', 'Female'],
        ['en-US-DavisNeural', 'en-US', 'Male'],
        ['en-GB-SoniaNeural', 'en-GB', 'Female'],
        ['en-GB-RyanNeural', 'en-GB', 'Male'],
        ['en-AU-NatashaNeural', 'en-AU', 'Female'],
        ['en-CA-LiamNeural', 'en-CA', 'Male'],
        ['de-DE-KatjaNeural', 'de-DE', 'Female'],
        ['de-DE-ConradNeural', 'de-DE', 'Male'],
        ['fr-FR-DeniseNeural', 'fr-FR', 'Female'],
        ['fr-FR-HenriNeural', 'fr-FR', 'Male'],
        ['es-ES-ElviraNeural', 'es-ES', 'Female'],
        ['es-MX-DaliaNeural', 'es-MX', 'Female'],
        ['it-IT-ElsaNeural', 'it-IT', 'Female'],
        ['pt-BR-FranciscaNeural', 'pt-BR', 'Female'],
        ['ru-RU-SvetlanaNeural', 'ru-RU', 'Female'],
        ['ru-RU-DmitryNeural', 'ru-RU', 'Male'],
        ['ja-JP-NanamiNeural', 'ja-JP', 'Female'],
        ['ko-KR-SunHiNeural', 'ko-KR', 'Female'],
        ['zh-CN-XiaoxiaoNeural', 'zh-CN', 'Female'],
        ['zh-CN-YunxiNeural', 'zh-CN', 'Male'],
        ['hi-IN-SwaraNeural', 'hi-IN', 'Female'],
        ['fi-FI-SelmaNeural', 'fi-FI', 'Female'],
        ['sv-SE-SofieNeural', 'sv-SE', 'Female'],
        ['uk-UA-PolinaNeural', 'uk-UA', 'Female'],
    ];
    $voices = [];
    foreach ($rows as [$shortName, $locale, $gender]) {
        $voices[] = [
            'name' => $shortName,
            'shortName' => $shortName,
            'locale' => $locale,
            'gender' => $gender,
            'voiceType' => 'Neural',
            'styleList' => [],
            'supported' => true,
        ];
    }
    return $voices;
}

function ttsGetVoices(?EdgeTtsClient $client = null): array
{
    $cache = ttsReadVoicesCache();
    $now = time();
    // The service catalog changes slowly: keep disk entries between 12 and 24h.
    $ttl = min(86400, max(43200, ttsEnvInt('TTS_VOICES_TTL_SEC', 86400)));
    if ($cache !== null && $now - $cache['timestamp'] < $ttl) {
        return ['voices' => $cache['voices'], 'source' => 'cache', 'cachedAt' => gmdate('c', $cache['timestamp'])];
    }
    try {
        $voices = ttsFetchEdgeVoices($client);
        $timestamp = time();
        $cacheJson = json_encode(['voices' => $voices, 'timestamp' => $timestamp], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
        if (is_string($cacheJson)) {
            ttsWriteFileAtomic(ttsCacheDir() . DIRECTORY_SEPARATOR . 'voices.json', $cacheJson);
        }
        return ['voices' => $voices, 'source' => 'edge', 'cachedAt' => gmdate('c', $timestamp)];
    } catch (Throwable $exception) {
        ttsLog('Edge voice fetch failed.');
    }
    if ($cache !== null) {
        return ['voices' => $cache['voices'], 'source' => 'STALE', 'cachedAt' => gmdate('c', $cache['timestamp'])];
    }
    return ['voices' => ttsFallbackVoices(), 'source' => 'fallback'];
}

function ttsXmlEscape(string $value): string
{
    return htmlspecialchars($value, ENT_XML1 | ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
}

function ttsClamp(float $value, float $minimum, float $maximum): float
{
    return min($maximum, max($minimum, $value));
}

function ttsSignedNumber(int $value, string $suffix): string
{
    return ($value >= 0 ? '+' : '') . $value . $suffix;
}

function ttsRateToSsml(mixed $rate): string
{
    $value = (int) round(ttsClamp((float) ($rate ?? 0), -100, 100));
    return ttsSignedNumber($value, '%');
}

function ttsPitchToSsml(mixed $pitch): string
{
    // The UI keeps its familiar -50..50 semitone control. Read Aloud accepts
    // relative Hz, so convert one semitone to 100 Hz at the protocol boundary.
    $value = (int) round(ttsClamp((float) ($pitch ?? 0), -50, 50) * 100);
    return ttsSignedNumber($value, 'Hz');
}

function ttsVolumeToSsml(mixed $volume): string
{
    $value = (int) round(ttsClamp((float) ($volume ?? 100), 0, 100));
    return ttsSignedNumber($value - 100, '%');
}

function ttsVoiceLocale(string $voice): string
{
    if (preg_match('/^([a-z]{2,}(?:-[A-Z][a-z]{3})?-[A-Z]{2,})/', $voice, $matches) === 1) {
        return $matches[1];
    }
    if (preg_match('/\(([^,()]+),/', $voice, $matches) === 1) {
        return trim($matches[1]);
    }
    return 'en-US';
}

function ttsBuildSsml(array $input): string
{
    $voice = EdgeTtsClient::normalizeVoiceName((string) ($input['voice'] ?? ''));
    $locale = ttsTextValue($input['locale'] ?? null) ?? ttsVoiceLocale($voice);
    $body = ttsXmlEscape((string) ($input['text'] ?? ''));
    $prosody = '<prosody rate="' . ttsRateToSsml($input['rate'] ?? 0)
        . '" pitch="' . ttsPitchToSsml($input['pitch'] ?? 0)
        . '" volume="' . ttsVolumeToSsml($input['volume'] ?? 100) . '">' . $body . '</prosody>';
    return '<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xml:lang="' . ttsXmlEscape($locale) . '">'
        . '<voice name="' . ttsXmlEscape($voice) . '">' . $prosody . '</voice></speak>';
}

function ttsConvertRateAttribute(string $value): string
{
    $value = trim($value);
    if (preg_match('/^([+-]?)([0-9]+(?:\.[0-9]+)?)%$/', $value, $matches) === 1) {
        $number = (float) $matches[2];
        if ($matches[1] === '-' || $number != 0.0) {
            return $matches[1] . $matches[2] . '%';
        }
        return '+0%';
    }
    if (preg_match('/^[0-9]+(?:\.[0-9]+)?$/', $value) === 1) {
        return '+' . $value . '%';
    }
    return $value;
}

function ttsConvertPitchAttribute(string $value): string
{
    $value = trim($value);
    if (preg_match('/^([+-]?)([0-9]+(?:\.[0-9]+)?)st$/', $value, $matches) === 1) {
        $hz = (int) round(((float) $matches[2]) * 100 * ($matches[1] === '-' ? -1 : 1));
        return ttsSignedNumber($hz, 'Hz');
    }
    if (preg_match('/^([+-]?)([0-9]+(?:\.[0-9]+)?)Hz$/', $value, $matches) === 1) {
        return ttsSignedNumber((int) round(((float) $matches[2]) * ($matches[1] === '-' ? -1 : 1)), 'Hz');
    }
    if (preg_match('/^[0-9]+(?:\.[0-9]+)?$/', $value) === 1) {
        return '+' . $value . 'Hz';
    }
    return $value;
}

function ttsConvertVolumeAttribute(string $value): string
{
    $value = trim($value);
    if (preg_match('/^([+-]?)([0-9]+(?:\.[0-9]+)?)%$/', $value, $matches) === 1) {
        if ($matches[1] === '' && (float) $matches[2] == 0.0) {
            return '+0%';
        }
        return $matches[1] . $matches[2] . '%';
    }
    // Unsigned numbers are the absolute 0..100 volume used by the old UI;
    // signed numbers are already relative values.
    if (preg_match('/^([0-9]+(?:\.[0-9]+)?)$/', $value, $matches) === 1) {
        $absolute = ttsClamp((float) $matches[1], 0, 100);
        $relative = (int) round($absolute - 100);
        return ttsSignedNumber($relative, '%');
    }
    if (preg_match('/^([+-])([0-9]+(?:\.[0-9]+)?)$/', $value, $matches) === 1) {
        return $matches[1] . $matches[2] . '%';
    }
    return $value;
}

function ttsConvertSsmlForEdge(string $ssml, string $fallbackVoice): string
{
    // Remove the Azure-only speaking-style extension. The remaining SSML is
    // still structurally validated below and by the original validator.
    $ssml = (string) preg_replace('~<mstts:express-as\b[^>]*>~i', '', $ssml);
    $ssml = (string) preg_replace('~</mstts:express-as\s*>~i', '', $ssml);
    $ssml = (string) preg_replace('~\s+xmlns:mstts\s*=\s*(["\']).*?\1~i', '', $ssml);
    $ssml = (string) preg_replace('~\s+styledegree\s*=\s*(["\']).*?\1~i', '', $ssml);
    $ssml = (string) preg_replace('~\s+style\s*=\s*(["\']).*?\1~i', '', $ssml);

    $ssml = (string) preg_replace_callback(
        '/(<voice\b[^>]*\bname\s*=\s*)(["\'])(.*?)\2/i',
        static function (array $matches) use ($fallbackVoice): string {
            $name = html_entity_decode($matches[3], ENT_QUOTES | ENT_XML1, 'UTF-8');
            try {
                $normalized = EdgeTtsClient::normalizeVoiceName($name);
            } catch (EdgeTtsException $exception) {
                $normalized = EdgeTtsClient::normalizeVoiceName($fallbackVoice);
            }
            return $matches[1] . $matches[2] . ttsXmlEscape($normalized) . $matches[2];
        },
        $ssml
    );

    $ssml = (string) preg_replace_callback(
        '/<prosody\b[^>]*>/i',
        static function (array $tag): string {
            $converted = (string) preg_replace_callback(
                '/(\s)(rate|pitch|volume)\s*=\s*(["\'])(.*?)\3/i',
                static function (array $attribute): string {
                    $name = strtolower($attribute[2]);
                    $value = html_entity_decode($attribute[4], ENT_QUOTES | ENT_XML1, 'UTF-8');
                    if ($name === 'rate') {
                        $value = ttsConvertRateAttribute($value);
                    } elseif ($name === 'pitch') {
                        $value = ttsConvertPitchAttribute($value);
                    } else {
                        $value = ttsConvertVolumeAttribute($value);
                    }
                    return $attribute[1] . $attribute[2] . '=' . $attribute[3] . ttsXmlEscape($value) . $attribute[3];
                },
                $tag[0]
            );
            return $converted;
        },
        $ssml
    );
    return $ssml;
}

function ttsValidateNumberFields(array $input): ?string
{
    foreach (['rate', 'pitch', 'volume', 'styleDegree'] as $field) {
        if (!array_key_exists($field, $input)) {
            continue;
        }
        $value = $input[$field];
        if ((!is_int($value) && !is_float($value)) || !is_finite((float) $value)) {
            return "Field '" . $field . "' must be a finite number.";
        }
    }
    return null;
}

function ttsValidateStringFields(array $input): ?string
{
    foreach (['locale', 'style'] as $field) {
        if (array_key_exists($field, $input) && !is_string($input[$field])) {
            return "Field '" . $field . "' must be a string.";
        }
    }
    return null;
}

function ttsValidateSsml(string $ssml): ?string
{
    $input = trim($ssml);
    if ($input === '') {
        return 'SSML is empty.';
    }
    if (preg_match('/<!DOCTYPE|<!ENTITY|<script[\s>]/i', $input) === 1) {
        return 'SSML must not contain a DOCTYPE, ENTITY, or script element.';
    }
    $withoutMisc = (string) preg_replace('~<\?[\s\S]*?\?>|<!--[\s\S]*?-->~', '', $input);
    if (preg_match('~<speak[\s>]~i', $withoutMisc, $rootMatch, PREG_OFFSET_CAPTURE) !== 1) {
        return 'SSML must start with a <speak> root element.';
    }
    $rootStart = $rootMatch[0][1];
    if (trim(substr($withoutMisc, 0, $rootStart)) !== '') {
        return 'SSML must start with a <speak> root element.';
    }
    $closeCount = preg_match_all('~</speak\s*>~i', $withoutMisc, $closeMatches, PREG_OFFSET_CAPTURE);
    if ($closeCount > 0) {
        $lastClose = $closeMatches[0][$closeCount - 1];
        if (trim(substr($withoutMisc, $lastClose[1] + strlen($lastClose[0]))) !== '') {
            return 'SSML must not contain text after </speak>.';
        }
    }
    if (preg_match('/&(?!amp;|lt;|gt;|quot;|apos;|#[0-9]+;|#x[0-9a-fA-F]+;)/', $input) === 1) {
        return 'SSML contains an unescaped or invalid & entity.';
    }

    $tokens = [];
    $length = strlen($input);
    $offset = 0;
    while (($start = strpos($input, '<', $offset)) !== false) {
        if (substr($input, $start, 4) === '<!--') {
            $end = strpos($input, '-->', $start + 4);
            if ($end === false) {
                return 'Unclosed XML comment.';
            }
            $tokens[] = substr($input, $start, $end + 3 - $start);
            $offset = $end + 3;
            continue;
        }
        if (substr($input, $start, 2) === '<?') {
            $end = strpos($input, '?>', $start + 2);
            if ($end === false) {
                return 'Unclosed XML processing instruction.';
            }
            $tokens[] = substr($input, $start, $end + 2 - $start);
            $offset = $end + 2;
            continue;
        }
        $quote = null;
        $end = null;
        for ($index = $start + 1; $index < $length; $index++) {
            $character = $input[$index];
            if ($quote !== null) {
                if ($character === $quote) {
                    $quote = null;
                }
            } elseif ($character === '"' || $character === "'") {
                $quote = $character;
            } elseif ($character === '>') {
                $end = $index;
                break;
            }
        }
        if ($end === null || $quote !== null) {
            return 'Unclosed or malformed XML tag.';
        }
        $tokens[] = substr($input, $start, $end + 1 - $start);
        $offset = $end + 1;
    }

    $stack = [];
    $rootSeen = false;
    $rootClosed = false;
    $voiceSeen = false;
    foreach ($tokens as $token) {
        if (str_starts_with($token, '<!--') || str_starts_with($token, '<?')) {
            continue;
        }
        if (preg_match('/^<!/i', $token) === 1) {
            return 'SSML must not contain declarations.';
        }
        if (!preg_match('/^<\s*(\/?)\s*([A-Za-z_][A-Za-z0-9_.:-]*)([\s\S]*?)\/?\s*>$/', $token, $matches)) {
            return 'Malformed XML tag.';
        }
        $closing = $matches[1] === '/';
        $rawName = $matches[2];
        $name = strtolower($rawName);
        $selfClosing = preg_match('~\/\s*>$~', $token) === 1;
        if ($closing) {
            if ($selfClosing) {
                return 'Malformed closing tag.';
            }
            $expected = array_pop($stack);
            if ($expected === null || $expected !== $name) {
                return 'Unbalanced </' . $rawName . '> tag.';
            }
            if ($name === 'speak') {
                $rootClosed = true;
            }
            continue;
        }
        if ($rootClosed || ($stack === [] && $rootSeen)) {
            return 'SSML must contain exactly one root element.';
        }
        if (!$rootSeen) {
            if ($name !== 'speak') {
                return 'SSML must start with a <speak> root element.';
            }
            $rootSeen = true;
        }
        if ($name === 'voice') {
            $voiceSeen = true;
        }
        if (!$selfClosing) {
            $stack[] = $name;
        }
    }
    if (!$rootSeen) {
        return 'SSML must start with a <speak> root element.';
    }
    if ($stack !== [] || !$rootClosed) {
        return 'Unbalanced <' . ($stack === [] ? 'speak' : $stack[count($stack) - 1]) . '> tag.';
    }
    if (!$voiceSeen) {
        return 'SSML must contain a <voice> element.';
    }
    return null;
}

function ttsLooksLikeSsml(string $value): bool
{
    // Batch export accepts plain text and complete SSML documents. Skip XML
    // misc before deciding whether the chunk is SSML.
    return preg_match('/^(?:\\s+|<\\?[\\s\\S]*?\\?>|<!--[\\s\\S]*?-->)*<speak[\\s>]/i', $value) === 1;
}

function ttsResolveSsml(array $input): array
{
    $voice = $input['voice'] ?? null;
    if (!is_string($voice) || trim($voice) === '') {
        return ['ssml' => '', 'error' => "Field 'voice' is required.", 'code' => 'VALIDATION'];
    }
    if (strlen($voice) > 200) {
        return ['ssml' => '', 'error' => "Field 'voice' is too long.", 'code' => 'VALIDATION'];
    }
    $numberError = ttsValidateNumberFields($input);
    if ($numberError !== null) {
        return ['ssml' => '', 'error' => $numberError, 'code' => 'VALIDATION'];
    }
    $stringError = ttsValidateStringFields($input);
    if ($stringError !== null) {
        return ['ssml' => '', 'error' => $stringError, 'code' => 'VALIDATION'];
    }
    $rawSsml = $input['ssml'] ?? null;
    if ($rawSsml !== null && $rawSsml !== '') {
        if (!is_string($rawSsml)) {
            return ['ssml' => '', 'error' => "Field 'ssml' must be a string.", 'code' => 'VALIDATION'];
        }
        $error = ttsValidateSsml($rawSsml);
        if ($error !== null) {
            return ['ssml' => '', 'error' => $error, 'code' => 'BAD_SSML'];
        }
        try {
            $converted = ttsConvertSsmlForEdge($rawSsml, trim($voice));
            $error = ttsValidateSsml($converted);
        } catch (EdgeTtsException $exception) {
            return ['ssml' => '', 'error' => 'Voice is not supported by Edge.', 'code' => 'VALIDATION'];
        }
        if ($error !== null) {
            return ['ssml' => '', 'error' => $error, 'code' => 'BAD_SSML'];
        }
        return ['ssml' => $converted, 'error' => null, 'code' => null];
    }
    $text = $input['text'] ?? '';
    if (!is_string($text)) {
        return ['ssml' => '', 'error' => "Field 'text' must be a string.", 'code' => 'VALIDATION'];
    }
    $text = trim($text);
    if ($text === '') {
        return ['ssml' => '', 'error' => 'Text is empty.', 'code' => 'VALIDATION'];
    }
    $input['voice'] = trim($voice);
    $input['text'] = $text;
    try {
        $ssml = ttsBuildSsml($input);
    } catch (EdgeTtsException $exception) {
        return ['ssml' => '', 'error' => 'Voice is not supported by Edge.', 'code' => 'VALIDATION'];
    }
    return ['ssml' => $ssml, 'error' => null, 'code' => null];
}

function ttsAudioForSsml(string $ssml, ?EdgeTtsClient $client = null): array
{
    // The complete converted SSML includes text, voice, rate, pitch and volume;
    // hashing it therefore gives a deterministic parameter cache key.
    $key = hash('sha256', $ssml . '|' . EdgeTtsClient::OUTPUT_FORMAT);
    $path = ttsCacheDir() . DIRECTORY_SEPARATOR . 'audio-' . $key . '.mp3';
    if (is_file($path) && is_readable($path) && filesize($path) > 0) {
        $cached = file_get_contents($path);
        if ($cached !== false && $cached !== '') {
            return ['body' => $cached, 'cache' => 'HIT'];
        }
    }
    $audio = ($client ?? ttsEdgeClient())->synthesize($ssml);
    if ($audio === '') {
        throw new TtsException(502, 'EMPTY_AUDIO', 'Edge returned empty audio.');
    }
    ttsWriteFileAtomic($path, $audio);
    return ['body' => $audio, 'cache' => 'MISS'];
}

function ttsSendAudio(string $audio, string $cacheStatus, string $filename = 'speech.mp3'): void
{
    header('Content-Type: audio/mpeg');
    header('Content-Length: ' . strlen($audio));
    header('Content-Disposition: inline; filename="' . $filename . '"');
    header('Cache-Control: private, no-store');
    header('X-Content-Type-Options: nosniff');
    header('X-Cache: ' . $cacheStatus);
    echo $audio;
    exit;
}

function ttsEnforceRateLimit(): void
{
    $rpm = ttsEnvInt('TTS_RATE_LIMIT_RPM', 30);
    $directory = ttsCacheDir();
    if (!ttsEnsureDirectory($directory)) {
        // Health reports the configuration problem. Keep synthesis available
        // when a host temporarily makes the cache read-only.
        return;
    }
    $ip = $_SERVER['REMOTE_ADDR'] ?? 'unknown';
    $key = hash('sha256', (string) $ip);
    $lock = @fopen($directory . DIRECTORY_SEPARATOR . 'rate-' . $key . '.lock', 'c');
    if ($lock === false || !flock($lock, LOCK_EX)) {
        if (is_resource($lock)) {
            fclose($lock);
        }
        ttsLog('Cannot acquire rate-limit lock.');
        return;
    }
    $statePath = $directory . DIRECTORY_SEPARATOR . 'rate-' . $key . '.json';
    $now = time();
    $state = ['count' => 0, 'reset' => $now + 60];
    if (is_file($statePath)) {
        $saved = json_decode((string) file_get_contents($statePath), true);
        if (is_array($saved) && isset($saved['reset'], $saved['count']) && (int) $saved['reset'] > $now) {
            $state = ['count' => (int) $saved['count'], 'reset' => (int) $saved['reset']];
        }
    }
    $state['count']++;
    @file_put_contents($statePath, json_encode($state), LOCK_EX);
    $remaining = max(0, $rpm - $state['count']);
    $retryAfter = max(1, $state['reset'] - $now);
    flock($lock, LOCK_UN);
    fclose($lock);
    header('X-RateLimit-Limit: ' . $rpm);
    header('X-RateLimit-Remaining: ' . $remaining);
    if ($state['count'] > $rpm) {
        ttsError(429, 'RATE_LIMITED', 'Rate limit exceeded. Please slow down and retry later.', [
            'Retry-After' => (string) $retryAfter,
            'X-RateLimit-Remaining' => '0',
        ]);
    }
}

function ttsHandleSynthesize(): void
{
    $body = ttsReadJsonBody(ttsEnvInt('TTS_MAX_BODY_BYTES', 262144));
    $format = $body['format'] ?? 'mp3';
    if (!is_string($format) || $format !== 'mp3') {
        ttsError(400, 'VALIDATION', "Field 'format' must be 'mp3'.");
    }
    $text = $body['text'] ?? '';
    $rawSsml = $body['ssml'] ?? '';
    if (!is_string($text) || !is_string($rawSsml)) {
        ttsError(400, 'VALIDATION', "Fields 'text' and 'ssml' must be strings.");
    }
    $maxChars = ttsEnvInt('TTS_MAX_TEXT_CHARS', 5000);
    // When converted SSML is supplied it is the effective payload; do not
    // count an optional, ignored plain-text field twice against the limit.
    $length = ttsTextLength($rawSsml !== '' ? $rawSsml : $text);
    if ($length > $maxChars) {
        ttsError(400, 'TOO_LONG', 'Text exceeds the limit of ' . $maxChars . ' characters. Split it into chunks.');
    }
    $resolved = ttsResolveSsml($body);
    if ($resolved['error'] !== null) {
        ttsError(400, $resolved['code'], $resolved['error']);
    }
    if (strlen($resolved['ssml']) > ttsEnvInt('TTS_MAX_BODY_BYTES', 262144)) {
        ttsError(400, 'TOO_LONG', 'SSML payload is too large.');
    }
    $audio = ttsAudioForSsml($resolved['ssml']);
    ttsSendAudio($audio['body'], $audio['cache']);
}

function ttsHandleBatchExport(): void
{
    $body = ttsReadJsonBody(ttsEnvInt('TTS_MAX_BODY_BYTES', 262144));
    $voice = $body['voice'] ?? null;
    if (!is_string($voice) || trim($voice) === '') {
        ttsError(400, 'VALIDATION', "Field 'voice' is required.");
    }
    $chunks = $body['chunks'] ?? null;
    if (!is_array($chunks)) {
        ttsError(400, 'VALIDATION', "Field 'chunks' must be an array of strings.");
    }
    foreach ($chunks as $chunk) {
        if (!is_string($chunk)) {
            ttsError(400, 'VALIDATION', "Field 'chunks' must be an array of strings.");
        }
    }
    $chunks = array_values(array_filter($chunks, static fn (string $chunk): bool => trim($chunk) !== ''));
    if (count($chunks) === 0 || count($chunks) > 50) {
        ttsError(400, 'VALIDATION', 'Provide 1..50 text chunks.');
    }
    $numberError = ttsValidateNumberFields($body);
    if ($numberError !== null) {
        ttsError(400, 'VALIDATION', $numberError);
    }
    $format = $body['format'] ?? 'mp3';
    if (!is_string($format) || $format !== 'mp3') {
        ttsError(400, 'VALIDATION', "Field 'format' must be 'mp3'.");
    }
    $maxChars = ttsEnvInt('TTS_MAX_TEXT_CHARS', 5000);
    $parts = [];
    foreach ($chunks as $chunk) {
        if ($chunk === '') {
            ttsError(400, 'VALIDATION', 'Chunks must not be empty.');
        }
        if (ttsTextLength($chunk) > $maxChars) {
            ttsError(400, 'TOO_LONG', 'A chunk exceeds ' . $maxChars . ' characters.');
        }
        $isSsml = preg_match('/^(?:<\?xml[\s\S]*?\?>\s*)?<speak[\s>]/i', ltrim($chunk)) === 1;
        if ($isSsml) {
            $request = ['voice' => $voice, 'ssml' => $chunk];
        } else {
            $request = $body;
            unset($request['chunks'], $request['ssml']);
            $request['text'] = $chunk;
            $request['voice'] = $voice;
        }
        $resolved = ttsResolveSsml($request);
        if ($resolved['error'] !== null) {
            ttsError(400, $resolved['code'], $resolved['error']);
        }
        $audio = ttsAudioForSsml($resolved['ssml']);
        $parts[] = $audio['body'];
    }
    ttsSendAudio(implode('', $parts), 'MISS', 'speech-batch.mp3');
}

// Initialize configuration only after all functions have been declared.
$ttsRoot = dirname(__DIR__);

// TTS_NO_RUN lets offline tests include the validation/cache functions without
// starting the HTTP front controller. Normal Apache/PHP requests never define it.
if (!defined('TTS_NO_RUN')) {
try {
    $action = isset($_GET['action']) && is_string($_GET['action']) ? $_GET['action'] : '';
    $method = $_SERVER['REQUEST_METHOD'] ?? 'GET';
    if ($action === '') {
        ttsError(400, 'VALIDATION', "Missing 'action' query parameter.");
    }
    ttsEnforceRateLimit();

    if ($action === 'health') {
        if ($method !== 'GET') {
            ttsError(405, 'METHOD_NOT_ALLOWED', 'Method not allowed.', ['Allow' => 'GET']);
        }
        $client = ttsEdgeClient();
        $cacheWritable = ttsEnsureDirectory(ttsCacheDir());
        $edgeReady = $client->isReady();
        ttsJsonResponse(200, [
            'ok' => $edgeReady && $cacheWritable,
            'service' => 'win98-speech-studio-edge-php',
            'provider' => 'Edge Neural TTS (Free / No Key)',
            'edgeReady' => $edgeReady,
            'cacheWritable' => $cacheWritable,
            'requiresKey' => false,
            'uptimeSec' => (int) round((microtime(true) - ($_SERVER['REQUEST_TIME_FLOAT'] ?? microtime(true)))),
            'time' => gmdate('c'),
        ]);
    }
    if ($action === 'voices') {
        if ($method !== 'GET') {
            ttsError(405, 'METHOD_NOT_ALLOWED', 'Method not allowed.', ['Allow' => 'GET']);
        }
        $result = ttsGetVoices();
        $result['count'] = count($result['voices']);
        ttsJsonResponse(200, $result);
    }
    if ($action === 'synthesize') {
        if ($method !== 'POST') {
            ttsError(405, 'METHOD_NOT_ALLOWED', 'Method not allowed.', ['Allow' => 'POST']);
        }
        ttsHandleSynthesize();
    }
    if ($action === 'batch-export') {
        if ($method !== 'POST') {
            ttsError(405, 'METHOD_NOT_ALLOWED', 'Method not allowed.', ['Allow' => 'POST']);
        }
        ttsHandleBatchExport();
    }
    ttsError(404, 'NOT_FOUND', 'Unknown action.');
} catch (TtsException $exception) {
    ttsLog('Request validation or cache error.');
    ttsError($exception->httpStatus, $exception->errorCode, $exception->getMessage());
} catch (EdgeTtsException $exception) {
    ttsLog('Edge request failed.');
    $status = $exception->httpStatus === 429 ? 429 : ($exception->httpStatus === 400 ? 400 : 502);
    $code = $status === 429 ? 'RATE_LIMITED' : ($status === 400 ? 'VALIDATION' : $exception->errorCode);
    ttsError($status, $code, $exception->getMessage());
} catch (Throwable $exception) {
    ttsLog('Unhandled endpoint error.');
    ttsError(500, 'INTERNAL', 'Internal server error.');
}
}
