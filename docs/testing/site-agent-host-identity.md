# Authenticated product visitors

A registered site can authenticate its own visitors while the installation’s agent acts under an administrator’s explicit sponsorship. Visitors receive no Nessie user, login, refresh token, team membership, ordinary API access or procedure publication permission. The sponsor’s UOA identity is used only for authorization and billing.

## Operator setup

1. Create a site agent in the owning organization and team with the exact HTTPS frontend origin and product name.
2. In **Authenticated product visitors**, enter a namespaced opaque product tenant reference and the product backend’s public RSA signing JWK. Never paste a private key.
3. Authorize usage with the current administrator’s exact UOA assurance. Reauthorizing, changing keys or disabling increments the authorization revision and invalidates outstanding visitor work.
4. Load the official script only inside the product’s authenticated shell, with `data-assistant-name`, `data-installation` and `data-session-endpoint` attributes. Dispose it on logout or identity changes.

The authorization retains the original assurance reference, including its expiry and revocation boundary. A newer sponsor login is never silently substituted. An operator renews expired authorization here; product visitors never see a provider login.

## Backend contract

The same-origin session endpoint must authenticate the current product person, tenant, session and current permissions. It signs a fresh RS256 JWT with `typ: site-agent-host+jwt` and the registered JWK’s `kid`. Claims are exactly `iss`, `aud`, `sub`, `sid`, `tenant`, `installationId`, `hostOrigin`, `jti`, `iat` and `exp`.

- `iss` and `hostOrigin`: registered frontend origin.
- `aud`: `nessie:site-agent:<installation-public-id>`.
- `installationId`: installation public UUID.
- `sub`, `sid`, `tenant`: opaque, namespaced references of 16–128 URL-safe characters. They are product references, never UOA identities or profile data.
- `jti`: fresh UUID; `exp` at most 30 seconds after `iat`.

POST `{ assertion }` server-to-server to `/api/site-agent/host/:publicId/handoff`. Return its token plus an opaque `contextRef` binding this exact product tenant, person, installation and browser session to the official SDK. Keep that reference stable within the session; change it when any of those boundaries changes. The SDK retires the old instance before using a different context. The random token expires within 15 seconds and can authorize exactly one protected-frame request. Do not log, persist or put tokens in URLs. The frame requests a fresh handoff for config, page admission and every inference round; host cookies and credentials never reach Nessie.

The installation’s agent is the acting identity, with no effective human. Billing retains the separately captured sponsor proof. Visitors have isolated page observations and shared-per-session round quotas. Sponsor access, installation state and grant revision are rechecked before inference and before returning actions. The SDK rechecks the host session before page inspection and action dispatch, including direct native WebMCP calls. Removing its owning script disposes its frame and tools, including a script response that arrives after logout. Business tools must still enforce the product person’s current permissions at execution time.

## Verification

Run the browser SDK tests, sponsored handoff database tests, existing site-agent admission/publication tests and admin typecheck. Exercise the deployed authenticated product without relying on a Nessie login: page inspection, navigation, a permitted action, denied roles, two-person isolation, logout, expired/replayed handoff and sponsor revocation. Preserve screenshots of the actual product and the exact deployed revisions.
