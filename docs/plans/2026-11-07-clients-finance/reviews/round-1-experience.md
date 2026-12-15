# Round 1 — Product experience and live/mock transition

P1 should deliver a live CRM client context in Finance, with canonical navigation back to Clients and an explicit statement that financial records are unavailable. It must not populate the existing invoice mock with real customers. That renderer executes authored transitions rather than financial operations; replacing its customer labels would make fictional obligations appear to belong to real people.

## Evidence and limits

Reviewed on 7 November 2026 in assigned worktree C:/Users/ondre/.t3/worktrees/Nessie/t3-956dcba5, branch t3/956dcba5. The supplied discovery base is 0dcab3faec. Read AGENTS.md, the discovery README, navigation overview and native shell contract, CRM records standard, Finance mock standard, and source files cited below. Used the Unslop skill from UnlikeOtherAI/nessie-skills. This is source review, not browser or account verification. No servers, builds, product changes or subagents were used. No later review round is claimed.

## Findings

### R1-EXPERIENCE-01 — blocker — A live picker cannot safely feed the mock renderer

Source-verified: admin/src/pages/FinancePage.tsx always renders FinanceMockScreen. FinanceMockScreen.tsx loads desktop/mobile authored JSON, applies set_state/toggle actions and navigates to prescribed destinations. It does not create an invoice from entered values. docs/testing/finance-mock.md explicitly says balances, records and success/failure outcomes are fictional; file selection retains filenames only.

Failure: a person selects a real business, presses Issue in the existing mock and sees an authored issued invoice or payment success. A mock notice elsewhere does not establish which fields and outcomes belong to that real customer.

Decision: give live CRM context its own typed surface outside MockNodes and its own operation dispatch. Retain the entire existing mock as an explicitly entered demonstration. Never pass a live reference, live search result or real client label into authored finance screens. Implementation must fence routes, query keys, assistant context and selection state by mode and team. Evaluation must inspect both rendered output and network requests; a badge alone cannot prove isolation.

### R1-EXPERIENCE-02 — high — Proposed client Finance entry points do not exist yet

Source-verified: router-clients-routes.tsx exposes business details at /comms/businesses/:provider/:teamId/:recordId, CRM people at /comms/customers/:provider/:teamId/:recordId and generic records at /comms/records/:provider/:teamId/:objectId/:recordId. The one-segment customer route is a contact detail, not necessarily a CRM person. CommsBusinessDetailPage delegates to CrmRecordDetail. Its panel inventory includes details, tasks, relationships and role-dependent panels; no Finance panel exists.

Failure: an implementation adds only Finance search and declares client-to-Finance complete. Someone standing on a business still has no doorway. Treating an unlinked communications contact as a billable CRM customer also manufactures an identity link.

Decision: add a Finance section to the existing record surface for supported business/person roles, using the existing section query parameter and shared TabBar. For P1 this section renders the same live context component as Finance, with no invoice controls. Unlinked contacts first use the existing explicit CRM-link/create flow. Locations may link to the context surface as service context, but must not silently become debtors. Register sections and navigation intent together; verify direct URLs as well as clicked entry.

### R1-EXPERIENCE-03 — high — Record relationship roles are not billing roles

Source-verified: CrmRecordDetail explicitly distinguishes legal_parent, owned_by, operated_by, affiliation_business and affiliation_location. Those are separate panels and relationships. The discovery README correctly separates legal recipient, contact and service location, but leaves their actual UI selection contract open.

Failure: a location operated by one business and owned by another is invoiced to whichever relationship is first. A person with several affiliations receives a preselected employer as legal debtor. An accessible email is mistaken for authority to send a financial document.

Decision: the later invoice form needs separate controls for legal bill-to, delivery contact and service location; payer is separate when supported. Only the initiating reference is prefilled with certainty. Relationship suggestions must identify their role and require explicit selection. Missing legal fields prevent issuance, rather than triggering copying from a contact. P1 shows CRM roles as CRM facts and does not label them billing defaults. Legal field requirements remain a jurisdiction-specific external prerequisite, not a claim settled by this review.

