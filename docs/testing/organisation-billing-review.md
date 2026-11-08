# Organisation billing review findings

Independent Astra and Opus source reviews and an Opus first-time-user screenshot
review identified the following work. A source review or synthetic browser flow
does not prove a provider payment or production behaviour.

## Consumer changes

- Bind add-on reads to the displayed organisation, mode, epoch and revision;
  refuse mismatches before displaying controls.
- Refresh successful capability decisions so promotion and demotion take effect
  without navigation or window focus changes.
- Remove the unused team credits and statement GET routes.
- Gate recurring add-on mutations with the same billing admission as their read.
- Respect automatic top-up management capability and use its update action for
  an existing arrangement. Preserve original displayed contexts in open dialogs.
- Explain reconciliation holds without a Retry that suggests they can clear
  immediately. Retry remains available for unavailable sections.
- Keep exact purchase confirmation when a partial overview cannot refresh the
  credit balance, and explain that refresh failure separately.
- Offer the nonfinancial Ask control on member deep-link refusal and support
  contact in App Store shortage recovery.
- Use organisation wording for attention and SMS credit shortages, show the selected region/currency,
  distinguish the history heading, and label retained team cycles by provenance.
- Format signed decimal credit counts without rounding or losing precision,
  including six fractional places and integers beyond JavaScript float precision.
  Money displays remain
  UOA-authored; Nessie does not recalculate amounts.
- Reserve notification ordering state only after a fresh UOA manager verdict.
- Keep billing refusals bounded even when their response body is unreadable or
  has already been cancelled by the transport.

The screenshot fixture incorrectly enabled Subscribe and Cancel simultaneously
for an existing add-on. The revised journey starts unsubscribed, follows a
synthetic Checkout, and then exposes the subscribed state and cancellation.
Disabled Subscribe is omitted when UOA supplies an existing subscription.
Nessie does not derive subscription authority from an active entitlement:
entitlement and payer subscription are different facts.

## Findings requiring upstream proof or continued work

Existing positive team funds are a release continuity blocker until their
exposure and a reviewed continuity plan are established. No automatic pooling,
transfer, adoption or promised migration date follows from this UI change.
Legacy team consent scheduling must refuse new charges after the organisation
epoch while recovering already captured attempts on their original account.

UOA is completing accrued add-on and adjustment source proofs, independent
funding/subscription account-tuple proofs, disable controls when offers or FX
are unavailable, and canonical customer copy. A pending bill must remain held
until its source coverage is proven. Empty-team creation, organisation admin
team access and signed browser integration also require direct flow evidence.

Two audit inferences were narrower than reported: the current UOA wallet
projection retains numeric confirmed organisation balances alongside a pending
settlement status, and its legacy-named team-mode resolver delegates to the
organisation policy. Neither establishes continuity for retained team funds or
replaces independent account/mode tests.

## Evidence quality

A production SELECT-only count on deployed `2694c808` at
`2026-11-08T03:08:04.070Z` found eight retained Sandbox team wallets across six
organisations: four had positive balances across three organisations, two had
consent pointers, and two had a non-DISABLED state. The two LIVE team wallets
both had zero balances and no consent pointers. Pointer/state counts do not
establish consent validity. No IDs or money values were disclosed. The temporary
read-only job was removed after saving the sanitized evidence outside worktrees.
This measures exposure; it grants no disposition or rollout authority.

Capture failed capability before retrying, and save recovery separately. Include
both an ordinary member and a local owner refused by UOA. On phones scroll to
the state being demonstrated and wait for route arrival opacity to reach one.
Compare actual base and final revisions under matching viewport, theme and CSP.
Synthetic fixture copy is not evidence of deployed UOA catalog copy; signed
integration and provider operations must be reported separately.
