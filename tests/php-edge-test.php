<?php
declare(strict_types=1);

/** Offline PHP 8.4 tests. Run with: php tests/php-edge-test.php */
define('TTS_NO_RUN', true);
require dirname(__DIR__) . '/api/tts.php';

final class FakeEdgeClient extends EdgeTtsClient
{
    public int $synthCalls = 0;
    public int $voiceCalls = 0;
    public bool $fail = false;

    public function synthesize(string $ssml): string
    {
        $this->synthCalls++;
        if ($this->fail) {
            throw new EdgeTtsException(502, 'EDGE_UNAVAILABLE', 'Edge speech service is unavailable. Please try again later.');
        }
        return "\xFF\xFB\x90\x00" . str_repeat("\x00", 32);
    }

    public function listVoices(): array
    {
        $this->voiceCalls++;
        if ($this->fail) {
            throw new EdgeTtsException(502, 'EDGE_UNAVAILABLE', 'Edge voice service is unavailable. Please try again later.');
        }
        return [[
            'ShortName' => 'en-US-AriaNeural',
            'Locale' => 'en-US',
            'Gender' => 'Female',
            'FriendlyName' => 'Aria',
            'Status' => 'GA',
        ]];
    }
}

function check(bool $condition, string $message): void
{
    if (!$condition) {
        throw new RuntimeException($message);
    }
}

function removeTestTree(string $path): void
{
    if (!is_dir($path)) {
        return;
    }
    foreach (scandir($path) ?: [] as $entry) {
        if ($entry === '.' || $entry === '..') {
            continue;
        }
        $child = $path . DIRECTORY_SEPARATOR . $entry;
        is_dir($child) ? removeTestTree($child) : @unlink($child);
    }
    @rmdir($path);
}

$directory = sys_get_temp_dir() . '/win98-edge-php-test-' . bin2hex(random_bytes(6));
check(mkdir($directory, 0775, true), 'Could not create test cache directory.');
putenv('TTS_CACHE_DIR=' . $directory);

