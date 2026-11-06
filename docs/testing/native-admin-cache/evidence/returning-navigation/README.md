# Returning navigation

The compiled baseline (`1400c97ca`) loses Starred and project-channel rows on a
warm native-wrapper restart while their live sources are held. The final product
source (`765e27c35`) restores the same rows. Both use the same synthetic account,
light theme, viewport, real HTTP fixture and separate primed browser profiles on
Maxis, Chromium 156.0.8078.80. No Playwright routing replaces the engine cache.

The session, channels, both agent lists, people and favourites responses remain
held at capture. Each restart transfers only the 173-byte version pointer and
zero bundle payload. The final checks also open the saved person through the
ordinary authorised DM lookup, retire people metadata after a live refusal and
clear old navigation on account switch while replacement reads remain held.

These are navigation restoration checks, not matched native latency samples or
full message-body restoration. The final desktop/phone rows appear in 892/887 ms
from browser-launch request in these individual controlled samples. Baseline
rows never appear before the responses are released, so no baseline latency is
reported. Physical T30S final measurements and Update/Cancel remain pending.

| Before | After |
| --- | --- |
| Desktop, 1280 × 800: ![Baseline desktop restart](desktop-baseline-held.png) | Desktop, 1280 × 800: ![Restored desktop navigation](desktop-final-held.png) |
| Phone, 390 × 844: ![Baseline phone restart](phone-baseline-held.png) | Phone, 390 × 844: ![Restored phone navigation](phone-final-held.png) |

[Receipt](receipt.json) pins sources and screenshot hashes.
[Raw results](navigation-results.json) retain the held HTTP requests and outcomes.
