# Opt-in Mixpanel Product Analytics

Nessie ships a zero-dependency, privacy-strict Mixpanel product analytics package (`@nessie/product-analytics`) shared across the web app (`admin/`) and the public website (`web/`).

## Opt-in & Self-Hosted Safety

- **Disabled by default.** Self-hosted and local builds make zero outbound Mixpanel requests and render no analytics settings chrome.
- Analytics activates only when **both** `VITE_MIXPANEL_ENABLED="true"` (exact lowercase match) **and** a non-empty `VITE_MIXPANEL_TOKEN` are set at build time.
- **EU residency by default.** `VITE_MIXPANEL_REGION` defaults to `eu` (`https://api-eu.mixpanel.com/track?ip=0`). Setting `VITE_MIXPANEL_REGION="us"` routes to `https://api.mixpanel.com/track?ip=0`. An optional `VITE_MIXPANEL_API_HOST` override must be HTTPS with no credentials, fragments, or control characters, and always forces `ip=0`.
- **Browser privacy signals & opt-out.** The client honours browser Do Not Track (`navigator.doNotTrack` / `window.doNotTrack`), Global Privacy Control (`navigator.globalPrivacyControl`), and a per-browser opt-out persisted in `localStorage` (`nessie.analytics.optOut`):
  - In `admin/`, **Your settings → Profile** renders the **Anonymous product analytics** switch only when Mixpanel is configured.
  - In `web/`, transmission additionally requires explicit analytics consent via the website cookie banner (`readConsent()?.analytics === true`).
- **Silent failure.** Blocked adblockers, offline networks, and restricted browser storage fail silently and never throw or break UI rendering.

## Transport & Identity Boundaries

- Uses Mixpanel's official HTTP `/track` endpoint with `application/x-www-form-urlencoded` (`data=...`) via `fetch` (`keepalive: true`, `mode: 'cors'`, `credentials: 'omit'`, `referrerPolicy: 'no-referrer'`, `redirect: 'error'`) and `navigator.sendBeacon` fallback.
- Always sends `?ip=0` so Mixpanel does not geolocate or store the client IP address.
- Uses an ephemeral per-session anonymous `distinct_id` (`anon-<uuid>`) stored in `sessionStorage` (with an in-memory fallback when storage is unavailable). Never sends user IDs, emails, names, organisation/team IDs, or cross-session identifiers.
- Capability-token shared document pages (`/shared/<token>`) are never tracked.

## Structural Privacy Allowlist

Every event passes through two independent layers before serialization:

1. **Closed event & property catalog (`packages/product-analytics/src/catalog.ts`):** Only allowlisted event names and schema-defined properties (closed string enums, booleans, bounded integers) are accepted. Raw route IDs, slugs, and query strings are reduced to static route enums (`classifyAdminPathname`, `classifyWebPage`).
2. **Defense-in-depth sanitizer (`packages/product-analytics/src/sanitizer.ts`):** Strips disallowed key compounds/segments (prompts, messages, conversations, memory contents, tool inputs/outputs, file paths, repo/URLs, emails, names, org/team/tenant identifiers, credentials, Mixpanel `$`/`mp_` keys) and rejects sensitive value patterns (URLs, paths, emails, secrets/JWTs, long hex digests, CWE/CVE/GHSA, IPs, markup/code).

## Nginx CSP

Both `infrastructure/docker/admin-nginx.conf` and `infrastructure/docker/web-nginx.conf` permit only the two exact Mixpanel ingestion paths (`https://api-eu.mixpanel.com/track` and `https://api.mixpanel.com/track`) in `connect-src`, with no third-party scripts added to `script-src`.
