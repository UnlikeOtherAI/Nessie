# Provider-authoritative personal model catalogues

All five personal connectors (Kimi, Codex, Grok, DeepSeek and Z.ai) use the
account-authenticated provider list. Static adapter catalogues and Kimi's
supplemented model IDs/version labels have been removed. Provider names,
descriptions and capacities pass through; absent names use the exact model ID.
Successful refresh replaces the list, including removals and empty lists.
Missing credential storage or failed discovery reports an error without guesses.
The existing five-minute metadata cache, authorization and run pins remain.

## Verification

- Runtime discovery evaluation: 12 passed, zero skipped, including changed alias
  names/descriptions/capacities, new dashed IDs, removed IDs and empty lists.
- Headless Chromium account/picker evaluation: five link doorways, renamed alias,
  added/removed models, successful refresh and failed refresh preserving the last
  displayed catalogue passed on phone and desktop. Both screenshots were inspected.
- Database-backed shared catalogue, selection and worker evaluations and CI are
  required before merge; final results will be recorded here.

Grok and DeepSeek browser sessions were inspected read-only: both were signed in.
Grok exposes web modes rather than connector IDs; DeepSeek exposes its chat UI.
Neither page proves Nessie's OAuth/API discovery or paid context entitlement.
No new credentials were created or copied, and no paid inference was performed.

![Phone account and exact-ID picker](phone.png)

![Desktop account and exact-ID picker](desktop.png)
