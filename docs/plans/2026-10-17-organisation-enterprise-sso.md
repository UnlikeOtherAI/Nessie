# Organisation enterprise sign-in

The [UOA implementation plan](https://github.com/UnlikeOtherAI/UnlikeOtherAuthenticator/blob/main/Docs/plans/2026-10-17-organisation-enterprise-sso.md)
owns the enterprise sign-in design, delivery dependencies and review findings.
This document tracks Nessie's part without duplicating the design.

The relying-party authorize URL forwards the browser's original state with the
PKCE challenge and exact SSO intent. An enterprise launch without that state
is refused before leaving Nessie; UOA pins it through callback and code issue.

## Product decisions

- Customer identity providers are connected, enabled and managed only in UOA.
- Nessie shows the current status and a link to the organisation's UOA settings.
- SSO and SCIM use custom commercial arrangements managed in UOA, outside
  Nessie's billing and subscription gates.
- UOA is the only broker; self-hosted arrangements are managed internally.
- Contractors on unverified domains are off by default.
- UOA recovery uses two narrow independent custodians, with one canonical
  organisation owner and no backup codes. Enforcement requires a tested
  recovery path.
- Setup must be short and guided, with plain-language outcomes and advanced
  protocol settings shown only when needed.

## Delivery boundaries

The first Nessie change closes the direct-provider takeover path: incompatible
UOA and direct-provider configuration must be refused, and a non-UOA sign-in
must never resolve a principal bound to a UOA subject through an email match.

Existing durable copies of UOA profiles and membership are an authority
violation, not a model for new SSO code. Enterprise sign-in requires the
API-backed identity and membership refactor and data migration described in
the UOA plan and [Nessie's identity contract](../brief.md#current-sso-identity-invariant).
Product-owned project grants must survive that migration.

The assurance custody implementation is described in
[the session assurance contract](../standards/uoa-session-assurance.md). Its
focused gate covers encrypted exact-scope custody and signed assertion transport.
The implementation includes canonical identity readers, immutable original-source
admission, scoped revocation and the reviewed migration inventory. Production
cleanup, receiver registration and exact-product readiness attestations remain
operator prerequisites; this pointer does not claim a customer is activated.

The [authority cutover contract](../standards/uoa-authority-cutover.md) describes
nullable references, live hierarchy reads, original automatic-rule proof custody
and the read-only inventory/reviewed migration tool. Reader version one allows
only an unchanged, conflict-free reviewed inventory to be applied. It does not
perform a production cutover or supply an operator readiness attestation.


## Local verification — 18 October 2026

The final focused API gate passes 19 cases, the worker gate nine, and the
reviewed cutover gate one, with no skips. The MCP package's full 554-case
suite also passes without skips. The actual UOA-to-Nessie headless journey
passes at 390 and 1280 pixels, including refresh rotation, the shipped reviewed
cleanup and membership withdrawal. UOA's readiness/recovery gate passes nine
real-PostgreSQL cases. These establish the named SSO contracts; they do not
replace required CI or attest production preparation. The producer-first
rollout and actual customer connection test remain required before activation.
