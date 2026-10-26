# Agent browser status

The affected journey is Agents → The Sales Guy → Access → Cloud browser, with
the Browser grant enabled. The same repair admits manual use from the person's
own conversation with original selected-team authority. It adds no screen,
layout or wording.

Before is production at `0d58835283eb01b6eb5ee56a7cea87e78a16d0b4` (the same
product tree as merge `fd8d2847f32399817887cca06802b39214116780`). After is
`3e1f304328` in a disposable local installation on Maxis, captured by the
headless `admin/e2e/agent-browser-access/run.mjs` journey after saving the
protected browser grant and reloading. Both use Nebula at 1280 × 900 and
390 × 844. Tenant data, sidebar preferences and platform fonts differ.

The local screenshot proves the real permission control, persisted grant and
rendered empty-browser response. The signed-UOA PostgreSQL/HTTP regression
proves the original-authority path, an existing team browser, selected-team
isolation, copied-authority 503 and revoked-access refusal with no local
membership mirrors. Neither fixture submits a real Browserbase key or opens
a provider session. The manual doorway screenshots below show the unchanged
existing UI: the own conversation's Browser action, then Team. The signed-UOA
HTTP regression covers its original authority, the explicit sharing confirmation,
locked sign-in recording and revoked viewer/control refusal. Canvas regression
coverage retains the freshly admitted actor during input and lease renewal.

| State | Before | After |
| --- | --- | --- |
| Desktop · browser grant on after reload | ![Desktop Before](before/desktop.png) | ![Desktop After](after/desktop.png) |
| Phone · browser grant on after reload | ![Phone Before](before/phone.png) | ![Phone After](after/phone.png) |

Existing manual doorway, desktop and phone:

![Desktop · own conversation → Browser → Team](after/desktop-direct.png)

![Phone · own conversation → Browser → Team](after/phone-direct.png)
