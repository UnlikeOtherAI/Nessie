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

On Maxis, the combined focused Turbo gate passes 360 unit cases, with no
failures/skips and no database coverage. Scoped Finance/session-test ESLint,
seven-language lint, navigation gates and source parity pass. Strict combined
types and rendered acceptance are pending. The local mutex-protected browser
runner is `admin/e2e/finance-mock/post-fix/invoice-identity.ps1 -Mode before|after`;
its immutable fixture uses the shared business server.
