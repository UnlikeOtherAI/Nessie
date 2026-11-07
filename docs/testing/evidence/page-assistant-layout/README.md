# Page assistant layout evidence

Captured on Windows 11 Maxis with headless Chrome at 1280 × 900 and 390 × 900.
Before uses production components from `56e48b2be8cc520b91bebb2fa3948aff9db75d83`;
After uses the implementation in this commit. Both use the same source fixture,
locale, theme and viewports. Chat, teaching and connecting are the visibly changed
states. The synthetic surrounding page is only a host for the actual shared rail.

The layout journey opens the assistant through its button, verifies mouse drag,
keyboard bounds and stepping, touch pill reveal, full-width composer/teaching
rules, centred loading and ordinary send/reply at both sizes. Admission and chat
responses are controlled; no live authentication, provider or database is claimed.

The separate protected-frame recovery journey reached connected chat, sending and
the reply on the changed revision. Its subsequent preceding-reply assertion fails
on both this revision and the base. The full frame journey also stops in its
admission fixture with `Route is already handled`; it is not claimed as passing.
The broad UI gate fails unrelated login-copy and BoardCreateDialog expectations.
The focused chat/Markdown UI gate and all 96 site-agent unit checks pass.

Visual review confirmed the requested changes. Captures now use one saved desktop
width and show the hover pill in the loading state too. The shared speaker-label
inset remains consistent with ordinary chat bubbles.
