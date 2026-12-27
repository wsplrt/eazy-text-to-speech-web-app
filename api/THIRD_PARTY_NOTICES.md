# Third-party notices

The PHP runtime in this release is self-contained. It does not download or
require Composer packages, Node.js, Python, or a vendor directory on the host.

## MsEdgeTTS 2.1.1

- Project: https://github.com/Migushthe2nd/MsEdgeTTS
- Package: https://www.npmjs.com/package/msedge-tts/v/2.1.1
- License: MIT; see `licenses/MIT-msedge-tts.txt`.
- The Sec-MS-GEC v2 CS64/SHA-256 formulation and the Edge WebSocket message
  conventions were adapted from this MIT-licensed implementation. The PHP
  implementation is in `edge-tts.php` and is distributed with this project.

## edge-tts 7.3.1 (protocol reference and known-answer verification)

- Project: https://github.com/rany2/edge-tts
- Package: https://pypi.org/project/edge-tts/7.3.1/
- License: LGPLv3 for most files; see `licenses/LICENSE-edge-tts.txt` for the
  upstream license notice, including its MIT exception for `srt_composer.py`.
- The public Read Aloud protocol and token known-answer vectors were used to
  verify interoperability. The corresponding upstream source is available at
  the project URL above; this release includes its own PHP source and license
  notices.

Microsoft Edge Read Aloud is a third-party browser service. Its endpoint and
protocol are not an official Azure Speech API and may change without notice.
No Microsoft Azure subscription credentials are used or included.
