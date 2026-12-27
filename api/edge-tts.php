<?php
declare(strict_types=1);

/**
 * Small, dependency-free Microsoft Edge Read Aloud client.
 *
 * The token and wire protocol are based on the public edge-tts/MsEdgeTTS
 * implementations. See THIRD_PARTY_NOTICES.md. No Azure credentials, Composer
 * packages, Node.js, or PHP sockets extension are required.
 */

final class EdgeTtsException extends RuntimeException
{
    public int $httpStatus;
    public string $errorCode;
    public ?string $serverDate;

    public function __construct(int $httpStatus, string $errorCode, string $message, ?string $serverDate = null)
    {
        parent::__construct($message);
        $this->httpStatus = $httpStatus;
        $this->errorCode = $errorCode;
        $this->serverDate = $serverDate;
    }
}

class EdgeTtsClient
{
    public const TRUSTED_CLIENT_TOKEN = '6A5AA1D4EAFF4E9FB37E23D68491D6F4';
    public const OUTPUT_FORMAT = 'audio-24khz-48kbitrate-mono-mp3';
    public const HOST = 'speech.platform.bing.com';
    public const VOICE_PATH = '/consumer/speech/synthesize/readaloud/voices/list';
    public const SOCKET_PATH = '/consumer/speech/synthesize/readaloud/edge/v1';
    public const SEC_MS_GEC_VERSION = '2-143.0.3650.75';
    public const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0';
    public const ORIGIN = 'chrome-extension://jdiccldimpdaibmpdkjnbmckianbfold';
    private const MAX_AUDIO_BYTES = 67108864; // 64 MiB; also bounds hostile frames.
    private const MAX_MESSAGE_BYTES = 1048576;

    private int $clockOffset = 0;
    private int $connectTimeout;
    private int $receiveTimeout;

    public function __construct(int $connectTimeout = 15, int $receiveTimeout = 60)
    {
        $this->connectTimeout = max(1, $connectTimeout);
        $this->receiveTimeout = max(1, $receiveTimeout);
    }

    public function isReady(): bool
    {
        return function_exists('stream_socket_client')
            && function_exists('random_bytes')
            && extension_loaded('openssl')
            && (function_exists('curl_init') || function_exists('file_get_contents'));
    }

    /** Generate the current Sec-MS-GEC v2 value, optionally for a test timestamp. */
    public function generateSecMsGec(int|float|null $unixTimestamp = null): string
    {
        $timestamp = $unixTimestamp === null ? (float) (time() + $this->clockOffset) : (float) $unixTimestamp;
        // Windows FILETIME ticks, rounded down to the five-minute window used by
        // Edge. The integer path avoids locale-dependent float formatting.
        $ticks = (int) floor($timestamp) + 11644473600;
        $ticks -= $ticks % 300;
        $windowsTicks = $ticks * 10000000;
        return self::hashSecMsGecV2($windowsTicks . self::TRUSTED_CLIENT_TOKEN);
    }

    /**
     * Sec-MS-GEC v2 = CS64(message) + "-" + SHA256(message), where message is
     * Edge's copyright line followed by the Windows ticks and public client token.
     * This is the compact MsEdgeTTS 2.1.1 formulation, verified against edge-tts
     * 7.3.1 known-answer vectors.
     */
    public static function hashSecMsGecV2(string $ticksAndToken): string
    {
        $message = 'Copyright (C) Microsoft Corporation. All rights reserved.' . $ticksAndToken;
        $digest = hash('sha256', $message, true);
        $checksum = self::cs64($message, $digest);
        return strtoupper(bin2hex($checksum)) . '-' . strtoupper(bin2hex($digest));
    }

