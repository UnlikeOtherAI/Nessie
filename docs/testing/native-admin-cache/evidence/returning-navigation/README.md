# Returning navigation

The compiled baseline (`1400c97ca`) loses Starred and project-channel rows on a
warm native-wrapper restart while their live sources are held. The final product
source (`d6e877b2d`) restores the same rows. Both use the same synthetic account,
light theme, viewport, real HTTP fixture and separate primed browser profiles on
Maxis, Chromium 156.0.8078.80. No Playwright routing replaces the engine cache.

The session, channels, both agent lists, people and favourites responses remain
held at capture. Each restart transfers only the 173-byte version pointer and
zero bundle payload. The final checks also open the saved person through the
ordinary authorised DM lookup, retire people metadata after a live refusal and
clear old navigation on account switch while replacement reads remain held.

These are navigation restoration checks, not matched native latency samples or
full message-body restoration. The raw results include individual browser-launch observations; they are not a
latency distribution. Baseline rows never appear before the responses are
released, so no fixture baseline latency is reported. The subsequent
[physical T30S receipt](../android-final-verification.json) records Update/Cancel,
offline returning navigation and five matched final device/method samples.
It also retains the earlier final batch and the live-production timing limits.

| Before | After |
| --- | --- |
| Desktop, 1280 × 800: ![Baseline desktop restart](desktop-baseline-held.png) | Desktop, 1280 × 800: ![Restored desktop navigation](desktop-final-held.png) |
| Phone, 390 × 844: ![Baseline phone restart](phone-baseline-held.png) | Phone, 390 × 844: ![Restored phone navigation](phone-final-held.png) |

[Receipt](receipt.json) pins sources and screenshot hashes.
[Raw results](navigation-results.json) retain the held HTTP requests and outcomes.

Request receipts are cloned at `capturedAt`; later release/account changes must
not alter their held status. The focused gate passes 136 unit tests and eight
local UI tests. Agent-scope regressions cover both response orders, empty lists,
transient failures and a later failed refresh followed by real disk restoration.
