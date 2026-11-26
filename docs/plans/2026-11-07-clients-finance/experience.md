# User journeys and the live transition

## First useful release

P1 is read-only: select a real current-team CRM client, inspect permitted CRM context, open its canonical Clients page and reach the same context from that page. It has no invoice create, amount, payment, risk or forecast action until those capabilities exist. The explanation is Financial records are not available yet, not No invoices or Zero outstanding. This provides an honest foundation without inventing a client's finances.

Finance keeps its existing root and rollout policy. Add a live client doorway under a reserved /finance/live route family; retain /finance/:screen as an explicitly labelled demonstration of fictional data. Use /finance/live/clients for selection and /finance/live/clients/:provider/:teamId/:bindingId/:objectId/:recordId for exact context. The immutable binding is carried in the copied URL, not only navigation history state, and is validated against current authorisation. These are proposed route registrations. They avoid repurposing existing mock screen names such as invoices. On direct entry, reject unknown live parameters rather than sending them to the authored renderer.

The Finance home shows the live doorway and an explicit View Finance demo action during the transition. It does not place real client names beside sample balances. Mock entry clears live selection from that route's state and assistant page context; mock state never receives real references or labels. Returning live resolves the preserved reference again under current authority. Reset mock data affects only demo state. Mock unavailable/error scenarios cannot simulate a change to the real user's permissions.

Clients businesses and mapped CRM people gain a Finance section using the existing section query parameter and TabBar. Both it and Finance render one ClientFinanceContext component with a validated scope. CRM person pages and generic routes for the same mapped person must reach that same component. Communications contacts without a CRM assignment keep the existing link/create flow; they are not automatically bill-to records. Locations get a later context doorway only with an explicit service-location label and legal debtor choice.

## Surface and action matrix

| Surface | Person's question | Doorway and action | States and exit |
| --- | --- | --- | --- |
| Finance home | Which client am I working with? | Open live client search; explicit separate demo | Rollout denied uses existing shell behavior |
| Live client search | Which exact customer is this? | Existing CRM-backed search, pagination and shared selector | Loading, empty search, unconfigured, unsupported, denied, unavailable; Retry where valid |
| Client context | What finances belong to this client? | Open client; later invoice list/draft action | P1 unavailable; P3 authorised facts with currency/date/source details |
| CRM business/person Finance section | What do they owe and what can I do next? | Same scoped component and later New invoice | No duplicate Finance logic; section is URL-backed |
| Invoice draft | Who is being billed for what? | Exact bill-to selector, optional contact/location, terms and lines | Persisted/saving/conflict/unknown; explicit recovery without a saved claim |
| Invoice detail | What was issued, settled and sent? | Current client link, historical evidence, allocations, delivery | Independent economic, settlement, due and delivery states |
| Review queue | Which document/client link needs a decision? | Source preview, candidates, choose/create/leave unresolved | No automatic fuzzy match; preserve original source |
| Client receivables | What remains unpaid? | Shared Finance list filtered by exact client | Per-currency totals over allowed records; drill-through |
| Dated schedule | What falls due and when? | Client Finance → schedule or Finance → reports | Contractual due dates, overdue and unplaced separate |
| Provider connection | Why is accounting data unavailable? | Existing Apps connection and Check access | Return to the initiating Finance route; no second credentials screen |

A badge or metric exists only when it supports an action: outstanding opens outstanding invoices; overdue opens overdue obligations; data incomplete opens permitted source-quality details. Do not show decorative credit scores, customer turnover or operational sync metrics by default. Customer turnover may be a dated CRM fact behind client details; it never enters our sales totals. Finance sync diagnostics belong to authorised connection/recovery views, not the ordinary client page.

## P2 drafts and recovery entry points

P2 includes /finance/live/drafts and /finance/live/drafts/:draftId, reachable from Finance home and the client context. One shared draft list supports all permitted drafts or an explicit client filter, with status, last saved time and Resume. The stable draft route identifies the document independently of its current CRM label. An unresolved client still permits opening authorised draft content with its unresolved-reference warning; issue remains unavailable until required evidence is resolved.

Save/leave/close all tabs and later return through that list must reopen the same draft ID/revision. Deliberate draft deletion belongs to its detail More menu and refuses while an effect remains uncertain; it is never issued-invoice cancellation. A second tab editing a deleted draft gets a gone/conflict result and cannot resurrect it through autosave. Finance → Activity → Needs attention and each draft/document expose the same operation-recovery view before any provider writer is enabled.