    /** Return the voice catalog in the same camelCase shape as the frontend. */
    public function listVoices(): array
    {
        for ($attempt = 0; $attempt < 2; $attempt++) {
            $result = $this->httpGet($this->voicesUrl());
            $date = self::headerValue($result['headers'], 'Date');
            if ($result['status'] === 403 && $attempt === 0 && $date !== null) {
                $serverTime = strtotime($date);
                if ($serverTime !== false) {
                    $this->clockOffset = $serverTime - time();
                    continue;
                }
            }
            if ($result['status'] === 429) {
                throw new EdgeTtsException(429, 'RATE_LIMITED', 'Edge is rate limiting requests. Please try again later.');
            }
            if ($result['status'] < 200 || $result['status'] >= 300) {
                throw new EdgeTtsException(502, 'EDGE_UNAVAILABLE', 'Edge voice service is unavailable. Please try again later.');
            }
            try {
                $data = json_decode($result['body'], true, 512, JSON_THROW_ON_ERROR);
            } catch (JsonException $exception) {
                throw new EdgeTtsException(502, 'INVALID_RESPONSE', 'Edge returned an invalid voice list.');
            }
            if (!is_array($data)) {
                throw new EdgeTtsException(502, 'INVALID_RESPONSE', 'Edge returned an invalid voice list.');
            }
            return $data;
        }
        throw new EdgeTtsException(502, 'EDGE_UNAVAILABLE', 'Edge voice service is unavailable. Please try again later.');
    }

    /** Synthesize one SSML document and return a complete MP3 byte string. */
    public function synthesize(string $ssml): string
    {
        $socket = $this->connectWebSocket();
        try {
            $this->writeFrame($socket, $this->speechConfigMessage(), 1);
            $requestId = bin2hex(random_bytes(16));
            $message = 'X-RequestId:' . $requestId . "\r\n"
                . "Content-Type:application/ssml+xml\r\n"
                . 'X-Timestamp:' . $this->timestamp() . "Z\r\n"
                . "Path:ssml\r\n\r\n" . $ssml;
            $this->writeFrame($socket, $message, 1);

            $audio = '';
            $ended = false;
            while (!$ended) {
                [$opcode, $payload] = $this->readMessage($socket);
                if ($opcode === 2) {
                    $audio = $this->appendAudioFrame($payload, $audio);
                    continue;
                }
                $path = self::messagePath($payload);
                if ($path === 'turn.end') {
                    $ended = true;
                }
            }
            if ($audio === '') {
                throw new EdgeTtsException(502, 'EMPTY_AUDIO', 'Edge returned no audio. Try another voice or text.');
            }
            return $audio;
        } catch (EdgeTtsException $exception) {
            throw $exception;
        } catch (Throwable $exception) {
            throw new EdgeTtsException(502, 'EDGE_UNAVAILABLE', 'Edge speech connection failed. Please try again later.');
        } finally {
            // A close frame is polite, but the socket must close even if the
            // server has already disappeared or the synthesis failed.
            try {
                $this->writeFrame($socket, '', 8);
            } catch (Throwable $ignored) {
                // ignored
            }
            @fclose($socket);
        }
    }

    /** Convert a short Edge voice name to the form used by Read Aloud SSML. */
    public static function normalizeVoiceName(string $voice): string
    {
        $voice = trim($voice);
        if (preg_match('/^Microsoft Server Speech Text to Speech Voice \(.+,.+\)$/', $voice) === 1) {
            return $voice;
        }
        if (preg_match('/^([a-z]{2,}(?:-[A-Z][a-z]{3})?)-([A-Z]{2,})-(.+Neural)$/', $voice, $matches) !== 1) {
            throw new EdgeTtsException(400, 'VALIDATION', 'Voice is not a supported Edge neural voice.');
        }
        $language = $matches[1];
        $region = $matches[2];
        $name = $matches[3];
        $separator = strpos($name, '-');
        if ($separator !== false) {
            $region .= '-' . substr($name, 0, $separator);
            $name = substr($name, $separator + 1);
        }
        return 'Microsoft Server Speech Text to Speech Voice (' . $language . '-' . $region . ', ' . $name . ')';
    }

    private function voicesUrl(): string
    {
        return 'https://' . self::HOST . self::VOICE_PATH
            . '?trustedclienttoken=' . self::TRUSTED_CLIENT_TOKEN
            . '&Sec-MS-GEC=' . rawurlencode($this->generateSecMsGec())
            . '&Sec-MS-GEC-Version=' . rawurlencode(self::SEC_MS_GEC_VERSION);
    }