### R1-EXPERIENCE-04 — high — Create-and-return can reuse an exact result, but ordinary navigation is insufficient

Source-verified: CreateCrmRecordDialog accepts onCreated(id, scope, name). If supplied, it returns before the default close-and-navigate behavior. Without it, the dialog opens a canonical record route through crmRecordPath. CreateBusinessDialog currently exposes only onClose. The CRM standard already defines durable exact-body create attempts, unknown outcomes and explicit confirmation recovery.

Failure: Finance navigates away to Add business, loses the draft and searches by returned name; homonyms select the wrong company. A lost create response causes another customer to be created. A caller forgets to close the dialog because it assumes onCreated does that automatically.

Decision: refactor the supported host contract before reuse. Consume the returned scope and ID, explicitly close the overlay, resolve current authorised details and restore the initiating draft. Do not implement another create form. Preserve the existing CRM attempt key and frozen recovery body independently of any Finance draft. P1 should defer creation unless its return contract and permission states are delivered; read-only selection is a coherent first slice. P2 must distinguish client-created/invoice-unsaved from client-create-unknown.

### R1-EXPERIENCE-05 — high — Navigation state needs an explicit contract before adding a client query

Source-verified: finance-surfaces.ts registers only root and one screen segment; it declares no client or draft intent. clients-surfaces.ts already declares section and pagination state and origin parents. mock-store.ts holds fields and checkpoints in module memory and resets them on team content generation changes. The mock standard documents reload reset.

Failure: a client selection works during one session but disappears on reload; Back returns to the wrong list page; team switch exposes an old client's label while a new read loads. Reusing mock checkpoints for real drafts promises recovery they cannot supply.

Decision: register a validated client-reference intent and URL-backed owning state in the navigation framework. Preserve origin filters/cursors through the existing ledger. Cold links get a deterministic parent. On team change retire selection, labels, pending callbacks and assistant context before rendering incoming content. Do not silently switch teams from an ID in a URL. P1 may preserve only reference/navigation state; it must make no saved-draft claim. P2 requires a separately specified durable draft and privacy policy.

### R1-EXPERIENCE-06 — high — Unsupported finance is not an empty ledger

Source-verified: useCrmDirectory in facades/comms-crm/records.ts reads the paginated CRM endpoint with scope, query and role options. Detail queries include identity, authority and object context; placeholder reuse is constrained to the same record. CRM documentation distinguishes unconfigured schema, incompatible schema, conflicting setup and failed reads from successful empty reads.

Failure: an unavailable CRM request becomes No clients; unsupported financial data becomes zero outstanding; a partial result is presented as a complete customer balance. A retry shows stale permitted fields after access was revoked.

Decision: P1 needs separate states for loading, successful empty search, no CRM configured, schema unsupported, denied, unavailable, and selected record no longer readable. Finance unsupported is a capability state, not a numeric result. Show no amount, risk score, invoice count or payment status until a real authorised source exists. Preserve field redaction and avoid counts that expose hidden records. Retry must reauthorise; selection becomes actionable only after its current reference resolves.

### R1-EXPERIENCE-07 — medium — Phone entry and translation exceptions do not transfer automatically

Source-verified: docs/navigation/native-shell.md describes fixed-tab wrappers projecting Finance onto Clients while retaining the Finance path/title/Back. ScreenHeader publishes actions through the shared screen-bar descriptor. FinanceMockScreen chooses authored phone content below md. The mock standard permits imported English prototype copy, while navigation and notices use seven locales.

Failure: a live client action exists only in desktop JSX; native More retains a retired action after team change; new live copy inherits the prototype English exemption. A long translated client name hides the selected context on a phone.

Decision: publish actions through ScreenHeader, reuse shared overlay and Back ownership, and retain the existing fixed-tab doorway. All live copy requires seven-language coverage. Verify keyboard selection, labelled search, focus restoration, result announcements, redacted homonym disambiguation, touch targets, zoom and long names. These are acceptance requirements, not accessibility compliance claims established by source reading.

## Surface/action/state matrix

