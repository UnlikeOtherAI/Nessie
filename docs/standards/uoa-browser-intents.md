# Enterprise sign-in browser handoff


Native enterprise intents use `POST /api/auth/enterprise-sso/browser-entry` with
`{ssoIntent}`. The unauthenticated, non-redeeming response contains only
`{browserSignInUrl}` for the fixed `/login?sso_intent=…` page on the operator's
configured admin origin. Hosted origins require HTTPS. Missing configuration
returns `503 BROWSER_SIGN_IN_UNAVAILABLE`; request headers and return URLs cannot
select a destination. The ordinary browser flow creates its own state and PKCE.
Management proof staleness returns `403 SSO_MANAGEMENT_REAUTH_REQUIRED`; no guessed
reauthentication URL is exposed.