    private function timestamp(): string
    {
        return gmdate('D M d Y H:i:s', time() + $this->clockOffset)
            . ' GMT+0000 (Coordinated Universal Time)';
    }

    private function httpGet(string $url): array
    {
        $headers = [
            'Accept' => 'application/json',
            'User-Agent' => self::USER_AGENT,
            'Accept-Language' => 'en-US,en;q=0.9',
            'Cookie' => 'muid=' . strtoupper(bin2hex(random_bytes(16))) . ';',
        ];
        $lines = [];
        foreach ($headers as $name => $value) {
            $lines[] = $name . ': ' . $value;
        }

        if (function_exists('curl_init')) {
            $responseHeaders = [];
            $handle = curl_init($url);
            if ($handle === false) {
                throw new EdgeTtsException(502, 'EDGE_UNAVAILABLE', 'Edge network client is unavailable.');
            }
            curl_setopt_array($handle, [
                CURLOPT_RETURNTRANSFER => true,
                CURLOPT_HTTPHEADER => $lines,
                CURLOPT_CONNECTTIMEOUT => $this->connectTimeout,
                CURLOPT_TIMEOUT => $this->receiveTimeout,
                CURLOPT_FOLLOWLOCATION => false,
                CURLOPT_SSL_VERIFYPEER => true,
                CURLOPT_SSL_VERIFYHOST => 2,
                CURLOPT_HEADERFUNCTION => static function ($handle, string $line) use (&$responseHeaders): int {
                    $responseHeaders[] = rtrim($line, "\r\n");
                    return strlen($line);
                },
            ]);
            $body = curl_exec($handle);
            if ($body === false) {
                curl_close($handle);
                throw new EdgeTtsException(502, 'EDGE_UNAVAILABLE', 'Edge network request failed. Please try again later.');
            }
            $status = (int) curl_getinfo($handle, CURLINFO_RESPONSE_CODE);
            curl_close($handle);
            return ['status' => $status, 'body' => (string) $body, 'headers' => $responseHeaders];
        }

        $context = stream_context_create([
            'http' => [
                'method' => 'GET',
                'header' => implode("\r\n", $lines),
                'timeout' => $this->receiveTimeout,
                'ignore_errors' => true,
            ],
            'ssl' => [
                'verify_peer' => true,
                'verify_peer_name' => true,
                'peer_name' => self::HOST,
            ],
        ]);
        $body = @file_get_contents($url, false, $context);
        $responseHeaders = $http_response_header ?? [];
        if ($body === false) {
            throw new EdgeTtsException(502, 'EDGE_UNAVAILABLE', 'Edge network request failed. Please try again later.');
        }
        $status = 0;
        foreach ($responseHeaders as $line) {
            if (preg_match('~^HTTP/\S+\s+([0-9]+)~', $line, $matches) === 1) {
                $status = (int) $matches[1];
            }
        }
        return ['status' => $status, 'body' => (string) $body, 'headers' => $responseHeaders];
    }

    /** @return resource */
    private function connectWebSocket()
    {
        for ($attempt = 0; $attempt < 2; $attempt++) {
            try {
                return $this->openWebSocket();
            } catch (EdgeTtsException $exception) {
                if ($exception->httpStatus === 403 && $attempt === 0 && $exception->serverDate !== null) {
                    $serverTime = strtotime($exception->serverDate);
                    if ($serverTime !== false) {
                        $this->clockOffset = $serverTime - time();
                        continue;
                    }
                }
                if ($exception->httpStatus === 429) {
                    throw new EdgeTtsException(429, 'RATE_LIMITED', 'Edge is rate limiting requests. Please try again later.');
                }
                throw new EdgeTtsException(502, 'EDGE_UNAVAILABLE', 'Edge speech service is unavailable. Please try again later.');
            } catch (Throwable $exception) {
                throw new EdgeTtsException(502, 'EDGE_UNAVAILABLE', 'Edge speech connection failed. Please try again later.');
            }
        }
        throw new EdgeTtsException(502, 'EDGE_UNAVAILABLE', 'Edge speech service is unavailable. Please try again later.');
    }

