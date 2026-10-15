# Existing UOA identity authority debt

The personal-inference implementation reads only stable UOA references and live
API-backed authority. It must not depend on the existing durable profile mirrors.

`api/prisma/schema.prisma`'s `User` model still stores `email`, `displayName` and
`avatarUrl` beside `uoaSub`. Its comment calls them a non-authoritative mirror and
defers removal to Phase 3 of
[the UOA gap analysis](2026-08-14-uoa-sso-gap-analysis.md).
`api/src/services/uoa-profile-mirror.ts` still writes that mirror. Calling it
non-authoritative does not satisfy the sole-identity-authority rule: durable UOA
profile duplication remains debt.

The required separate repair is an API-backed profile read through a bounded,
revocation-aware in-memory cache, then an immutable data/schema migration removing
UOA profile/password duplication and all mirror fallbacks. Retain only stable
subject/reference and genuinely product-specific extensions. Local credentials
may remain only for genuinely unbound installs. Read/write authority for UOA
organisation/team hierarchy and membership must likewise use the UOA API rather
than a second durable hierarchy or membership source.

This existing migration is outside the approved ChatGPT scope. No compatibility
copy or parallel identity path is added here; its new auth gate already uses the
proper live API boundary and fails closed when that authority is unavailable.