| Owning surface | Action and doorway | P1 observable state | Recovery / later boundary |
| --- | --- | --- | --- |
| Finance live context | Open from Finance menu | Search current-team CRM; no finance figures | Retry errors; never demo fallback |
| Business/person detail | Finance section | Exact authorised CRM reference and unavailable finance explanation | Same component as Finance; preserve section URL |
| Finance selection | Open client | Canonical CRM record page | Back restores search, page and selection |
| Location detail | Open financial context, if included | Explicit service-location role | No inferred debtor; legal selection deferred |
| Unlinked contact | Existing link/create doorway | No billable CRM selection until linked | Return exact CRM result; no name matching |
| CRM create overlay | Create and return, deferred if necessary | Existing permission/recovery behavior | Unknown outcome stays frozen; no second create |
| Demonstration | Explicit demo entry | Authored fictional clients and outcomes only | Reset affects demo only; exit clears demo context |
| Installed phone | Clients-owned Finance entry | Same live context and canonical Back | Retire stale actions; hardware Back dismisses overlay first |

## P1 scope and evaluation cases

Deliver search/select/read/open-client and the reciprocal CRM doorway. Extract reusable selection/context responsibilities from existing CRM code before sharing them. Keep balances, invoices, issue/send/pay/export and forecast controls inside the fictional demonstration. Do not create a Finance customer table or use UOA people as CRM customers. Keep current superAdmin rollout unless the coordinator explicitly changes it; rollout and financial entitlement are separate decisions.

The following boxes remain unchecked. Evidence should include revision, viewport, locale, fixture identities, screenshots of visibly changed states and redacted request traces. Implementation UI checks run locally/headless; no native rebuild is justified solely by this browser change.

- [ ] EXP-01 Given two same-name clients in selected team A and another in B, search/select one in live Finance; expect exact provider/object/record resolution and permitted disambiguation. Negative: no B record or hidden field. Evidence: UI capture and request/response assertions, including forged B reference refusal.
- [ ] EXP-02 Given a real client and no Finance backend, open its Finance section; expect unavailable explanation and Open client. Negative: no zero balance, sample invoice, risk or issue action. Evidence: rendered text and network trace.
- [ ] EXP-03 Given a filtered, paginated Clients list, open record then Finance then Back; expect original record section and list context. Repeat cold URL and reload. Negative: no duplicate page implementation or implicit team switch. Evidence: route/ledger assertions and recording of observed states.
- [ ] EXP-04 Given an in-flight A search, switch to B before completion; expect A labels and callbacks retired immediately. Negative: late A response cannot populate B, including assistant context. Evidence: delayed response fixture and DOM assertions.
- [ ] EXP-05 Given successful empty, denied, unconfigured, incompatible and unavailable CRM fixtures, search and retry each; expect distinct actionable states. Negative: none becomes fictional results or a complete zero ledger. Evidence: state captures and error contracts.
- [ ] EXP-06 Given explicit demo entry after live selection, issue/reset a sample invoice then return live; expect only fictional demo records and unchanged CRM. Negative: no live name in demo, no real write, no reset of live data. Evidence: outgoing request audit and both surface captures.
- [ ] EXP-07 Given a create permission and lost post-commit CRM response in the later create-return slice, retry/remount; expect the same exact attempt and original record selected once. Negative: no new key, duplicate client or invoice-saved claim. Evidence: receipt IDs, requests and resulting record identity.
- [ ] EXP-08 Given phone fixed-tab shell, keyboard-only desktop and each supported locale, select/open/return; expect labelled controls, visible focus, restored focus, usable long labels and correct header/Back. Negative: no orphan native action or untranslated live string. Evidence: headless viewport cases and shell-bridge assertions; physical-device verification recorded separately when available.

## Coordinator decisions

Approve a separate live context surface and explicit demo entry before choosing route names. Decide whether P1 excludes creation, which keeps its recovery boundary small. Decide supported initiating roles, especially locations and unlinked contacts. Fix the exact unavailable/denied/partial vocabulary and minimum allowed disambiguation fields. Assign ownership for the shared CRM selection refactor, navigation intent registration and reciprocal detail section. Keep legal issuance fields, provider sales-invoice capability and actual account permissions as open prerequisites; this review establishes no financial backend readiness.