    /** @return resource */
    private function openWebSocket()
    {
        if (!function_exists('stream_socket_client')) {
            throw new EdgeTtsException(502, 'EDGE_UNAVAILABLE', 'PHP socket support is required for Edge synthesis.');
        }
        $connectionId = bin2hex(random_bytes(16));
        $query = 'TrustedClientToken=' . self::TRUSTED_CLIENT_TOKEN
            . '&ConnectionId=' . $connectionId
            . '&Sec-MS-GEC=' . rawurlencode($this->generateSecMsGec())
            . '&Sec-MS-GEC-Version=' . rawurlencode(self::SEC_MS_GEC_VERSION);
        $path = self::SOCKET_PATH . '?' . $query;
        $key = base64_encode(random_bytes(16));
        $request = 'GET ' . $path . " HTTP/1.1\r\n"
            . 'Host: ' . self::HOST . "\r\n"
            . "Upgrade: websocket\r\n"
            . "Connection: Upgrade\r\n"
            . 'Sec-WebSocket-Key: ' . $key . "\r\n"
            . "Sec-WebSocket-Version: 13\r\n"
            . 'User-Agent: ' . self::USER_AGENT . "\r\n"
            . "Pragma: no-cache\r\n"
            . "Cache-Control: no-cache\r\n"
            . 'Origin: ' . self::ORIGIN . "\r\n"
            . 'Cookie: muid=' . strtoupper(bin2hex(random_bytes(16))) . ";\r\n"
            . "Accept-Language: en-US,en;q=0.9\r\n\r\n";

        $context = stream_context_create([
            'ssl' => [
                'verify_peer' => true,
                'verify_peer_name' => true,
                'peer_name' => self::HOST,
                'SNI_enabled' => true,
            ],
        ]);
        $socket = @stream_socket_client(
            'tls://' . self::HOST . ':443',
            $errorNumber,
            $errorString,
            $this->connectTimeout,
            STREAM_CLIENT_CONNECT,
            $context
        );
        if ($socket === false) {
            throw new EdgeTtsException(502, 'EDGE_UNAVAILABLE', 'Edge socket connection failed.');
        }
        stream_set_timeout($socket, $this->connectTimeout);
        try {
            $this->writeAll($socket, $request);
            $status = 0;
            $responseHeaders = [];
            $headerBytes = 0;
            while (($line = fgets($socket, 8192)) !== false) {
                $headerBytes += strlen($line);
                if ($headerBytes > 65536) {
                    throw new EdgeTtsException(502, 'EDGE_UNAVAILABLE', 'Edge returned invalid handshake headers.');
                }
                $line = rtrim($line, "\r\n");
                if ($line === '') {
                    break;
                }
                if ($status === 0 && preg_match('~^HTTP/\S+\s+([0-9]+)~', $line, $matches) === 1) {
                    $status = (int) $matches[1];
                }
                $responseHeaders[] = $line;
            }
            $date = self::headerValue($responseHeaders, 'Date');
            if ($status !== 101) {
                throw new EdgeTtsException($status === 429 ? 429 : ($status === 403 ? 403 : 502), $status === 429 ? 'RATE_LIMITED' : 'EDGE_UNAVAILABLE', 'Edge rejected the WebSocket handshake.', $date);
            }
            $accept = self::headerValue($responseHeaders, 'Sec-WebSocket-Accept');
            $expected = base64_encode(sha1($key . '258EAFA5-E914-47DA-95CA-C5AB0DC85B11', true));
            if ($accept === null || !hash_equals($expected, $accept)) {
                throw new EdgeTtsException(502, 'EDGE_UNAVAILABLE', 'Edge returned an invalid WebSocket handshake.');
            }
            stream_set_timeout($socket, $this->receiveTimeout);
            return $socket;
        } catch (Throwable $exception) {
            @fclose($socket);
            if ($exception instanceof EdgeTtsException) {
                throw $exception;
            }
            throw new EdgeTtsException(502, 'EDGE_UNAVAILABLE', 'Edge WebSocket handshake failed.');
        }
    }

