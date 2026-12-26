# Authentication providers

> Part of [Deployment Modes and Authentication](overview.md).

Self-hosted Nessie must support a configurable provider system for authentication.

That means:

- one or more SSO providers may be configured,
- local deployments can choose their own identity provider,
- the login experience shows a language picker and the configured providers
  before opening SSO, including when a provider advertises `autoRedirect`.

UOA is the sole identity authority on a UOA-backed installation. Configuration
is rejected when UOA and any direct OIDC, custom or SAML provider are enabled
together. Disabled alternatives may remain in the configuration. Independently
of configuration, direct-provider sign-in refuses any email row already bound
to a UOA subject, including at the locked principal-resolution boundary.
Enterprise customer connections are enabled and managed in UOA, outside
Nessie's billing gates.

Supported auth-provider concept shape:

- `providerId`
- `type`
- `label`
- `enabled`
- `autoRedirect`
- `issuerUrl`
- `clientId`
- `scopes`
- `mappingRules`
- `emailVerified` (`'required'` by default; `'operator_asserted'` only when the operator guarantees directory emails are pre-verified)

Direct OIDC providers must expose `jwks_uri` on the issuer's origin and return
a signed `RS256` or `ES256` `id_token` whose `iss`, `aud`, `exp`, and PKCE-bound
`nonce` verify and whose `sub` matches the `userinfo` response. Redirect URLs
are restricted to the deployment's allowed origins and native callback schemes.

The public `GET /api/auth/providers` descriptor returns `providerId`, `type`,
`label`, `enabled`, `autoRedirect`, and a derived `url` — the authenticator's
public address (`issuerUrl` for OIDC/custom; the UOA base URL, `UOA_BASE_URL`,
for `uoa`). The admin Profile page renders this as the provider's friendly name
plus the URL as a subtitle.

Target provider types:

- OIDC
- SAML via gateway/adapter
- custom UOA adapter for `authentication.unlikeotherai.com`
