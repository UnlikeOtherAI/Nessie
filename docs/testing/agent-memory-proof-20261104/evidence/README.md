# Ordinary-user evidence

These are functional checks in the synthetic local fixture, not before/after
renderer comparisons. This branch changes no frontend renderer. The browser
used the normal conversation composer and followed the returned document
links. Original failures and trial-specific source revisions are in the
[report](../browser-adaptive.md).

| Flow | Source | Actual screenshot |
| --- | --- | --- |
| Episode text distinguished from verified old searches | fe690ea8eb | [Answer](receipt-prior-lookup-fe690-answer.jpg) |
| Published-only listing retains a neutral empty-page name | 1496f9d76c | [Answer](published-flag-149-answer.jpg) |
| Returned neutral link opens the correct empty Version 1 file | 1496f9d76c | [Opened file](published-flag-149-opened.jpg) |
| Authorized client-dossier creation opens the saved Version 1 file | bb48ed1845 | [Opened Briar dossier](recovery-briar-opened.jpg) |
| Exact-location follow-up after a qualified miss | 1496f9d76c | [Actual answer](continuation-149-answer.jpg) |

Environment: Chrome on Minis; API and local Strata/Ollama on Maxis; private
copied PostgreSQL fixture on Minis through an SSH loopback tunnel. Paid
inference was zero. No production Remember rollout or native-app release
was performed.

The [source44a answer](integration-44a-answer.jpg) shows the registered final
integration conversation. The returned link was clicked and its actual empty
Version 1 file verified through fresh DOM state; no final-file screenshot was
captured in this phase. See [integration verification](../integration-44a.md).

The source60a [answer](context-60a-answer.jpg) and
[opened file](context-60a-opened-final.jpg) are fresh captures from the
same-message regression after the context checkpoint merge. The initial
folder-transition image is retained locally and excluded from these links.
See the [source60a report](../context-60a.md).