    private function speechConfigMessage(): string
    {
        $config = [
            'context' => [
                'synthesis' => [
                    'audio' => [
                        'metadataoptions' => [
                            'sentenceBoundaryEnabled' => 'false',
                            'wordBoundaryEnabled' => 'false',
                        ],
                        'outputFormat' => self::OUTPUT_FORMAT,
                    ],
                ],
            ],
        ];
        $json = json_encode($config, JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR);
        return "X-Timestamp:" . $this->timestamp() . "\r\n"
            . "Content-Type:application/json; charset=utf-8\r\n"
            . "Path:speech.config\r\n\r\n" . $json . "\r\n";
    }

    /** @param resource $socket */
    private function writeFrame($socket, string $payload, int $opcode): void
    {
        $length = strlen($payload);
        $header = chr(0x80 | ($opcode & 0x0f));
        if ($length < 126) {
            $header .= chr(0x80 | $length);
        } elseif ($length <= 65535) {
            $header .= chr(0x80 | 126) . pack('n', $length);
        } else {
            $header .= chr(0x80 | 127) . pack('N2', 0, $length);
        }
        $mask = random_bytes(4);
        $masked = '';
        for ($index = 0; $index < $length; $index++) {
            $masked .= $payload[$index] ^ $mask[$index % 4];
        }
        $this->writeAll($socket, $header . $mask . $masked);
    }

    /** @param resource $socket */
    private function writeAll($socket, string $data): void
    {
        $length = strlen($data);
        $offset = 0;
        while ($offset < $length) {
            $written = @fwrite($socket, substr($data, $offset));
            if ($written === false || $written === 0) {
                throw new EdgeTtsException(502, 'EDGE_UNAVAILABLE', 'Edge socket write failed.');
            }
            $offset += $written;
        }
    }

    /** @param resource $socket */
    private function readExact($socket, int $length): string
    {
        $data = '';
        while (strlen($data) < $length) {
            $chunk = @fread($socket, $length - strlen($data));
            if ($chunk === false || $chunk === '') {
                $metadata = stream_get_meta_data($socket);
                if (!empty($metadata['timed_out'])) {
                    throw new EdgeTtsException(502, 'EDGE_TIMEOUT', 'Edge synthesis timed out. Please try again later.');
                }
                throw new EdgeTtsException(502, 'EDGE_UNAVAILABLE', 'Edge closed the speech connection.');
            }
            $data .= $chunk;
        }
        return $data;
    }

    /** @param resource $socket @return array{0:bool,1:int,2:string} */
    private function readFrame($socket): array
    {
        $first = $this->readExact($socket, 2);
        $byte1 = ord($first[0]);
        $byte2 = ord($first[1]);
        if (($byte1 & 0x70) !== 0) {
            throw new EdgeTtsException(502, 'INVALID_RESPONSE', 'Edge sent an unsupported WebSocket frame.');
        }
        $fin = ($byte1 & 0x80) !== 0;
        $opcode = $byte1 & 0x0f;
        $masked = ($byte2 & 0x80) !== 0;
        $length = $byte2 & 0x7f;
        if ($length === 126) {
            $length = (int) unpack('nlength', $this->readExact($socket, 2))['length'];
        } elseif ($length === 127) {
            $parts = unpack('Nhigh/Nlow', $this->readExact($socket, 8));
            if ($parts['high'] !== 0) {
                throw new EdgeTtsException(502, 'INVALID_RESPONSE', 'Edge sent an oversized WebSocket frame.');
            }
            $length = (int) $parts['low'];
        }
        if ($length > self::MAX_MESSAGE_BYTES && $opcode !== 2 && $opcode !== 0) {
            throw new EdgeTtsException(502, 'INVALID_RESPONSE', 'Edge sent an oversized WebSocket message.');
        }
        if ($length > self::MAX_AUDIO_BYTES) {
            throw new EdgeTtsException(502, 'INVALID_RESPONSE', 'Edge sent an oversized audio frame.');
        }
        if (($opcode >= 8) && (!$fin || $length > 125)) {
            throw new EdgeTtsException(502, 'INVALID_RESPONSE', 'Edge sent an invalid control frame.');
        }
        $mask = $masked ? $this->readExact($socket, 4) : '';
        $payload = $length > 0 ? $this->readExact($socket, $length) : '';
        if ($masked) {
            for ($index = 0; $index < $length; $index++) {
                $payload[$index] = $payload[$index] ^ $mask[$index % 4];
            }
        }
        return [$fin, $opcode, $payload];
    }

