# Invoice identity recovery

The integration branch recovers the preserved invoice patch from
`t3/finance-invoice-identity` at base
`dd698b89b23f20b625c31f68298fd201045b7304`. Its original worktree remains
untouched. Each New invoice creates a retained local document; its draft,
removed lines and preview belong to that invoice. The former global draft and
preview fields are removed rather than retained as another authority.

Document/task addresses and dialog origins carry the invoice ID. Invoice list,
client, history, payment, credit, delivery and agent consumers read that ID.
Save and Issue reject duplicate references recoverably. Paid invoices retain
the amount/reason credit editor; credit decisions remain separate from cash.
Deleted drafts have individual Restore actions on the invoice list. Unknown
or retired addressed records return to the owning list without mutating a seed.

The owning doorway is Finance → Invoices → New invoice or an existing invoice.
Its existing Edit, Preview, Issue, payment, credit and History controls retain
the address through review, Cancel, Back and reopen. This adds no customer
directory, tax-document approval, backend or provider behavior.

On Maxis, the combined focused Turbo gate passes 361 unit cases, with no
failures/skips and no database coverage. Scoped Finance/session-test ESLint,
seven-language lint, navigation gates, source parity and strict combined types
pass.

Rendered acceptance passed at clean `3de5f1851519664a758f821d153540472336b3c3`
on Maxis, 1280/390: 24 captured states, four flow observations, no runtime errors
and no API requests. It covers two independent issued documents, clash recovery
through the shared WebMCP field, save/edit/Discard, Keep as draft, payment and
credit validation, partial paid credit review/Edit/commit, history and reopening
the first document unchanged. The paid seed opens the amount/reason editor.
Desktop issue/credit review and phone review/invalid-credit images were inspected.
The browser found duplicate payment feedback, now rendered once at its amount
field; date/capacity failures retain the generic notice. The default credit
amount also reads the addressed total, covered by a focused regression.

The matching baseline loaded `dd698b89b23f20b625c31f68298fd201045b7304`
and captured six states reproducing the reused New invoice and full-only paid
credit doorway at both widths. Its observations do not count as acceptance.
Evidence remains outside Git under
`D:/BuildArtifacts/nessie/finance-completeness-20261107/integration-invoice-recovery/{before,after}`.
Independent numbered credit documents and the tax/export contracts remain open.

The local mutex-protected browser
runner is `admin/e2e/finance-mock/post-fix/invoice-identity.ps1 -Mode before|after`;
its immutable fixture uses the shared business server.
