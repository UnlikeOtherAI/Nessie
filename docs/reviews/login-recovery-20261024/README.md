# Homepage account entry review evidence

The PR embeds every screenshot below in complete journey order. Before uses
product revision `5a8dae4ec6`; After uses the account-bound entry implementation
at `4d42df5bb9`. The final baseline capture uses the probe at `49c9c95e9b`.
These captures use actual homepage and admin components, with fixtures only at
the API/provider boundary. They are not evidence of live Google verification.

Desktop is 1280 × 900; phone is 390 × 844. The same light theme is used in each
comparison. The baseline continues after its refusal through manual provider
sign-in, callback, handoff, Rafiki and reload. The final matrix covers ten
scenarios at both widths. Sanitized `results.json` files record only document
origins/paths and counters, never proof or OAuth query values.

Run instructions and security coverage are in
[browser team-entry handoffs](../../testing/tenant-session-handoff.md).

## Screenshot inventory

- [after/cancel-source-preserved-1280.png](after/cancel-source-preserved-1280.png)
- [after/cancel-source-preserved-390.png](after/cancel-source-preserved-390.png)
- [after/cancel-source-reload-1280.png](after/cancel-source-reload-1280.png)
- [after/cancel-source-reload-390.png](after/cancel-source-reload-390.png)
- [after/empty-storage-admitted-1280.png](after/empty-storage-admitted-1280.png)
- [after/empty-storage-admitted-390.png](after/empty-storage-admitted-390.png)
- [after/empty-storage-home-1280.png](after/empty-storage-home-1280.png)
- [after/empty-storage-home-390.png](after/empty-storage-home-390.png)
- [after/empty-storage-opening-1280.png](after/empty-storage-opening-1280.png)
- [after/empty-storage-opening-390.png](after/empty-storage-opening-390.png)
- [after/empty-storage-reload-1280.png](after/empty-storage-reload-1280.png)
- [after/empty-storage-reload-390.png](after/empty-storage-reload-390.png)
- [after/empty-storage-result-1280.png](after/empty-storage-result-1280.png)
- [after/empty-storage-result-390.png](after/empty-storage-result-390.png)
- [after/empty-storage-tenant-opening-1280.png](after/empty-storage-tenant-opening-1280.png)
- [after/empty-storage-tenant-opening-390.png](after/empty-storage-tenant-opening-390.png)
- [after/ended-result-1280.png](after/ended-result-1280.png)
- [after/ended-result-390.png](after/ended-result-390.png)
- [after/new-tab-result-1280.png](after/new-tab-result-1280.png)
- [after/new-tab-result-390.png](after/new-tab-result-390.png)
- [after/reauthorize-provider-1280.png](after/reauthorize-provider-1280.png)
- [after/reauthorize-provider-390.png](after/reauthorize-provider-390.png)
- [after/reauthorize-provider-completion-1280.png](after/reauthorize-provider-completion-1280.png)
- [after/reauthorize-provider-completion-390.png](after/reauthorize-provider-completion-390.png)
- [after/throttled-opening-1280.png](after/throttled-opening-1280.png)
- [after/throttled-opening-390.png](after/throttled-opening-390.png)
- [after/wrong-subject-result-1280.png](after/wrong-subject-result-1280.png)
- [after/wrong-subject-result-390.png](after/wrong-subject-result-390.png)
- [after/wrong-subject-retry-completion-1280.png](after/wrong-subject-retry-completion-1280.png)
- [after/wrong-subject-retry-completion-390.png](after/wrong-subject-retry-completion-390.png)
- [after/wrong-subject-retry-provider-1280.png](after/wrong-subject-retry-provider-1280.png)
- [after/wrong-subject-retry-provider-390.png](after/wrong-subject-retry-provider-390.png)
- [before/empty-storage-admitted-1280.png](before/empty-storage-admitted-1280.png)
- [before/empty-storage-admitted-390.png](before/empty-storage-admitted-390.png)
- [before/empty-storage-home-1280.png](before/empty-storage-home-1280.png)
- [before/empty-storage-home-390.png](before/empty-storage-home-390.png)
- [before/empty-storage-manual-result-1280.png](before/empty-storage-manual-result-1280.png)
- [before/empty-storage-manual-result-390.png](before/empty-storage-manual-result-390.png)
- [before/empty-storage-opening-1280.png](before/empty-storage-opening-1280.png)
- [before/empty-storage-opening-390.png](before/empty-storage-opening-390.png)
- [before/empty-storage-provider-1280.png](before/empty-storage-provider-1280.png)
- [before/empty-storage-provider-390.png](before/empty-storage-provider-390.png)
- [before/empty-storage-provider-completion-1280.png](before/empty-storage-provider-completion-1280.png)
- [before/empty-storage-provider-completion-390.png](before/empty-storage-provider-completion-390.png)
- [before/empty-storage-reload-1280.png](before/empty-storage-reload-1280.png)
- [before/empty-storage-reload-390.png](before/empty-storage-reload-390.png)
- [before/empty-storage-result-1280.png](before/empty-storage-result-1280.png)
- [before/empty-storage-result-390.png](before/empty-storage-result-390.png)
- [before/empty-storage-shared-sign-in-1280.png](before/empty-storage-shared-sign-in-1280.png)
- [before/empty-storage-shared-sign-in-390.png](before/empty-storage-shared-sign-in-390.png)
- [before/empty-storage-tenant-opening-1280.png](before/empty-storage-tenant-opening-1280.png)
- [before/empty-storage-tenant-opening-390.png](before/empty-storage-tenant-opening-390.png)