    /** @param resource $socket @return array{0:int,1:string} */
    private function readMessage($socket): array
    {
        $messageOpcode = null;
        $buffer = '';
        while (true) {
            [$fin, $opcode, $payload] = $this->readFrame($socket);
            if ($opcode === 8) {
                throw new EdgeTtsException(502, 'EDGE_UNAVAILABLE', 'Edge closed the speech connection before audio was complete.');
            }
            if ($opcode === 9) {
                $this->writeFrame($socket, $payload, 10);
                continue;
            }
            if ($opcode === 10) {
                continue;
            }
            if ($opcode === 0) {
                if ($messageOpcode === null) {
                    throw new EdgeTtsException(502, 'INVALID_RESPONSE', 'Edge sent an unexpected continuation frame.');
                }
                $buffer .= $payload;
                if (strlen($buffer) > self::MAX_AUDIO_BYTES) {
                    throw new EdgeTtsException(502, 'INVALID_RESPONSE', 'Edge sent too much audio.');
                }
                if ($fin) {
                    return [$messageOpcode, $buffer];
                }
                continue;
            }
            if ($opcode !== 1 && $opcode !== 2) {
                throw new EdgeTtsException(502, 'INVALID_RESPONSE', 'Edge sent an unknown WebSocket opcode.');
            }
            if ($messageOpcode !== null) {
                throw new EdgeTtsException(502, 'INVALID_RESPONSE', 'Edge sent interleaved data messages.');
            }
            $messageOpcode = $opcode;
            $buffer = $payload;
            if ($fin) {
                return [$messageOpcode, $buffer];
            }
        }
    }

    private function appendAudioFrame(string $frame, string $audio): string
    {
        if (strlen($frame) < 2) {
            throw new EdgeTtsException(502, 'INVALID_RESPONSE', 'Edge sent a malformed audio frame.');
        }
        $headerLength = (int) unpack('nlength', substr($frame, 0, 2))['length'];
        $header = '';
        $payload = '';
        if ($headerLength <= strlen($frame) - 2) {
            $header = substr($frame, 2, $headerLength);
            $payload = substr($frame, 2 + $headerLength);
        }
        $path = self::messagePath($header);
        if ($path !== 'audio') {
            // MsEdgeTTS frames use a Path:audio delimiter directly. Accept that
            // representation too, while keeping the length-prefixed parser above.
            $marker = strpos($frame, "Path:audio\r\n");
            if ($marker !== false) {
                $markerLength = strlen("Path:audio\r\n");
                $header = substr($frame, 0, $marker + $markerLength);
                $payload = substr($frame, $marker + $markerLength);
                $path = 'audio';
            }
        }
        if ($path !== 'audio' || $payload === '') {
            return $audio;
        }
        $contentType = self::headerValue(explode("\r\n", $header), 'Content-Type');
        if ($contentType === null) {
            if ($payload !== '') {
                throw new EdgeTtsException(502, 'INVALID_RESPONSE', 'Edge returned audio without a content type.');
            }
        } elseif (strcasecmp($contentType, 'audio/mpeg') !== 0) {
            throw new EdgeTtsException(502, 'INVALID_RESPONSE', 'Edge returned an unsupported audio format.');
        }
        if (strlen($audio) + strlen($payload) > self::MAX_AUDIO_BYTES) {
            throw new EdgeTtsException(502, 'INVALID_RESPONSE', 'Edge returned too much audio.');
        }
        return $audio . $payload;
    }

