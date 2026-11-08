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

The owner's 8 November authority clarification limits team-only admins to their
own team's read-only data. The consumer now uses UOA protocol 6.4.0's explicit
team-reader capability and team overview; it never filters organisation totals.
Organisation owners/admins retain organisation billing management. The earlier
signed checks below validate the former policy, not this clarified requirement.
Release still needs fresh signed integration with UOA's tightened implementation.

The focused consumer API gate passed 93 service/HTTP tests on Maxis, including
exact selected-team binding, foreign response rejection and revocation before
publication. These are not PostgreSQL coverage. The headless Vite journey passed
10 desktop/phone cases through Admin's Usage + Billing doorway: confirmed,
pending, unavailable/retry, revocation and other-team refusal. No organisation
financial request was made by the team reader. Screenshots are retained outside
the checkout under the billing evidence directory's `authority-64` folder.
The complete organisation billing journey then passed all 66 desktop/phone
cases, including payment contexts, saved controls, authority changes, empty-team
recovery and overview doorways. Its evidence is in `authority-64-full`.

On 8 November 2026, the owner chose to keep legacy TEST team funds as history
and start organisation wallets fresh at zero. This resolves disposition for the
four positive TEST wallets found by the read-only count below. Preserve their
records and balances; do not pool, transfer, adopt or delete them. The inspected
LIVE wallets had no balance. Changed exposure still requires reassessment.
Legacy team consent scheduling must refuse new charges after the organisation
epoch while recovering already captured attempts on their original account.

UOA's earlier broad regression and actual Admin/Auth empty-team chooser evidence
were reported against its pre-clarification implementation. The revised authority
still needs its own focused and integration gates. A pending bill remains held
until its source coverage is proven; seeded consumer financial sessions do not
establish browser sign-in or team-creation bootstrap.

Two audit inferences were narrower than reported: the current UOA wallet
projection retains numeric confirmed organisation balances alongside a pending
settlement status, and its legacy-named team-mode resolver delegates to the
organisation policy. Neither establishes continuity for retained team funds or
replaces independent account/mode tests.

## Signed consumer boundary

Nessie API `72d2ebc3da` against isolated UOA `e9b8be6f` passed 16 HTTP checks and
eight desktop/phone manager/member journeys. Actual UOA signatures, assurance,
current authority and PostgreSQL guards run behind the real Nessie billing
routes and strict validators. This covers zero-TeamMember org managers,
cross-team management, member denial/nonfinancial Ask, equal organisation
balances under two actor teams, and confirmed invoice/PDF access during a list
hold. Product sign-in, product references/custody/alerts and the exact loopback
transport are disclosed fixtures; no provider payment is claimed.

The original dialog also survived a real ten-minute server token expiry. Its
old click returned 409; a deliberate fresh click returned 204 and disabled the
synthetic saved consent. Original-source invoice recovery then supplied the
same confirmed organisation history from either selected team. An unset region
explained the next funding hold. Choosing US through the page at `479572d555`
immediately refreshed the overview/add-on offers; desktop/phone reads confirmed
the saved consent was disabled. This exposed and fixed the missing cache
invalidation after region choice. Only isolated synthetic state changed.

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
