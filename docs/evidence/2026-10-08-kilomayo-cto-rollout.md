# KiloMayo CTO rollout fixes

Tracker: https://github.com/UnlikeOtherAI/Nessie/issues/1160

## Findings and scope

- The valid Linear key request returned HTTP 503 on its first attempt and succeeded on retry. The common error mapper previously reported the action fallback (“Could not use that key”) for that status, obscuring temporary authorization/provider failure. The exact production upstream cause remains unproven. Forms now localize temporary UOA authorization and upstream availability errors without rendering provider text.
- OrgPortal swallowed switch errors. Host-address lookup also collapsed errors into no-address. A portal reached after a failed one-team lookup redirected to the canonical origin even when the verified team address was the same host. Different origins keep separate stored bearers; success here does not prove which team the canonical origin restores. The portal now reloads the verified same-host address, reports switch/address failure, and stays when no team address can be verified. Retrying only the address does not rotate an already-switched session.
- “Check access” is a technical diagnostic. User explicitly restricted it to UOA platform superusers above organization owners/admins. Both account and agent entry points read live UOA capability; every diagnostic request checks again. Missing, malformed, revoked and unavailable authority fail closed. Normal tool, browser, computer, app and research controls remain in their established homes, with a link to connected accounts for missing sign-ins.

## Identity authority issue and migration boundary

Existing User.superAdmin is a durable local role; it is not UOA ADMIN-domain platform authority and must not grant this diagnostic. The new diagnostic uses the additive live /org/me system_admin verdict, resolved by UOA against current ADMIN-domain DomainRole SUPERUSER after existing subject, credential-version, lifecycle and membership checks. It persists no role/profile copy. Existing operational surfaces still depend on the local flag: a separately scoped migration should audit each entitlement, switch UOA sessions to live authority, and remove the duplicate flag only after deciding how independent non-UOA installs are administered. This change does not claim that broader migration is complete.

## Verification

Pending focused unit, lint/typecheck and desktop/phone rendered-flow checks on Minis. No build or test ran on the Mac. Production acceptance requires both the UOA contract and Nessie changes to be deployed, then live retry/navigation and ordinary-user diagnostic absence checks.