    private static function messagePath(string $message): ?string
    {
        if (preg_match('/(?:^|\r\n)Path:\s*([^\r\n]+)/i', $message, $matches) === 1) {
            return strtolower(trim($matches[1]));
        }
        return null;
    }

    private static function headerValue(array $headers, string $name): ?string
    {
        foreach ($headers as $line) {
            if (!is_string($line)) {
                continue;
            }
            $parts = explode(':', $line, 2);
            if (count($parts) === 2 && strcasecmp(trim($parts[0]), $name) === 0) {
                return trim($parts[1]);
            }
        }
        return null;
    }

    private static function u32(int $value): int
    {
        return $value & 0xffffffff;
    }

    private static function signed32(int $value): int
    {
        $value = self::u32($value);
        return $value >= 0x80000000 ? $value - 0x100000000 : $value;
    }

    /** 32-bit multiplication without overflowing PHP's signed 64-bit integer. */
    private static function mul32(int $left, int $right): int
    {
        $left = self::u32($left);
        $right = self::u32($right);
        $leftLow = $left & 0xffff;
        $leftHigh = ($left >> 16) & 0xffff;
        $rightLow = $right & 0xffff;
        $rightHigh = ($right >> 16) & 0xffff;
        $low = $leftLow * $rightLow;
        $cross = (($leftLow * $rightHigh) + ($leftHigh * $rightLow)) & 0xffff;
        return self::u32($low + ($cross << 16));
    }

    private static function rot16(int $value): int
    {
        $value = self::u32($value);
        return self::u32(($value << 16) | ($value >> 16));
    }

    private static function swapTerm(int $word, int $key, array $multipliers): int
    {
        $sum = self::signed32(self::mul32($word, $key))
            + self::signed32(self::mul32(self::rot16($word), $multipliers[0]));
        $product = self::mul32(self::rot16(self::u32($sum)), $multipliers[1]);
        return self::u32(self::mul32(self::rot16($product), $multipliers[2]) + $product);
    }

    private static function swapAndMultiply(int $value, array $multipliers): int
    {
        foreach ($multipliers as $multiplier) {
            $value = self::mul32(self::rot16($value), $multiplier);
        }
        return $value;
    }

    private static function cs64(string $message, string $digest): string
    {
        $first = unpack('Vvalue', substr($digest, 0, 4));
        $second = unpack('Vvalue', substr($digest, 4, 4));
        $firstKey = self::u32($first['value'] | 1);
        $secondKey = self::u32($second['value'] | 1);
        $swapFirst = [0xef0569fb, 0x76f50f34, 0xc3efea97];
        $swapSecond = [0xc31713db, 0x1881ce3c, 0x35bd1ec9];
        $mixFirst = [0xcf98b111, 0x87085b9f, 0x12ceb96d, 0x257e1d83];
        $mixSecond = [0xa27416f5, 0xd38396ff, 0x7c932b89, 0xbfa49f69];
        $padding = (8 - (strlen($message) % 8)) % 8;
        $padded = $message . str_repeat("\0", $padding);
        $swapSum = 0;
        $lastSwap = 0;
        $mix = 0;
        $mixSum = 0;
        for ($offset = 0, $length = strlen($padded); $offset < $length; $offset += 8) {
            $firstWord = (int) unpack('Vvalue', substr($padded, $offset, 4))['value'];
            $secondWord = (int) unpack('Vvalue', substr($padded, $offset + 4, 4))['value'];
            $firstSwap = self::swapTerm($firstWord, $firstKey, $swapFirst);
            $lastSwap = self::swapTerm($secondWord, $secondKey, $swapSecond);
            $swapSum = self::u32($swapSum + $firstSwap + $lastSwap);
            $mix = self::swapAndMultiply(self::mul32(self::u32($mix + $firstWord), $firstKey), $mixFirst);
            $mixSum = self::u32($mixSum + $mix);
            $mix = self::swapAndMultiply(self::mul32(self::u32($mix + $secondWord), $secondKey), $mixSecond);
            $mixSum = self::u32($mixSum + $mix);
        }
        return pack('V2', self::u32($lastSwap ^ $mix), self::u32($swapSum ^ $mixSum));
    }
}
