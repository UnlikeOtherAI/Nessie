# Tenant sign-in reauthorization

Actual admin source, headless Chromium on Maxis, matching 1280 × 900 and
390 × 844 viewports. Before: `60cddaee869a6cc4d27f46034d5c32a746eccd0c`.
After: `1bf0bdf7a7`. The browser suite proxies synthetic HTTPS origins to this
revision's Vite server and supplies API fixtures.

## Journey

- Before: signed-out tenant entry → Sign in → existing canonical session →
  tenant refusal because UOA requires renewed team authorization.
- After: same entry → canonical authorization → provider fixture → callback
  completion → target Channels. No handoff is minted before target authorization.
- Before: a stale tenant session reaches the same refusal.
- After: a stale tenant session starts the same canonical recovery automatically.
- Cancelling authorization returns to source Channels with the existing notice
  and removes the pending tenant return, so sign-in does not restart.

The provider image is explicitly a synthetic identity-provider fixture. It
proves the doorway, callback and cancellation contract; it is not a screenshot
of UOA's own form. The base revision never reaches that doorway, callback or
cancellation state. No emails or code-entry screens are changed. Desktop and
phone scenarios use same-browser full-page OAuth redirects; cross-device and
native authentication are outside this change.

Live production verification separately confirmed KiloMayo Channels on its
tenant address after the user completed UOA sign-in and the server cooldown
expired. That verification exercised the previously deployed cooldown and
handoff fix; the new automatic reauthorization is covered by these fixtures.