try {
    $client = new EdgeTtsClient();
    $vectors = [
        1791888000 => '492D7694A183A45E-56E821F95D4579C5B7C7E33DC7303FF379EC36D510213555BBBB9EB17EF15876',
        1700000000 => '2CD23A2CA0B2595A-F3C846C370E05F9CC83ACC5F995C5F5D87A4D0F14CE8936A0F902E64099E38A2',
        2000000000 => '2D62557F1142BC5D-FD9C30C68FF194A5EE6B45FEFC5E2BA1D1239F88A90569AB55CFFFAA7799F40E',
        0 => '52BC7A17B50DFEC9-28C4394775C8751CD2F6859C030C06DB1489ACAB3B3A7651831FC26895177ED6',
        1 => '52BC7A17B50DFEC9-28C4394775C8751CD2F6859C030C06DB1489ACAB3B3A7651831FC26895177ED6',
        1767225600 => '723A6EBC411B23BB-214991EA6B1E401F3D777A699DDDEE75E29740EA7A5DCD1007366FA1090DD267',
        1767225601 => '723A6EBC411B23BB-214991EA6B1E401F3D777A699DDDEE75E29740EA7A5DCD1007366FA1090DD267',
        1767225602 => '723A6EBC411B23BB-214991EA6B1E401F3D777A699DDDEE75E29740EA7A5DCD1007366FA1090DD267',
        1767225603 => '723A6EBC411B23BB-214991EA6B1E401F3D777A699DDDEE75E29740EA7A5DCD1007366FA1090DD267',
        1767225604 => '723A6EBC411B23BB-214991EA6B1E401F3D777A699DDDEE75E29740EA7A5DCD1007366FA1090DD267',
        1767225605 => '723A6EBC411B23BB-214991EA6B1E401F3D777A699DDDEE75E29740EA7A5DCD1007366FA1090DD267',
    ];
    foreach ($vectors as $timestamp => $expected) {
        check($client->generateSecMsGec($timestamp) === $expected, 'Sec-MS-GEC vector mismatch.');
    }
    check(EdgeTtsClient::normalizeVoiceName('en-US-AriaNeural') === 'Microsoft Server Speech Text to Speech Voice (en-US, AriaNeural)', 'Voice normalization failed.');
    check(EdgeTtsClient::normalizeVoiceName('az-Latn-AZ-AvaNeural') === 'Microsoft Server Speech Text to Speech Voice (az-Latn-AZ, AvaNeural)', 'Script locale voice normalization failed.');
    check(ttsVoiceLocale('Microsoft Server Speech Text to Speech Voice (zh-CN, XiaoxiaoNeural)') === 'zh-CN', 'Long voice locale extraction failed.');

    $plain = ttsBuildSsml(['voice' => 'en-US-AriaNeural', 'text' => '<Hello> & goodbye', 'rate' => 10, 'pitch' => 2, 'volume' => 90]);
    check(str_contains($plain, 'Microsoft Server Speech Text to Speech Voice (en-US, AriaNeural)'), 'Plain SSML voice was not converted.');
    check(str_contains($plain, 'rate="+10%"') && str_contains($plain, 'pitch="+200Hz"') && str_contains($plain, 'volume="-10%"'), 'Plain SSML prosody mismatch.');
    check(str_contains($plain, '&lt;Hello&gt; &amp; goodbye'), 'Plain SSML text was not escaped.');
    check(ttsValidateSsml($plain) === null, 'Generated SSML is invalid.');

    $legacy = '<?xml version="1.0"?><speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis" xmlns:mstts="https://www.w3.org/2001/mstts"><voice name="en-US-AriaNeural"><mstts:express-as style="cheerful" styledegree="2"><prosody rate="0%" pitch="+2st" volume="90">Hello &amp; goodbye</prosody></mstts:express-as></voice></speak>';
    check(ttsValidateSsml($legacy) === null, 'Legacy SSML fixture is invalid.');
    $converted = ttsConvertSsmlForEdge($legacy, 'en-US-AriaNeural');
    check(!str_contains($converted, 'mstts') && !str_contains($converted, 'styledegree') && !str_contains($converted, 'style="'), 'Azure style markup was not removed.');
    check(str_contains($converted, 'rate="+0%"') && str_contains($converted, 'pitch="+200Hz"') && str_contains($converted, 'volume="-10%"'), 'Converted prosody mismatch.');
    check(ttsValidateSsml($converted) === null, 'Converted SSML is invalid.');
    check(ttsResolveSsml(['voice' => 'en-US-AriaNeural', 'text' => ''])['code'] === 'VALIDATION', 'Empty text validation failed.');
    check(ttsResolveSsml(['voice' => 'en-US-AriaNeural', 'ssml' => '<speak>oops'])['code'] === 'BAD_SSML', 'Malformed SSML validation failed.');
    check(ttsLooksLikeSsml('<?xml version="1.0"?><!-- editor --><speak><voice/></speak>'), 'SSML with XML misc was not detected.');
    check(!ttsLooksLikeSsml('Plain text with <speak> later'), 'Plain text was misclassified as SSML.');

    // Read Aloud binary frames start audio at headerLength + 2. Also accept
    // the delimiter representation used by MsEdgeTTS.
    // Leading CRLF is payload too: never strip bytes after the frame header.
    $audioBytes = "\r\n\xFF\xFB\x90\x00test-audio";
    $headers = "X-RequestId:test\r\nContent-Type:audio/mpeg\r\nPath:audio\r\n";
    $append = new ReflectionMethod(EdgeTtsClient::class, 'appendAudioFrame');
    $append->setAccessible(true);
    $lengthFrame = pack('n', strlen($headers)) . $headers . $audioBytes;
    check($append->invoke($client, $lengthFrame, '') === $audioBytes, 'Length-prefixed audio frame mismatch.');
    $delimiterFrame = $headers . $audioBytes;
    check($append->invoke($client, $delimiterFrame, '') === $audioBytes, 'Delimiter audio frame mismatch.');

    $fake = new FakeEdgeClient();
    $first = ttsAudioForSsml($plain, $fake);
    $second = ttsAudioForSsml($plain, $fake);
    check($first['cache'] === 'MISS' && $second['cache'] === 'HIT', 'Audio cache did not transition MISS to HIT.');
    check($fake->synthCalls === 1 && $first['body'] === $second['body'], 'Audio cache called synthesis more than once.');
    $expectedKey = hash('sha256', $plain . '|' . EdgeTtsClient::OUTPUT_FORMAT);
    check(is_file($directory . '/audio-' . $expectedKey . '.mp3'), 'MP3 cache filename is not SHA-256 based.');

    $voiceFake = new FakeEdgeClient();
    $voices = ttsGetVoices($voiceFake);
    check($voices['source'] === 'edge' && $voices['voices'][0]['shortName'] === 'en-US-AriaNeural', 'Edge voices were not normalized.');
    check($voices['voices'][0]['styleList'] === [], 'Unsupported styles leaked into voices.');
    $cachedVoices = ttsGetVoices($voiceFake);
    check($cachedVoices['source'] === 'cache' && $voiceFake->voiceCalls === 1, 'Voice disk cache was not reused.');
    $cacheData = json_decode((string) file_get_contents($directory . '/voices.json'), true);
    $cacheData['timestamp'] = time() - 100000;
    file_put_contents($directory . '/voices.json', json_encode($cacheData));
    $voiceFake->fail = true;
    $stale = ttsGetVoices($voiceFake);
    check($stale['source'] === 'STALE', 'Expired voice cache did not use STALE fallback.');
    unlink($directory . '/voices.json');
    $fallback = ttsGetVoices($voiceFake);
    check($fallback['source'] === 'fallback' && count($fallback['voices']) >= 12, 'Offline voice fallback failed.');

    echo "PHP Edge tests: OK\n";
} finally {
    removeTestTree($directory);
}
