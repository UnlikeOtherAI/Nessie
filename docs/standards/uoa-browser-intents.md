# Enterprise sign-in browser handoff


Native enterprise intents use `POST /api/auth/enterprise-sso/browser-entry` with
`{ssoIntent}`. The unauthenticated, non-redeeming response contains only
`{browserSignInUrl}` for the fixed `/login?sso_intent=…` page on the operator's
configured admin origin. Hosted origins require HTTPS. Missing configuration
returns `503 BROWSER_SIGN_IN_UNAVAILABLE`; request headers and return URLs cannot
select a destination. The ordinary browser flow creates its own state and PKCE.
Management proof staleness returns `403 SSO_MANAGEMENT_REAUTH_REQUIRED`; no guessed
reauthentication URL is exposed.


The management RPC returns a non-authorizing `/auth` entry on the exact UOA
origin with only `config_url`, `flow=organisation_management`,
`management_org_id`, `code_challenge`, `code_challenge_method=S256` and `state`.
Nessie checks exact client config and organization, rejects duplicate or extra
parameters and fragments, and requires 43-character base64url challenge/state.
`expiresAt` is null because this URL grants no authority. UOA performs fresh
independent authentication and personal TOTP before minting its own browser-bound
management continuation; Nessie never receives that factor or resulting proof.