The reciprocal Clients section uses the same live capability predicate as Finance routes and endpoints: current rollout eligibility, selected-team membership and the actual operation grants. P1 context requires CRM read plus pilot eligibility; later Finance data/actions require their separate grants. For an ineligible viewer, omit Finance tabs/actions and replace a direct section=finance bookmark with the owning record's Overview/Details under the shared navigation policy, with a brief availability message and no Finance fetch. Generic-person aliases use the same rule.

## P2 create and return

1. From a client, New invoice creates durable document intent tied to the exact reference. From Finance, choose an existing bill-to party first. A customer is a business or person; a location is additional service context.
2. Search uses live schema/record readers with no hidden-field disambiguation. Use permitted type/name/location or native identifier where permitted. If two records cannot be distinguished safely, ask the person to open permitted details; never reveal a redacted address to make selection convenient.
3. If creation is allowed, reuse CreateCrmRecordDialog and its onCreated(id, scope, name) result after a cohesive host-contract refactor. The caller explicitly closes the overlay; it does not assume the callback closes it. Use ID/scope, not the name, to resume.
4. CRM create has its own durable exact-body/key attempt. Unknown create locks those arguments and offers its supported Retry/confirmation path. Do not save a guessed CRM link. A successful create remains successful even if saving the invoice later fails.
5. Invoice draft storage is server-side document intent with a revision and explicit save receipt. Keep unsent input safely scoped on the client where the existing draft framework permits; do not promise browser recovery if persistence failed. Team/principal changes retire in-memory copies and callbacks immediately. Opening another team's draft requires an explicit team switch and fresh authorisation.
6. Returning from client editing re-resolves the same native reference. Show changed current fields as a reviewable update to draft document content; never overwrite typed invoice corrections silently. Issued evidence is never refreshed from CRM.

Bill-to, service location, delivery contact and payer use independent typed fields. A preferred affiliation can suggest context, not select the legal debtor or grant disclosure. Ended affiliations do not silently remain default recipients. The final send surface names the actual recipient and document, using the existing communication permission/action contract. Marketing consent is neither a substitute for financial delivery authority nor automatically required for an operational invoice; keep those purposes separate and apply supported jurisdiction/channel policy.

## Navigation and recovery

Register each route, section, query parameter and cold-start parent in the one navigation system. Person actions use useOpenRoute; automatic redirects use useRedirect. Preserve search/filter/cursor and originating record section through the shared Back ledger. Do not put names, balances, recipient addresses or draft contents in URLs. Treat any origin/return target as an internal registered route, not an arbitrary redirect URL.

P1 reload recovers only the reference/route and re-reads authorised context; it promises no financial draft. P2 reload reads the server draft and reconciles its pending operation. Back closes the top owned overlay before leaving the draft. Dirty unsent fields use the existing draft/leave contract; Save, Discard and unknown submission are distinct. A failed local recovery write prevents dispatch where the operation depends on that persisted intent.

After team/identity/binding changes, remove old labels, results, selected controls and assistant observations before starting new reads. Late responses are discarded by the existing identity/team generation fence plus authority/record identity. Current rights are rechecked before a write even if the page still shows a previous successful read. Provider failures offer Retry/reconnect without substituting zero or demo data.

## Copy, mobile and accessibility

All new live strings require seven accurate translations; the imported English mock exemption does not extend to live Finance. Shared Help owns explanatory copy and current-page Chat; no separate CFO conversation or duplicate help buttons. Explain unavailable financial data in context and offer the existing CRM or connection action that can resolve the actual problem.

Publish header actions through ScreenHeader/screen-bar. Existing fixed-tab installed wrappers project Finance through Clients while retaining exact routes/title/Back; preserve that contract. A browser-only connection change does not justify an unchanged native build. Verify headless desktop at 1280 and phone at 390, plus keyboard-only, long-name/long-translation, zoom and focus-restoration cases. Native bridge fixtures establish bridge behavior, not physical-device verification; record physical limitations honestly.

Use existing DataTable, PaginationFooter/PageFooter, TabBar, IdentityTile, overlays and typed CRM field controls. One visible action per actual capability. Labels, result announcements, error association and focus must make selection usable without pointer input. Visibly different changed states need matched before/after PR screenshots during implementation; unchanged navigation screens do not.
