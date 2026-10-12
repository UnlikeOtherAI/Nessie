# Clients SMS: UI journeys and evaluation

Status: **country-first modal wizard and API wiring implemented; focused mock and actual-API browser journeys passed**.
Product decisions and Twilio documentation checked on **8 October 2026**.
This is the review and test contract for building directly into Nessie's existing
Admin, Teams and Clients screens. The mock preview and actual-API/provider-fixture
results are separate; neither certifies live SMS. The [provider contract](clients-sms-provider-contract.md) records sources,
the runnable preview and settings dispositions. The [review record](clients-sms-review-record.md)
records executed checks and remaining acceptance coverage; this is not a claim
that all cases below have passed.

## 1. Agreed scope and sitemap

An organisation can have several legal businesses, including UnlikeOtherAI Ltd
in the UK and UnlikeOtherAI s.r.o. in Czechia. These are **our businesses**,
distinct from customer businesses in Clients. They do not create organisations,
teams, human accounts or a second identity system.

For hosted Nessie, distinguish the **platform operator** from the **businesses
using Nessie**. The operator's primary Twilio compliance profile identifies the
company providing the service, with ISV/reseller/partner identity. A distinct
customer business uses a secondary compliance profile where required, plus its
applicable country/number applications. Each customer's number applications
reference that organisation's own legal entities, never the platform's entire
customer portfolio. Platform approval does not approve every customer.
See [primary profiles](https://www.twilio.com/docs/trust-hub/profiles/primary-compliance-profiles)
and [secondary profiles](https://www.twilio.com/docs/trust-hub/profiles/secondary-compliance-profiles).

The owning surfaces and their entry points are:

| Home | Entry and contents | Responsibility |
| --- | --- | --- |
| Organisation → Admin → Phone numbers | Numbers and Applications tabs → Add number → country first; inventory row → number detail; unfinished application → Resume | Acquisition, business details and documents inside applications, country approval and status, number name/description/settings, allocation to a team |
| Team → Phone numbers | Assigned numbers list → number detail | Assign the responsible agent from this team; manage its SMS responsibility |
| Clients → existing channels/inbox | Existing inbox-type selector → SMS; SMS conversation row → existing reader/composer | Customer messages, agent replies and human takeover within the selected team |

SMS is the **third inbox type** in Clients. Reuse the existing channels/inbox
surface and navigation. Do not create another SMS application, duplicate inbox,
agent-profile settings editor, setup dashboard or cross-section shortcut system.
Organisation number detail assigns the **team**; team number detail assigns the
**agent**. An agent selector must not appear in organisation number allocation.

Use the real navigation framework, screen bars, lists, forms and detail patterns.
The table above establishes ownership, not new route spellings: implementation
must register routes in the existing framework and record them in the run log.
Businesses and number allocation are organisation settings; conversations,
agents and team work remain isolated by the selected team, including for an
organisation owner or admin.

The requested sender is a local **SMS-capable mobile telephone number** in the
chosen numbering country. Do not silently substitute a geographic landline,
toll-free number, short code or alphanumeric sender when mobile inventory is
unavailable. Number country, business incorporation country and recipient
destination country are three separate facts.

## 2. Evaluation boundary

Build the UI in the real Admin application and intercept its API boundary with
stateful, deterministic mocks. The standalone SMS preview has been retired.
This follows the user's explicit direction to review the actual Admin screens
with mock data instead of the separate fixture phase in the
[UI design skill](../../skills/ui-design/SKILL.md).

- Normal app entry, navigation, detail URLs, Back, reload and team selection must
  work. No separate HTML page or duplicated shell counts as passing.
- Mock only external/data boundaries. Exercise production components, hooks,
  validation, navigation and request construction.
- Activate mocks explicitly in the local evaluation harness. No mock records,
  scenario toolbar, provider-approval button or test controls ship in product UI.
- The mock server owns drafts and simulated asynchronous changes. A browser
  reload must not reset a saved application. Reset data explicitly between cases.
- Record mock requests, responses and operation identifiers. Assert resulting
  state as well as screenshots; a convincing page with the wrong write fails.
- Use synthetic legal details, documents, identities and phone numbers only.
  Intercept every provider/purchase/send/upload request; unexpected external
  traffic fails the run. Never use real Twilio credentials or send a real SMS.
- Drive approval, rejection, delivery and inbound events from the harness.
  A user clicking Continue does not approve an application.
- UOA remains the identity and membership authority. Mock its existing boundary;
  do not add durable local profiles or a parallel organisation hierarchy.
  Representative evidence is a scoped legal submission, not a user profile store.

This evaluation can prove UI behaviour against defined responses. It cannot
prove live inventory, provider account entitlements, carrier deliverability,
legal acceptance, real billing, webhook authenticity or server authorisation.
Those need separate provider/server verification before production activation.

## 3. Rules the interface must communicate

### Three different decisions

| Question | Evidence required | UI outcome |
| --- | --- | --- |
| Can this business apply for this country's mobile number? | Current requirements and this business's details/evidence | Eligible to apply, missing information, unsupported, or needs review |
| Can we buy a number now? | Applicable valid approval, or a verified rule requiring no bundle; account eligibility and live inventory | Choose number and confirm purchase, or complete the remaining application |
| Can this number send and receive the intended messages? | Actual SMS capability, routing, applicable sender registrations, destination permissions and operational state | Ready with its supported destinations, or an explicit remaining step |

An uploaded document is not an approved document pack. A complete pack is not
regulatory approval. Regulatory approval is not number ownership. Owning a
number is not proof that every destination permits its traffic.

Resolve forms from Twilio's country, number-type and end-user requirements,
including constraints and acceptable document alternatives. Where metadata does
not express a documented restriction, the integration needs a versioned,
source-backed rule or a manual-review state; it must not guess eligibility.
See [Regulations](https://www.twilio.com/docs/phone-numbers/regulatory/api/regulations),
[End-user types](https://www.twilio.com/docs/phone-numbers/regulatory/api/end-user-types)
and [Supporting-document types](https://www.twilio.com/docs/phone-numbers/regulatory/api/supporting-document-types).

### Country selector and document reuse

Country rows remain understandable even when unavailable. They show the
applicable business, mobile availability, what is missing and the next action.
Show a short explanation beside the result; expose source and checked date in
contextual help. Do not require a user to understand a Bundle SID.

| Selector state | Meaning | Action |
| --- | --- | --- |
| Ready to add | Applicable approval remains valid, or no approval is required by the verified rule | Choose number |
| Application needed | Business appears eligible; reusable evidence can prefill a new application | Prepare application |
| More information needed | Specific fields, local address or acceptable documents are missing | Complete requirements |
| Under review | An applicable submission is already waiting | View application |
| Action needed | Rejection, expired evidence or another recoverable issue | Correct application |
| Needs review | Rule/account evidence is unavailable, ambiguous or stale | Explain what must be checked; no purchase |
| Mobile numbers unavailable | Unsupported mobile capability or no current inventory, distinguished from ineligibility | Explain limitation; retry inventory when relevant |

An approved bundle can support additional numbers for its applicable regulation,
business and number type. Reusing documents for a different country's application
does not carry over approval. See the
[regulatory FAQ](https://www.twilio.com/docs/phone-numbers/regulatory/faq) and
[bundle creation flow](https://www.twilio.com/docs/phone-numbers/regulatory/getting-started/create-new-bundle-public-rest-apis).

There is a specific cross-account exception: Twilio can clone an approved bundle
into another account within the same Twilio organisation, normally retaining
approval; a requested draft clone needs review. This does not change the
regulation or allow UK approval to cover Czech numbers. Nessie organisation
membership alone does not establish eligibility to clone. See
[Bundle Clones](https://www.twilio.com/docs/phone-numbers/regulatory/api/clones-resource).

### Country evidence for the initial review

These are dated fixture expectations, not a permanent country allowlist.
Recheck requirements and inventory before the eventual live purchase.

| Number country/type | Documented business-address rule | Required UI distinction |
| --- | --- | --- |
| UK mobile | A business address outside the UK can be accepted | A foreign business is not rejected just because of incorporation country; all remaining requirements still apply |
| Czech mobile | Registered business address can be worldwide; business registration, representative identity and authority evidence are required | The UK Ltd may prepare a Czech application using qualifying evidence; UK approval alone cannot buy the Czech number |
| German mobile | German address matching accepted German registration/trade/tax evidence | UK-only address and Companies House evidence are insufficient; ask for qualifying German evidence without inventing a blanket local-incorporation rule |

Sources: [UK regulation](https://www.twilio.com/en-us/guidelines/gb/regulatory),
[Czech regulation](https://www.twilio.com/en-us/guidelines/cz/regulatory),
[German regulation](https://www.twilio.com/en-us/guidelines/de/regulatory).
Do not apply geographic-number locality rules to mobile numbers.

### International communication

International outbound SMS is in scope, subject to destination rules, permission,
sender registration, consent and cost. Incoming SMS from foreign numbers can be
possible, but carrier interoperability is not guaranteed. Some routes rewrite
the sender, preventing replies to the number the recipient sees. A successful
outbound message therefore does not establish a two-way route. See
[international sending](https://www.twilio.com/docs/messaging/guides/sending-international-sms-guide),
[SMS number capabilities](https://help.twilio.com/articles/223133887-Can-I-use-my-Twilio-number-for-SMS)
and [sender rewriting](https://help.twilio.com/articles/223181088-Why-do-some-SMS-recipients-see-a-Sender-ID-that-is-not-my-Twilio-number-).

An inbound foreign message does not grant permission to reply. Replies pass
the same outbound checks as new messages. Country-specific messaging rules
remain separate from number-acquisition rules; include
[UK messaging](https://www.twilio.com/en-us/guidelines/gb/sms) and
[Czech messaging](https://www.twilio.com/en-us/guidelines/cz/sms) in the rule fixtures.

## 4. Fixture catalogue

Use these stable fixture keys in the eventual runner. Values such as prices,
documents and number strings are illustrative; never present them as live quotes.
Each case declares its clock and data version, and resets to a known state.

| Key | Mock data |
| --- | --- |
| ORG-UOA | One organisation with UK Ltd and Czech s.r.o.; separate Sales UK and Support CZ teams |
| ORG-OTHER | Unrelated organisation with a business, document, number and conversation that must never leak |
| ROLE-OWNER / ROLE-ADMIN | Organisation owner and admin with equal organisation management capability; team access evaluated separately |
| ROLE-TEAM / ROLE-MEMBER / ROLE-OUTSIDER | Team number manager, member without configuration rights, and user with no selected-team access |
| B-EMPTY / B-UK / B-CZ | No business; complete UK business; complete Czech business |
| B-UK-PARTIAL / B-UK-DE | UK business missing representative authority; UK business with mock qualifying German address/evidence for review |
| DOCS | Accepted alternatives, missing item, expired item, rejected item, name/address mismatch, unsafe file, interrupted upload, reference in active application |
| REG-UK / REG-CZ / REG-DE | Country/type/business rule snapshots, constraints, accepted alternatives and source date |
| REG-NONE / REG-UNKNOWN / REG-CHANGED | Explicit no-bundle-required test rule; unavailable rule; changed requirements after a draft was saved |
| APP-STATES | Draft, evaluation failed/passed, pending review, in review, rejected, provisional, approved, expiring, expired and provider-unavailable variants |
| ACCOUNT-STATES | Ready, setup missing, permission denied, suspended, funding restricted, credential problem and unknown sync state |
| PROFILE-STATES | Operator primary missing/pending/approved; customer secondary draft/pending/rejected/approved; a second distinct customer business |
| INVENTORY | Available SMS mobile, empty mobile inventory, unsupported country/type, SMS-incapable result, stale number and changed price |
| NUMBERS | UK active Sales; Czech unassigned Support; Germany awaiting review with no number purchased; purchased number awaiting SMS registration; paused, suspended and released numbers |
| TEAM-AGENTS | Eligible agent; inactive agent; removed agent; other-team agent; agent already responsible for another assigned number |
| DESTINATIONS | Domestic ready; international ready; registration needed; Nessie policy blocked; Twilio geo blocked; unknown; sender rewritten; carrier-dependent inbound |
| THREADS | Known client, unknown sender, same recipient on two owned numbers, opt-out, human takeover, queued/failed/unknown delivery and foreign inbound |
| FAULTS | Slow response, offline, 400 field error, 401, 403, 404, 409 conflict, 429, 5xx, timeout after accepted write and duplicate/out-of-order events |

## 5. Journeys and acceptance cases

Every row is a test case: reset its fixture, follow the actions through the real
UI, inspect the visible result, assert the mock request and reload the affected
record. For a denied/no-op case, assert **zero forbidden writes**, not just a
disabled button. Case IDs remain stable when screen copy or route names change.

### J00 — Platform prerequisite versus customer onboarding

Console inspection during planning confirmed a separate hosted Persona
identity-verification step in primary business profile onboarding. The mock
evaluation must represent this boundary; it does not perform real identity
verification or count a Console walkthrough as a provider integration test.

| ID | Actions | Expected result |
| --- | --- | --- |
| PROFILE-01 | Start customer number setup while operator primary is missing/pending | Explain service setup is awaiting the platform operator; do not ask every customer to replace the platform's primary profile |
| PROFILE-02 | Mark operator primary approved; onboard two distinct customer businesses | Each legal identity remains separate; choose secondary profile where required; no reuse of operator approval as customer verification |
| PROFILE-03 | Reject customer secondary profile, then correct/resubmit | Specific missing evidence and status; does not reset operator approval or another customer's profile |
| PROFILE-04 | Approve customer profile with country application still pending | Country purchase gate remains; profile approval does not become universal number approval |
| PROFILE-05 | Require hosted representative verification; cancel, return or expire session | Explicit handoff and resumable state; no simulated acceptance of consent, synthetic real verification or sensitive session URLs in logs |
| PROFILE-06 | Inspect operator settings as customer org admin | Platform credentials, account-wide customer data and operator identity evidence remain inaccessible; authorised customer can manage only their own business setup |

Primary identity verification can include government ID and selfie verification;
keep that hosted flow distinct from the country application document upload.
See [Twilio Profiles](https://www.twilio.com/docs/trust-hub/profiles).

### J01 — Find the right home and start from nothing

Start as ROLE-ADMIN with B-EMPTY and no phone numbers.

| ID | Actions | Expected result |
| --- | --- | --- |
| NAV-01 | Open organisation Admin through normal navigation | Phone numbers is the single organisation entry point; there is no Our businesses page; section is Clients wherever customer communications appear |
| NAV-02 | Open Phone numbers with no numbers or applications | Numbers and Applications share Add number; country is the first question |
| NAV-03 | Open Phone numbers, then Add number with no business | Select the country, then enter business details directly in the application; no separate business creation page or second copy of the form |
| NAV-04 | Open a selected team's Phone numbers with nothing allocated | Explains that organisation administration allocates numbers; no provider purchase or business editor here |
| NAV-05 | Open existing Clients inbox and select SMS | SMS uses the existing inbox-type choice; existing inbox types still work; no duplicate navigation hierarchy |
| NAV-06 | Open each list row, reload detail, use browser/app Back | Same record and scope remain selected; Back restores list filters/position; unknown or inaccessible IDs get a useful error |

### J02 — Manage two legal businesses in one organisation

Start ORG-UOA as ROLE-ADMIN; repeat management permissions as ROLE-OWNER.

| ID | Actions | Expected result |
| --- | --- | --- |
| BIZ-01 | Add number → choose country → create UK Ltd; repeat for Czech s.r.o.; return to Applications | Two legal businesses under the same org; country and legal identity distinguish them; no UOA hierarchy or CRM customer writes |
| BIZ-02 | Enter names with diacritics, registration identifier, registered address and required contact details; save/reload | Correct values persist; international address formats work; provider-required fields appear only where applicable |
| BIZ-03 | Submit incomplete/invalid details, then correct them | Field-level errors preserve input; focus moves to the error; no silent coercion of registration or postal identifiers |
| BIZ-04 | Edit business details within a new or draft application | Display name edits are distinguished from regulated identity/address changes; approval is not silently transferred to new legal facts |
| BIZ-05 | Open UK and Czech applications and their required documents | Each business has its own evidence and country/type statuses; no single global Verified badge implying every country is approved |
| BIZ-06 | Choose another business when an approved application is offered | Existing businesses or Create a new business are available; no silent reassignment of existing numbers |
| BIZ-07 | Switch organisation or revoke management rights while detail is open | Sensitive content clears and further reads/writes are denied; other-org business IDs cannot be selected or submitted |

### J03 — Understand which country is available

Start B-UK with approved REG-UK mobile, reusable UK evidence and no Czech approval.
Open Add number; choose the country first. The business is asked only when there
is a choice: one saved business goes straight to its application for the country
(with "Applying as … · Change" above it), none starts business details in the
application, several are one chooser with no confirmation screen. An existing
application resumes where it stands (approved → choose number, submitted →
status, draft or rejected → requirements); Change offers another saved business
or a new one.

| ID | Actions | Expected result |
| --- | --- | --- |
| ELIG-01 | Select UK mobile with applicable valid UK approval | Ready to add; existing approval is identified; proceed to inventory without another regulatory application |
| ELIG-02 | Select Czech mobile for the UK Ltd | Application needed, with reusable evidence and remaining requirements; never Ready to buy solely because UK is approved |
| ELIG-03 | Select German mobile with UK-only evidence | States that qualifying German address/evidence is missing; does not say all UK companies are forbidden or already eligible |
| ELIG-04 | Add the B-UK-DE evidence fixture; revisit Germany | Eligibility is re-evaluated for application; new German approval remains required |
| ELIG-05 | Select UK mobile for the Czech s.r.o. | Foreign incorporation alone does not block application; required business/representative evidence remains explicit |
| ELIG-06 | Switch business, country or number type after entering data | Requirements, reusable evidence, approval match and quote are recomputed; incompatible selections are cleared with an explanation |
| ELIG-07 | Open unavailable mobile, empty inventory and REG-UNKNOWN rows | Distinct reasons and recovery actions; no landline/toll-free substitution and no guessed eligible state |
| ELIG-08 | Use REG-NONE, then an approval for the wrong business/type/account or an expired approval | Verified no-bundle rule can proceed; mismatched/expired approvals cannot; no invented approval step for REG-NONE |
| ELIG-09 | Reopen an under-review application from the country row | Resume the existing application; do not create duplicate applications or purchase attempts |

### J04 — Complete and resume the country-specific wizard

Start B-UK-PARTIAL → Czech mobile. Primary sequence: country/mobile capability
→ confirm/select business (or collect a new one within the application) → requirements/evidence → evaluate →
submit → review → inventory/quote → purchase → messaging readiness → name,
description and team. Existing approval skips only the fulfilled steps.

| ID | Actions | Expected result |
| --- | --- | --- |
| WIZ-01 | Open Add number and walk the primary sequence using actual controls | Shared modal over the inventory; country, business and required application/number steps replace each other; Back / Next remain reachable while the form scrolls; a saved draft is visible from Applications |
| WIZ-02 | Inspect country-specific company and representative fields | Required/optional fields, formats, acceptable documents and address constraints follow REG-CZ; no universal fixed UK company form |
| WIZ-03 | Supply one of several accepted document alternatives | Satisfies that requirement without demanding every alternative; dependent fields update without discarding unrelated input |
| WIZ-04 | Back up, exit, reload, sign out/in and Resume | Last confirmed save and uploaded document references survive; unsaved changes are clearly handled; no duplicate legal business |
| WIZ-05 | Change country after uploading documents | Compatible items remain available for reuse, incompatible items are explained; no approval or stale quote follows the old country |
| WIZ-06 | Inject REG-CHANGED after save and before submission | Newly required data is highlighted; previous entries survive; stale requirements cannot be submitted as complete |
| WIZ-07 | Fail save/evaluation with validation, offline, 429 or 5xx | Explain recoverable failure, preserve input and allow deliberate retry; a failed save never looks saved |
| WIZ-08 | Edit same draft from two sessions; abandon/delete a draft | Conflict is visible without last-write data loss; deletion affects only the chosen draft and unreferenced evidence according to policy |

### J05 — Upload, reuse and protect the document pack

Start the requirements step with DOCS variants. Upload synthetic bytes through
the real file control; inspect the mock upload and item-assignment requests.

| ID | Actions | Expected result |
| --- | --- | --- |
| DOC-01 | Upload company registration, address evidence, representative ID and authority evidence as requested | Each item has purpose, file name, upload state and replace/remove action; completed uploads persist on resume |
| DOC-02 | Choose existing evidence for another country's application | Only compatible evidence for the selected business/account context is offered; explicit gaps remain; no new approval is implied |
| DOC-03 | Upload wrong type, oversized, empty, unreadable or unsafe file | Constraints are explained before/after validation as appropriate; failed bytes are not counted as satisfying a requirement |
| DOC-04 | Interrupt upload, retry, cancel and choose the same file twice | Accurate progress/error state; no duplicate assignments or lost finished uploads; retry is possible without restarting the wizard |
| DOC-05 | Use expired, rejected or mismatching evidence | Item-level explanation and replacement action; name/address mismatch is not hidden by an Uploaded badge |
| DOC-06 | Replace/remove evidence referenced by pending/approved applications | Shows affected applications; does not mutate historical submissions or invalidate them silently; update/resubmission is explicit |
| DOC-07 | Preview/download evidence as permitted admin; repeat as team member and agent | Only authorised org administration can access sensitive files; document URLs/content never enter team views, agents' prompts or logs |
| DOC-08 | Attempt reuse across unrelated businesses/orgs and approved-bundle clone across account contexts | No incidental access or direct SID reuse; eligible same-Twilio-org clone is an explicit supported operation; draft clone stays draft; failures remain actionable |

### J06 — Apply, wait, correct and renew

Start a complete Czech application. Evaluation passes locally/provider-side
before submission, but only a simulated provider decision can approve it.

| ID | Actions | Expected result |
| --- | --- | --- |
| APP-01 | Evaluate incomplete and then complete application | Failed requirements are shown; passing evaluation means Ready to submit, not Approved |
| APP-02 | Review submission summary and submit; double-click or retry after timeout | One application submission; business, country/type and evidence match; uncertain outcome is reconciled before retry |
| APP-03 | Inject pending-review, then in-review; leave and return | Human-readable waiting state, last checked time and next action; no fake percentage, invented approval ETA or editable approval control |
| APP-04 | Omit a callback, refresh status; deliver duplicate/out-of-order updates | Reconciliation recovers authoritative state; old events cannot regress approval or produce duplicate notifications |
| APP-05 | Inject rejection of one document, correct and resubmit | Provider reason is attached to the relevant item; accepted data remains; submission history and current status are distinct |
| APP-06 | Inject provisional approval | Shows conditions and validity; does not treat it as unrestricted final approval; only capabilities explicitly permitted by the response become available |
| APP-07 | Inject approval, then open Add number for the same business/country/type | Ready to choose a number; second number can use the applicable approval without another application |
| APP-08 | Advance clock through expiring/expired evidence or approval; inject changed regulation | Show affected numbers and required action; new acquisition is gated; existing service impact follows actual provider state rather than an invented blanket shutdown |
| APP-09 | Provider unavailable or manual escalation required | Retain last known status with freshness warning; explain next action; cannot fabricate approval or imply that refresh submitted a new application |

Status mapping follows [Bundles](https://www.twilio.com/docs/phone-numbers/regulatory/api/bundles).
Pending-review to in-review is not guaranteed to arrive as a status callback;
the UI must support reconciled status. Evaluation is a distinct operation:
[Evaluations](https://www.twilio.com/docs/phone-numbers/regulatory/api/evaluations).

### J07 — Choose and acquire the number

Start with applicable approval and available INVENTORY. All costs and purchasing
remain mocked. Test number acquisition separately from messaging activation.

| ID | Actions | Expected result |
| --- | --- | --- |
| BUY-01 | Search/filter available numbers; select an SMS-capable mobile; vary required address between none/any/local/foreign | Country, actual type, capability and recurring cost are clear; required address is collected or a compatible saved address is used before purchase. Bundle approval alone cannot bypass AddressSid requirements; result is not described as reserved before it is |
| BUY-02 | Select SMS-incapable result or exhaust inventory | Incapable number cannot satisfy this wizard; empty inventory offers retry without losing approval/draft |
| BUY-03 | Review number, legal business, recurring charge, currency and any applicable fees; confirm purchase | One monthly final price and "SMS is charged per message"; only final customer prices appear, never provider cost or internal markup. The primary button carries the price ("Add number · EUR 5.50/month") and pressing it is the charge confirmation; exact selected number/business/bundle/address/account references in one mock operation |
| BUY-04 | Change price or remove selected number before confirmation | Updated quote requires confirmation or new number choice; no silent replacement or extra charge |
| BUY-05 | Double-click Buy; time out before/after provider acceptance; reload | One acquisition operation; uncertain state says Checking purchase; reconcile existing purchase before offering retry |
| BUY-06 | Inject insufficient funds, provider suspension, permission denial or rejected regulatory assignment | Meaningful reason and next action; no false number ownership; application and selected evidence retained |
| BUY-07 | Purchase succeeds but routing/registration fails | Number appears as owned with setup/action needed; resume remaining setup without another purchase |
| BUY-08 | Configure name Sales, description, business attribution and assigned team; reload | Detail/list agree; number/country/legal ownership cannot be casually edited like a nickname; agent chosen later in team context |
| BUY-09 | Inventory changes while user is away, or another admin acquires the selected number | Stale selection is handled on return/confirmation; no duplicate local inventory rows |
| BUY-10 | Compare UK and Czech mobile quotes, then vary outbound destination, carrier and direction | Number rental follows the numbering country; SMS rates follow their actual destination/carrier/direction. A domestic example never becomes an international flat rate |
| BUY-11 | Return a tiny nonzero SMS price, missing/null mobile price, or a price in another currency | Preserve the authoritative final amount and currency without rounding a paid segment to zero; unavailable mobile pricing blocks acquisition without substituting landline stock |
| BUY-12 | Expire or replace the quote during the provider inventory/address checks | Recheck the accepted quote before claiming the purchase; require confirmation of changed terms, with zero purchase calls under the expired quote |
| BUY-13 | Remove the UOA quotation capability; inspect customer responses, errors and rendered prices | Explicit quotation-unavailable state; applications and existing-number administration remain reachable. No provider cost, markup, local FX assumption or synthetic production quote is exposed |

Number provisioning and configuration use
[IncomingPhoneNumbers](https://www.twilio.com/docs/phone-numbers/api/incomingphonenumber-resource).
Quote fixtures should model separate number rental and message costs using the
[number pricing](https://www.twilio.com/docs/phone-numbers/pricing)
and [messaging pricing](https://www.twilio.com/docs/messaging/api/pricing) contracts;
these are estimates, not a promise of final carrier charges.

### J08 — Manage inventory and allocate to teams

Start ORG-UOA with active, unassigned, paused and setup-in-progress records.

| ID | Actions | Expected result |
| --- | --- | --- |
| NUM-01 | Search by number/name; filter by business, country, team and actionable state | Accurate list and empty/filter-empty states; drafts without a purchased number are labelled as applications, never fake phone numbers |
| NUM-02 | Open detail and edit name/description; cancel, save and reload | Same number remains identified; names such as Sales/Support are descriptive labels and may repeat across businesses; errors preserve input |
| NUM-03 | Assign an unassigned number to Sales UK as org admin | Allocation persists and number appears in that team's list; organisation UI has no responsible-agent selector |
| NUM-04 | Reassign Sales UK's number to Support CZ | Confirm scope/operational impact; old team's agent authority stops; old conversation history is never exposed in the destination team |
| NUM-05 | Unassign an active number | Explain inbound handling and sending impact; no agent continues under the removed binding; rental continues unless number is explicitly released |
| NUM-06 | Change legal business on an existing number | Route through an explicit revalidation/transfer action if supported; no drop-down silently relabels regulated ownership |
| NUM-07 | Attempt competing assignments from two sessions | Conflict resolves to one authoritative team; neither UI claims simultaneous exclusive ownership |
| NUM-08 | Open number details as team-only manager | Only allocated numbers and team-relevant fields; no org compliance files, another team's content or organisation allocation writes |

### J09 — Assign the responsible agent inside the team

Start Sales UK with an allocated active number and TEAM-AGENTS.

| ID | Actions | Expected result |
| --- | --- | --- |
| AGENT-01 | Open Team → Phone numbers → Sales number; assign eligible agent | Only this team's eligible agents appear; responsibility persists on reload and is shown in team detail |
| AGENT-02 | Save with no agent, then assign an inactive or removed agent | Unassigned responsibility is explicit; unavailable agents cannot silently become active; human handling remains distinct from automation |
| AGENT-03 | Attempt other-team agent via UI and forged mock request | Selector excludes it and contract denies it; no cross-team identity/details leak |
| AGENT-04 | Switch responsible agent while a reply is queued | Ownership change is visible; queued work must recheck authority before sending; no replies from the former agent after revocation |
| AGENT-05 | Disable automated replies, then re-enable deliberately | Pause of agent work differs from suspension of all SMS; new activation does not automatically send stale drafts |
| AGENT-06 | Revoke manager rights or remove the agent/team while open | Fresh access response stops further writes/sends; clear state and recovery path, no phantom responsible agent |
| AGENT-07 | Assign one agent to two numbers in the same team | Each number retains explicit responsibility and sender identity; no arbitrary one-number limit is inferred from wording |

### J10 — Configure SMS and understand setting scope

Start with one number, then two numbers sharing a mock Messaging Service, and
two services sharing a mock provider account. Run every settings row in section
6 in supported, read-only, unavailable and failed-save states where applicable.

| ID | Actions | Expected result |
| --- | --- | --- |
| SET-01 | Open number settings and inspect ownership/readiness | Separate number configuration, shared service/account settings and Nessie policies; effective value/source are clear |
| SET-02 | Change an API-backed setting; save, fail, retry and reload | Correct scoped request and persistence; failed save restores honest state; validation follows supported field limits |
| SET-03 | Change a shared setting affecting another number | Affected authorised numbers and scope are disclosed before save; no claim that a shared value applies only to this number |
| SET-04 | Try Twilio geo permission or Advanced Opt-Out configuration | Clearly requires Twilio Console action; no fabricated API save; returning to Nessie does not itself prove completion |
| SET-05 | Break inbound routing or remove number from service in provider fixture | Readiness reports the actual fault and recovery; managed routing cannot be accidentally overwritten by an ordinary settings control |
| SET-06 | Provider credentials expire, account is suspended or sync is stale | Operational state is visible without secrets; editable settings do not imply working send/receive |
| SET-07 | Choose unsupported, deprecated or reserved provider option | No fake functional control; explain a relevant limitation or omit irrelevant options according to the inventory |
| SET-08 | Change settings during another admin's edit | Conflict and refresh preserve the user's draft; no silent overwrite of shared configuration |

### J11 — Send internationally and receive from abroad

Start with UK mobile assigned to Sales UK, a responsible agent and DESTINATIONS.
Repeat the critical international path using a Czech mobile number.

| ID | Actions | Expected result |
| --- | --- | --- |
| INT-01 | Enable an allowed international destination in Nessie's policy | This changes product policy only; independent provider permission/registration checks remain visible |
| INT-02 | Send a permitted domestic SMS and a permitted UK → Czech SMS | Correct sender, destination and estimated segments/cost; no rule restricting all sends to the number's home country |
| INT-03 | Attempt policy-blocked, geo-blocked, registration-needed and unknown destinations | Specific reason and next action; no outbound request for a known block; provider rejection is honestly surfaced when discovered at send |
| INT-04 | Receive a foreign-origin SMS, then attempt a reply to a blocked destination | Incoming message appears once in the correct team's existing inbox; reply remains blocked despite successful receipt |
| INT-05 | Choose a route that rewrites sender or lacks verified two-way support | Limitation appears before use for a two-way conversation; no promise that the recipient can reply to the original number |
| INT-06 | Inject foreign inbound success, carrier non-delivery and delayed delivery | Show only messages actually received; do not invent a delivery failure event for an inbound message Nessie never saw |
| INT-07 | Change destination permission after composition and before queued send | Recheck at dispatch; stale UI does not authorise sending; draft survives refusal |
| INT-08 | Use international formatting, roaming recipient and ambiguous local input | Destination derives from validated numbering data, not physical location or naive prefix matching; ask for country context when needed |

### J12 — Use SMS in the existing Clients inbox

Start with THREADS in Sales UK and existing non-SMS inbox types.

| ID | Actions | Expected result |
| --- | --- | --- |
| MSG-01 | Open SMS through existing inbox selector; receive and open a message | Existing reader displays SMS and the receiving number/name; other inbox types remain usable |
| MSG-02 | Receive from known client, then unknown number | Known record matched under existing team rules; unknown sender can be handled without creating a duplicate legal business or leaking another team's client |
| MSG-03 | Receive same recipient on two owned numbers | Correct receiving/sending number remains explicit; reply does not silently switch agent number through sender-pool selection |
| MSG-04 | Compose GSM text, Czech diacritics, emoji and a long message | Unicode/segment implications and estimated cost update accurately; no unsupported fixed 160-character promise |
| MSG-05 | Switch SMS ↔ internal note with drafts present | Separate drafts and clear mode; internal note never goes to provider; blocked SMS still permits an authorised internal note |
| MSG-06 | Simulate accepted/queued/sending/sent/delivered, then failed/undelivered/unknown | Correct delivery language; accepted or sent is not Delivered; SMS has no invented read receipt |
| MSG-07 | Double-click Send; time out after accepted send; receive duplicate/out-of-order callbacks | One send operation/message; unknown delivery is reconciled, not blindly resent; old status cannot regress final state |
| MSG-08 | Rate limit, exhaust budget, fail routing, disconnect network | Preserve draft and give useful next action; pause/limits apply to agents and humans consistently |
| MSG-09 | Attempt media attachment or unsupported rich content | Show real SMS/MMS capability; plain SMS cannot silently send attachments; MMS requires an explicitly supported extension |
| MSG-10 | Navigate/reload/switch team during a draft or incoming event | Draft and message scope remain correct; no cross-team content flash, misrouted send or stale sender selection |

Message status and per-message settings follow
[Messages](https://www.twilio.com/docs/messaging/api/message-resource).
Reuse the existing claim/send-fence model described in
[Clients Meta channels](../standards/clients-meta-channels.md), rather than adding
a second conversation store.

### J13 — Agent replies, human takeover and consent

Start an agent-owned SMS conversation with a pending reply, then apply THREADS
opt-out and human takeover variants.

| ID | Actions | Expected result |
| --- | --- | --- |
| RESP-01 | Trigger a mock agent reply | Responsible agent and actual sender number are visible; no verification files, credentials or unrelated team context are supplied |
| RESP-02 | Human takes over while agent is preparing/sending a response | Existing claim/fence semantics prevent a second send; show whether a provider-accepted message can still be stopped |
| RESP-03 | Resume agent responsibility explicitly | New authority is clear; old unsent draft is not automatically delivered |
| RESP-04 | Receive structured provider opt-out/opt-in/help events | Apply the correct suppression/response state once; no duplicate automated opt-out response; opt-in does not erase unrelated consent restrictions |
| RESP-05 | Attempt send as agent and as human after opt-out | Both blocked by applicable suppression; takeover cannot bypass it; note remains available |
| RESP-06 | Use non-English, slang and misspelled natural-language objections | Script model decisions at the inference boundary; no string/keyword heuristic in UI/domain code; recognised objection stops pending send |
| RESP-07 | Consent absent or changed between draft and dispatch | Relevant use-case/consent restriction shown and enforced; receiving a message is not blanket marketing consent |
| RESP-08 | Attempt to inspect provider-wide blocked-number list | No invented list/export/unblock control; distinguish Nessie consent records from provider suppression whose full list is unavailable |

Provider signals are described in
[Advanced Opt-Out](https://www.twilio.com/docs/messaging/tutorials/advanced-opt-out).
Natural-language handling follows [agent voice](../standards/agent-voice.md).

### J14 — Maintain, pause and retire a number

Start with an active number with conversation history, pending work and renewal.

| ID | Actions | Expected result |
| --- | --- | --- |
| LIFE-01 | Pause all outgoing SMS, then pause only agent replies | Different effects and labels; explain continuing rental/inbound handling; no silent number release |
| LIFE-02 | Resume after provider restriction or approval expiry | Resume cannot bypass unresolved provider/registration/consent gates |
| LIFE-03 | Replace expiring evidence and follow review/update | Existing approval/history remains traceable; show exactly which numbers need action and actual service impact |
| LIFE-04 | Release a purchased number; cancel confirmation, then confirm | Number and loss of use/ongoing rental implications are clear; release occurs once; sending/agent binding stop without deleting prior conversations |
| LIFE-05 | Release times out or provider already released it | Reconcile before retry; no false Active state or second release operation |
| LIFE-06 | Receive a previously seen callback and a delayed first callback after release/reallocation | Preserve historical team attribution using immutable provider routing/ownership evidence; resolving the current allocation when the callback arrives is insufficient. Do not expose past messages to a later team or newly acquired number owner |
| LIFE-07 | Archive business after dependencies are cleared | Archive succeeds under retention policy; historical business attribution is retained without making its files globally available |

### J15 — Scope, permissions and failure recovery everywhere

Apply these cases to every business, number, application, document and
conversation screen; combine with J01–J14 rather than testing a separate UI.

| ID | Actions | Expected result |
| --- | --- | --- |
| ACCESS-01 | Repeat org operations as owner/admin; repeat as ordinary member | Owner/admin have equal org management rights; ordinary member cannot gain them by knowing a URL |
| ACCESS-02 | Switch between Sales UK, Support CZ and ORG-OTHER | Org allocation stays correctly scoped; team content and agent pickers never cross team/org boundaries, including for org admins |
| ACCESS-03 | Revoke access during upload, review, purchase confirmation and send | Next authoritative response clears/protects data and blocks write; expired session returns through normal login without duplicating the operation |
| ACCESS-04 | Deep-link to inaccessible/deleted record; forge target IDs in mock contract | Safe error and navigation recovery; no disclosure through labels, totals, file URLs or cached responses |
| ACCESS-05 | Disconnect during each mutating operation and restore connection | Preserve confirmed data; reconcile ambiguous writes; never treat every retry as a fresh purchase/submission/send |
| ACCESS-06 | Inject slow/loading/empty/404/409/429/5xx for lists and details | Distinct loading, no data, no matches, no access and error states; clear retry action without layout collapse |
| ACCESS-07 | Open two orgs/teams in separate browser contexts | Drafts, request scope and event subscriptions remain independent; cached response from one cannot populate the other |
| ACCESS-08 | As a current org admin, allocate to an active team the admin does not belong to; then delete or disable that team in UOA | Fresh UOA org-management authority and exact live target-team binding decide allocation. No team membership is silently granted; a stale local binding cannot authorize a deleted/disabled target |
| ACCESS-09 | Leave a local admin role intact after UOA demotion; make the live hierarchy/role read unavailable | Bound organisations refuse stale authority and report retryable unavailability. Only an unbound installation uses its own local membership authority |

UI permission fixtures are not a substitute for server access tests.

### J16 — Accessibility, responsive layout and product comprehension

| ID | Actions | Expected result |
| --- | --- | --- |
| UX-01 | Run core journeys at 1280 px and 390 px; check 320 px and 820 px boundaries | No clipped fields, offscreen actions or horizontal page overflow; lists remain useful, touch targets at least 44 px |
| UX-02 | Keyboard-only country search, wizard, upload, dialogs and inbox | Logical focus order, labelled fields, visible focus, working Escape/Back and restored focus; no trapped or unreachable controls |
| UX-03 | Inspect error/status announcements with accessibility tree | Status isn't colour-only; upload/review/errors announced appropriately; controls have meaningful names and descriptions |
| UX-04 | Repeat long labels/names, long rejection reasons, 200% zoom, light/dark and supported locales | Layout and copy remain intelligible; dates/currency/phone formatting correct; at minimum Czech and German are explicitly walked |
| UX-05 | Open Help, inspect field explanation, then return | Contextual country/rule information without losing form state; no nested overlays or technical SID jargon in the main flow |
| UX-06 | Ask a reviewer to identify business, country, owner team, agent, next action and send readiness from each relevant screen | Answers are visible without interpreting an opaque single status or navigating through unrelated sections |
| UX-07 | Ask whether UK approval permits Czech purchase, and whether foreign inbound permits replying | Reviewer can explain the separate application and outbound gates from the interface alone |
| UX-08 | Run existing inbox types and normal organisation/team navigation after SMS integration | No regression, extra setup step or mock controls in unrelated flows |

### J17. External identity verification and returning to Nessie

This step is conditional on an authorised provider capability, not required for
every country. A Console QR does not establish a public QR API. See the
[verified boundary](clients-sms-provider-contract.md#external-verification-and-qr-handoff).

| Case | Starting state and actions | Expected result |
| --- | --- | --- |
| HANDOFF-01 | Provider supplies an authorised hosted link and QR | Explain the required original evidence, scanning or same-device opening, provider instructions/consent, and returning to Nessie; link and QR target the same inquiry |
| HANDOFF-02 | Open the handoff on another device; leave the Admin page | Application remains saved; provider completion is read on return, with no inference from closing the external page |
| HANDOFF-03 | Verification link expires before completion | Remove expired link and QR; explain expiry; offer a fresh inquiry; old inquiry is refused |
| HANDOFF-04 | Provider fails, user cancels, or generation fails | Preserve application and evidence selections; show reason and retry where supported; do not approve the application |
| HANDOFF-05 | Identity succeeds, number application is still pending | Distinct Verified and Submitted/Under review states; no number purchase until the applicable approval is ready |
| HANDOFF-06 | Provider supports only embedded or manual verification | Use the supported method; never fabricate a QR, hosted URL or generic identity endpoint |
| HANDOFF-07 | No separate identity check is required | Omit the step from the wizard; stale direct-step links return to requirements and request no camera/ID |
| HANDOFF-08 | Attempt to view another organisation's inquiry or reuse a consumed inquiry | Deny access; no identity evidence, tokens or signed links in logs; production adapter authorisation tested separately |

The review's `identity-demo` is explicitly synthetic. Its QR opens a local mock
page that collects no personal data or camera evidence. The 15-minute lifetime
is a mock scenario, not a claimed Twilio mobile-regulatory lifetime. Live
HANDOFF-01/02/06/08 remain blocked on provider-program entitlement and a confirmed
adapter contract; passing the mock cannot unblock them.

## 6. Twilio and Nessie settings coverage inventory

This inventory prevents “all settings” from becoming a set of misleading
per-number toggles. Each row must be represented by a usable setting, a clear
read-only/manual status, a Nessie-managed invariant or an explicit scope decision.
During implementation, enumerate the actual supported provider fields and link
each to its UI control and SET case. Recheck provider contracts at that point.

| Area | Scope / handling | Evaluation |
| --- | --- | --- |
| Number identity and lifecycle | Phone number; name/description in Nessie, provider-friendly name where appropriate, country/type/capability read-only, acquisition/release explicit | BUY, NUM, LIFE |
| Primary operator and secondary customer compliance profiles | Operator prerequisite separated from customer legal-business onboarding; approvals remain distinct from country bundles | PROFILE-01–06, APP |
| Business/end user, addresses, evidence, regulation, bundle assignment and validity | Organisation legal business/application; dynamic forms, document alternatives, evaluation/submission/status/update | BIZ, ELIG, WIZ, DOC, APP |
| Sender pool and Messaging Service membership | Shared service; show effective membership, affected authorised numbers and assignment errors | SET-01–03, SET-05 |
| Sender selection, sticky sender and geographic matching | Shared service controls where supported; cannot silently defeat the promised agent/local-number sender | SET-02–03, MSG-03 |
| Smart encoding and message validity/queue lifetime | Service defaults and any supported per-message override; indicate scope, validation and content/cost effect | SET-02, MSG-04, MSG-08 |
| Inbound handler, fallback handler, callbacks and number-level override | Nessie-managed routing; show health/readiness and recoverable errors; do not offer arbitrary webhooks that break Clients delivery | SET-05, MSG-01, MSG-07 |
| International destination allowlist | Nessie policy; separate from Twilio account permissions and recipient consent | INT-01–08 |
| Twilio SMS geo permissions | Account/Console operation, no public API mutation; record manual action and freshness without pretending a Nessie toggle changed Twilio | SET-04, INT-03 |
| Advanced Opt-Out configuration and response languages | Messaging Service/Console operation; provider status and manual setup, separate from Nessie's consent records | SET-04, RESP-04–08 |
| Country/carrier/use-case sender registration | Separate application/status with country-specific requirements; not inferred from regulatory bundle approval | BUY-07, INT-03, APP error patterns |
| Agent responsibility and automatic replies | Team-owned number binding; humans/agents remain subject to common send gates | AGENT, RESP |
| Message budgets, rate limits and outbound pause | Nessie operational policy with stated scope; provider billing/rental separately visible | MSG-08, LIFE-01 |
| Pricing, rental, usage estimates, provider funding/restrictions | Number and account data, distinct from Nessie's own charges; no invented balance or final delivery cost | BUY-03–06, SET-06 |
| Message content/address retention or redaction | Provider message/request scope where supported, separate from Nessie conversation retention; no false per-number privacy switch | SET-01–02, DOC-07, LIFE-06 |
| MMS conversion/media, link shortening/tracking and optional messaging features | Expose only after explicit support and account capability are established; current sender journey is SMS mobile | SET-07, MSG-09 |
| A2P 10DLC, toll-free verification, short codes and alphanumeric IDs | Additional sender-specific workflows; no silent fallback from mobile. US local inventory must not be mislabeled as Twilio mobile inventory | ELIG-07, SET-07; separate extension decision |
| Porting/hosted numbers or attaching an existing Twilio-owned number | Distinct acquisition paths, if included later; verify ownership/capability/current bindings and approval; cannot masquerade as Buy mobile number | Scope decision before extension |
| Twilio account credentials, webhook signatures and infrastructure settings | Service/operator responsibilities; never expose secrets or offer fake credential edits in ordinary number settings | DOC-07, RESP-01, SET-06 |
| Deprecated/reserved fields and unrelated Voice/Verify/Flex settings | No placeholder controls. SMS/mobile scope does not imply implementing Twilio's entire product catalogue | SET-07 |

API-backed shared features are documented in
[Messaging Services](https://www.twilio.com/docs/messaging/api/service-resource);
deprecated/reserved fields do not establish a supported UI capability.
[Geo permissions](https://www.twilio.com/docs/messaging/guides/sms-geo-permissions)
are Console-only changes. Twilio also documents
[Advanced Opt-Out Console management](https://help.twilio.com/articles/360034798533-Getting-Started-with-Advanced-Opt-Out-for-Messaging-Services)
without a management API. Manual completion needs its actual evidence or a
clearly labelled unverified state, not an invented status endpoint.
Additional sender workflows have their own contracts:
[A2P 10DLC](https://www.twilio.com/docs/messaging/compliance/a2p-10dlc)
and [toll-free onboarding](https://www.twilio.com/docs/messaging/compliance/toll-free/api-onboarding).

## 7. End-to-end review scripts

Run these continuous journeys in addition to isolated fault cases. Do not seed
the final screen halfway through a journey and count it as end-to-end.

| Script | Starting point → user actions → outcome | Cases |
| --- | --- | --- |
| E2E-01 First UK number | Empty organisation → Add number → UK → enter UK Ltd in the dynamic application → submit → provider approval → select/confirm mobile number → name Sales and allocate Sales UK → team assigns agent → domestic inbound and reply in Clients | NAV, BIZ-01–03, WIZ-01–04, DOC-01, APP-01–03/07, BUY-01/03/08, NUM-03, AGENT-01, MSG-01/06 |
| E2E-02 Second business | Same organisation → Add number → Czechia → create Czech s.r.o. within the application → buy Support number → allocate Support CZ → assign its agent → verify Sales UK's messages remain invisible | BIZ-01/05, ELIG, DOC, APP, BUY, NUM, AGENT-03, ACCESS-02 |
| E2E-03 UK business expands abroad | Approved UK mobile bundle → choose Czech mobile → reuse allowed documents → supply missing authority evidence → new Czech review → purchase after approval | ELIG-02, WIZ-02–05, DOC-02, APP-01–07, BUY |
| E2E-04 Germany needs more evidence | UK-only pack → Add number → Germany explanation → application → save/leave → supply qualifying German evidence → rejection/correction → approval | ELIG-03–04, WIZ-04, DOC-05, APP-05/07 |
| E2E-05 Another UK number | Add number → UK → confirm the business with valid UK approval → choose second UK mobile → quote/confirm → allocate → team assigns agent | ELIG-01, APP-07, BUY, AGENT-07 |
| E2E-06 Review survives interruption | Upload interrupted → retry → save → reload → submit → leave → missed callback → refresh → correction/resubmit → approval | DOC-04, WIZ-04/07, APP-02–05/09 |
| E2E-07 Purchase outcome unknown | Confirm → mock accepts but response times out → reload → reconcile owned number → finish routing/registration → ready | BUY-05/07, SET-05 |
| E2E-08 International conversation | UK mobile → enable product destination → provider manual permission pending → verified ready → send Czech recipient → foreign inbound → disable destination → reply blocked | SET-04, INT-01–07, MSG-01/06 |
| E2E-09 Agent to human and opt-out | Agent prepares reply → human takeover → one send → provider opt-out → both senders blocked → internal note → explicit valid opt-in/resume | RESP-01–07, MSG-05/07 |
| E2E-10 Reallocate and retire | Active Sales number → change team with impact acknowledgement → old agent stops/history stays scoped → new team assigns agent → pause → release with ambiguous response → reconcile | NUM-04, AGENT-04, LIFE-01/04–06, ACCESS-02 |

## 8. Coverage and decisions still needed

| Accepted requirement | Proof |
| --- | --- |
| Existing Clients channels, SMS third inbox type, no extra section linking | NAV-01/05/06, MSG-01, UX-08 |
| Organisation owns businesses/numbers; team assigns agent | BIZ, NUM-03/08, AGENT, ACCESS |
| Multiple legal entities inside one organisation | BIZ-01/05/07, E2E-02 |
| Platform operator identity versus customer businesses | PROFILE-01–06 |
| Number name and description | BUY-08, NUM-02 |
| Country-aware mobile acquisition with dynamic documents and review | ELIG, WIZ, DOC, APP, BUY |
| Existing documents versus applicable approval clearly distinguished | ELIG-01–05/08, APP-07, UX-07, E2E-03/05 |
| International sending and foreign inbound | INT, E2E-08 |
| Relevant Twilio settings, including manual steps | SET and every row of section 6 |
| Real Admin with mock data; repeatable UI review | Section 2, J16, section 9 |

Decisions to settle while implementing the real screens, without inventing them
in the mock UI:

1. Provider account/subaccount and payer topology; this determines shared setting
   scope, cloning eligibility and who can complete Console-only operations.
2. Exact existing role permission mapped to team number management; test owner,
   admin, permitted team manager and ordinary member explicitly.
3. Inbound handling when a number is unassigned and transfer/reallocation policy.
   Baseline: no sending under revoked bindings and no historical conversation
   transfer across teams. If a safe transfer flow is not implemented, block it
   with a clear reason rather than silently moving data.
4. Initial live countries and supported destination/use-case combinations.
   Country fixtures demonstrate rules; they are not a promise of inventory.
5. Whether existing-number attachment, porting, MMS and non-mobile senders are
   included in a later extension. They are not implicit mobile fallbacks.
6. Retention, lawful document deletion and who receives application/action-needed
   notifications. Preserve application history until the chosen policy permits
   deletion; don't add unsolicited channels of notification to the UI.

An unresolved decision is recorded as BLOCKED for affected cases, with an owner
and reason. It is not marked PASS or silently removed from the evaluation.

## 9. Running and recording the evaluation

Follow [testing](../standards/testing.md#browser-usability-evaluations),
[navigation](../navigation/overview.md),
[design system](../standards/design-system.md),
[organisation administration](../standards/organization-administration.md) and
[team boundaries](../standards/team-model.md#the-team-is-the-data-boundary).
Use the real Admin mock-boundary pattern already used by
[client import](client-import-e2e.md); do not copy a whole application shell.

The runner is `pnpm --filter @nessie/admin test:e2e:clients-sms`, against
`pnpm --filter @nessie/admin dev:sms-review`. See
[browser suites](browser-suites.md) and the
[provider contract](clients-sms-provider-contract.md#running-the-review) for
activation, fixed ports and durable artifact paths. The runner uses headless
Playwright against the actual Admin routes and stateful HTTP mocks. Starting the
preview verifies both API health and the Vite-served Admin. It begins with the
Admin-row, Clients-doorway and unconfigured-server cases of the
[surface inventory](#surfaces-doorways-and-the-unconfigured-server--11-october-2026);
`--availability-only` runs just those.

For each case record:

| Field | Required evidence |
| --- | --- |
| Case / script | Stable ID; exact revision and actual registered route |
| Fixture | Organisation, team, role, state, rules snapshot/date and mock clock |
| Actions | Actual clicks/typing/navigation, not a description of intended code |
| Outcome | NOT RUN, PASS, FAIL, BLOCKED or justified N/A |
| Visual evidence | Desktop/phone screenshot of the decisive state; inspected for clipping, meaning and incorrect scope |
| Behaviour evidence | Request body/count and resulting state; zero forbidden requests; reload persistence; trace for timing/race failures |
| Failure | Expected versus observed, reproducible steps, defect link and retest result |
| Provider boundary | Mocked only; separately list any later live verification without implying it happened in this UI run |

Suggested evidence names: case ID, fixture variant, viewport and state. Redact
sensitive-looking sample documents from broad reports even though synthetic.
The run summary lists every case, including not run and blocked cases, and links
the ten continuous journey traces. Old standalone-preview screenshots or passes
are not evidence for these real application screens.

Completion of the UI phase requires all applicable cases and E2E scripts to pass,
every settings row to have an explicit disposition, permission/no-leak assertions
to hold, screenshots to be inspected and existing inbox regression checks to
pass. The review record must still state that provider operations were mocked.
Production enablement requires separate real API, authorisation, signed webhook,
deduplication, delivery, billing and regulatory-account verification.

## Number acquisition modal

Add number opens the shared Dialog over Phone numbers at `/admin/phone-numbers/new`. Each step replaces the previous screen: country, the business only when there is a choice, then the required application or number selection. Back / Next preserve selections; Back from the application saves partial details and document assignments. An existing approval skips application screens. The application detail reuses the same forms. Closing returns to Phone numbers. Country, application and current step survive a reload in the route query. This presentation is a Nessie UX choice; the underlying country/type/end-user requirements and approval gate still follow the Twilio sources above. The decisions the flow makes for the person are listed under [the seamless Add number flow](#seamless-add-number--11-october-2026).

## Production UI wiring checkpoint — 8 October 2026

The admin now consumes the shared SMS schemas. Final quote amounts stay decimal
strings through formatting; country labels come from the user's locale. Purchase
requires a current quote and renewed consent after a changed or expired quote.
Only the Mobile/SMS inventory is accepted. No provider-cost or margin fields are
part of the customer contract. Sample prices and sample actions remain confined
to the explicit review mode.

Applications render the provider's actual document types and per-type attributes,
including same-business address selection. Number settings expose setup and
operation reconciliation. The focused actual-API browser check passed at
`6bcea671a`; its precise coverage is in the review record. Live acquisition still
requires the missing UOA quote authority. Mock results do not certify backend behavior.

The Teams doorway is available to selected-team members. Without organisation
management, the list contains only the selected team and its detail exposes only
Phone numbers. Number reads are team scoped; assigning an agent additionally
requires the backend's current team-management entitlement. This grants no
access to general team settings, organisation inventory or legal evidence.

Country selection now loads the mobile-country catalogue first and verifies only
the selected country's live requirements before enabling Next. A failed or
unknown requirements read cannot start the application. This avoids blocking the
selector on regulatory requests for every country.

The submission review confirms the application contact email required by Twilio
Bundle creation. It starts from the business contact explicitly provided in the
application, never the SSO profile, and is editable before submission. The
submission carries a stable request key so a retry of the same reviewed data
does not create another application at the provider.

Expired approvals remain read-only. The UI explicitly identifies the unsupported
renewal step and offers a provider status refresh; it never calls an expired
approval pending or presents a form the API cannot save. Automated renewal and
bundle replacement remain outside the currently verified provider capability.

`test:e2e:clients-sms-production` exercises ordinary Vite rendering against the
actual authenticated API fixture (`api/test/sms-api-fixture.ts --serve`). It
requires matching fixed worktree ports, `NESSIE_ADMIN_ORIGIN` set to the exact
loopback Admin URL, and no `VITE_SMS_UI_REVIEW` flag. Send `close` on fixture stdin
to stop it and remove its isolated data through its scoped cleanup. Ephemeral
fixture tokens are read from an external local metadata file, never printed or
committed. Browser responses are not intercepted; only the server-side Twilio
transport is simulated. Its result records are distinct from the mock evaluation.
The actual-API browser script covers synthetic document bytes and address
creation, saved contact email, submission through the provider adapter, reload,
and the selected-team agent save. The fixture has no UOA SMS machine authority,
so that save must be refused with `PREPAID_UNAVAILABLE` before anything is
written, and say so; the accepted assignment is the mock journey's J09. A
separate member session must remain read-only and unable to read organisation
evidence. These are runnable cases;
only the review record's explicit passes establish their execution status.

After an isolated recovery-control change, `test:e2e:clients-sms --recovery-only`
runs just the durable interrupted-submission and routing-resume browser cases.
Its result is one focused group and must not be reported as the full suite.

## Prepaid billing extension

The request to add pricing and prepaid text costs to UOA supersedes the earlier
deferral of payment collection. These are acceptance cases, not a report of
passing tests. The existing Admin wizard, number details, team assignment, and
Clients composer remain the owning screens. Credits, top-ups, subscriptions,
settlement and final prices remain UOA-owned.

| ID | Journey or failure | Required result |
| --- | --- | --- |
| PAY-01 | Select a mobile number and accept the displayed monthly price | Save one exact number operation and show its payment step; no provider purchase before paid proof |
| PAY-02 | Close checkout unpaid; reload the wizard | The same operation and reusable payment page remain available; no new subscription or number request |
| PAY-03 | Return from checkout without a confirmed payment | Explain processing or unpaid status; never show success from the return URL alone |
| PAY-04 | Receive delayed payment confirmation | While the payment screen is showing, its status is checked every four seconds (a hidden tab is not polled); once UOA confirms payment the number is added without another press, exactly once. A failed completion leaves Finish adding number as the retry; there is no "I've already paid" |
| PAY-05 | Continue after payment; double-click or retry | Buy the exact accepted number at most once and attach its provider identity to that paid resource |
| PAY-06 | Price display expires after payment | Honour the frozen accepted terms; do not request payment again or silently change the price |
| PAY-07 | Number becomes unavailable after payment | Explain cancellation/refund recovery; never substitute another number without a new choice |
| PAY-08 | Payment page cannot open in a native shell | Use the existing translated hosted-payment error and preserve the saved operation |
| PAY-09 | Payment succeeds, then provider response is lost | Preserve uncertain acquisition; reconcile exact number and operation marker before another side effect |
| PAY-10 | Provider release succeeds while billing is unavailable | Released number detail still shows cancellation recovery; no hidden continuing subscription |
| PAY-11 | Pause sending on an owned number | Explain that the recurring number charge continues until verified release/cancellation |
| PAY-12 | Final quote has private fields, another organisation, country, number or quote ID | Refuse it; no private cost, markup, tariff, FX or machine dispatch token reaches the browser |
| PAY-13 | Switch organisation/team or sign out during checkout/status read | Retire the old presentation and callbacks; never apply an old response to the new selection |
| PAY-14 | Cancel an unpaid or processing number request; reload while cancellation is pending | Preserve the saved request and show cancellation status; hide payment and new-number selection until UOA confirms the resource ended |
| PAY-15 | A saved number request exists before billing initiation completed | Continue the same operation explicitly; do not infer absence from an arbitrary HTTP 404 or create a replacement request |
| PAY-16 | Open Numbers after a number request was cancelled or its purchase failed before acquisition | The number is not listed: it was never acquired; its record stays for recovery (`smsNumberListed`). An unsettled outcome stays listed |
| PRE-01 | Send a short text with available prepaid credit | Reserve before provider dispatch, settle from independently verified provider evidence |
| PRE-02 | Send with insufficient credit | Explain that credit is needed; no provider send, no hidden overdraft |
| PRE-03 | Send a long, Unicode, emoji or Smart Encoding message | Use the actual encoding/segment rules for reservation; explain that multiple segments are charged |
| PRE-04 | Simultaneous SMS and AI usage share the same credit account | Combined holds cannot exceed the same available credit; no separate SMS balance |
| PRE-05 | Retry after a timeout or lose the single-winner claim response | Recover the saved dispatch; never send or deduct twice |
| PRE-06 | Provider price is delayed, failed delivery still has a charge, or a no-delivery-report route is priced | Hold/reconcile until verified evidence; do not assume failed means free or wait for an impossible delivery callback |
| PRE-07 | Enable an agent's automatic replies | Disclose prepaid charging beside the existing control; use a revocable, exact team/number delegation |
| PRE-08 | Revoke a user, change agent, reallocate number or disable automation | New automated sends lose authority; existing receipts retain their historical allocation |
| PRE-09 | Receive SMS while incoming funding is exhausted | Keep the message and history; show funding/recovery accurately without pretending webhook rejection prevents provider cost |
| PRE-10 | Receive a late duplicate event after reallocation | Deduplicate and settle against the captured former allocation; do not charge the new team |
| PRE-11 | Provider price/fee evidence or currency policy is missing/stale | Explain unavailable pricing, refuse new paid dispatch and retain outstanding reconciliation |
| PRE-12 | Set aside additional incoming credits and lose the response | Retry the same request key; reserve the addition once, preserve the input on refusal, and offer the existing billing doorway for a typed credit shortage |
| PRE-13 | Fund incoming texts without changing the assigned agent | Add to incoming funding only; agent authorization is granted through the existing assignment control |
| PRE-14 | An operator resolves an incoming collection issue | An explicit Check status request reconciles saved receipts and refreshes the displayed result; an ordinary GET does not collect charges |

Run payment states at 390 and 1280 CSS pixels with synthetic checkout responses.
Check all seven locales for visible wording and reachable controls. The existing
`admin/e2e/clients-sms/payments.mjs` adds unpaid-return, reload, processing,
explicit paid continuation and single-request assertions to the ordinary Admin
browser suite. Financial concurrency, authority and provider settlement need
separate producer/consumer tests; browser screenshots cannot establish them.

## Surfaces, doorways and the unconfigured server — 11 October 2026

After the Admin redesign the phone-number work looked lost: the menu no longer
named it, and on production the page stopped at a sentence and a Loading line.
This inventory compares every SMS surface as built at `0d0186ecb` (Complete SMS
team doorway) with the base this restore started from (`8e094f94e`, Clients
second pass) and with the restore itself.

| Surface or doorway | At `0d0186ecb` | On `8e094f94e` | After the restore |
| --- | --- | --- | --- |
| Admin menu row **Phone numbers** (owners and admins) | A row of the expanded Organisation group | **Missing from the menu.** The flat content homes of the Admin redesign (`414944b80`, merged in `12eb0a752` and PR #1166) kept only a link row at the foot of Admin › People, under "People and organisation" | Its own Admin row (`phoneNumbers` group), lit on every page beneath `/admin/phone-numbers`; no longer under People |
| Numbers and Applications tabs, `/admin/phone-numbers` | Present | Present, reachable only by that People link or a typed address | Unchanged when the provider is configured |
| Add number wizard, `/admin/phone-numbers/new` (country first, legal business, application evidence, number choice, payment) | Present | Present | Unchanged; never opens on a server without the provider |
| Application detail, `/admin/phone-numbers/applications/:id` | Present | Present | Unchanged |
| Number detail, `/admin/phone-numbers/:id` (name, description, team allocation, destinations, messaging, pause, release) | Present | Present | Unchanged |
| Team › Phone numbers tab, `/admin/teams/:teamId?tab=phoneNumbers` | Present | Present | Unchanged; says only that SMS is not set up when the provider is absent |
| Team number detail, `/admin/teams/:teamId/phone-numbers/:id` (responsible agent, automatic replies, prepaid consent and incoming funding) | Present | Present | Unchanged |
| SMS conversations in the existing Clients inbox, reader and composer | Present | Present | Unchanged |
| Clients › Add channel › SMS card | Did not exist | Added by `0cec6923a`; always linked to Phone numbers | Links only for owners and admins on a configured server; otherwise says SMS is not set up here, or who adds numbers |
| Provider configuration | Five server settings only (`resolveCommsSmsRuntime`); no Admin surface ever existed | Same | Same; the names come from `SMS_PROVIDER_SETTINGS` in `@nessie/schemas`, which the runtime reads |
| Server without the provider | A sentence above a directory read that could only fail, polled every ten seconds | **Broken**: locally "This information could not be loaded. Retry"; on production a Loading line that never settled, most likely because the read waited on the UOA organisation-administration check before it could refuse | One settled state, see below |
| `dev:sms-review` and `test:e2e:clients-sms` | Present | Complete pass on `8e094f94e` | Adds the cases below |

**The unconfigured state.** Every SMS read waits for `GET /api/sms/status`. When
`configured` is false nothing else is requested — no directory, countries or
inventory read, and no polling. Admin › Phone numbers, a cold Add number link,
a number and an application all show one explanation: SMS is not set up on this
Nessie server, whoever runs the server adds it, the five settings by name
(`TWILIO_ACCOUNT_SID`, `TWILIO_API_KEY_SID`, `TWILIO_API_KEY_SECRET`,
`TWILIO_AUTH_TOKEN`, `NESSIE_SMS_PUBLIC_ORIGIN`, never values) for the API and
the worker, and where the step-by-step guide is
([Clients SMS runtime](../deployment/configuration.md#clients-sms-runtime)). It
has no tabs, no Add number and no spinner. A team's Phone numbers tab says only
that SMS is not set up here, without the server settings. The API answers every
SMS administration route with `503 SMS_NOT_CONFIGURED` before the
organisation-administration check, and the status read no longer probes billing
for a provider that is absent. The remedy is an operator's server change, not a
button, so there is no alert to raise and nothing to retry.

| ID | Actions | Expected result |
| --- | --- | --- |
| NAV-01a | Open Admin at 1280 and 390 px as an owner; choose Phone numbers in the menu | The row is in the menu itself and opens Numbers with Add number; a member has no row |
| NAV-07 | Select a team with no channel; Clients inbox → Add channel → SMS | The card's Phone numbers link opens `/admin/phone-numbers` |
| CFG-01 | Server without the provider: open Phone numbers, Add number, a number detail and an application at 1280 and 390 px | One explanation naming the five settings and the guide; no Loading line, tab, wizard or Add number; no horizontal overflow |
| CFG-02 | Same server: a team's Phone numbers tab as owner and as member | One sentence that SMS is not set up here; no server settings |
| CFG-03 | Same server: Clients › Add channel | The SMS card says SMS is not set up here and has no link |
| CFG-04 | Same server: wait past the ten-second directory refresh | Only `/api/sms/status` reached the server |
| CFG-05 | Actual API without the provider (`createSmsApiFixture({ configured: false })`) | Status says `configured: false` to any member; every SMS read and write answers `503 SMS_NOT_CONFIGURED` for owner and member alike, before admission; no provider request |

NAV-01a, NAV-07 and CFG-01 to CFG-04 run first in `test:e2e:clients-sms` (the
mock's `unconfigured` scenario). CFG-05 is `api/test/sms-unconfigured-api.test.ts`.
`test:e2e:clients-sms-unconfigured` repeats CFG-01, CFG-02 and CFG-04 in the
ordinary Vite Admin against the actual API fixture started with
`SMS_API_FIXTURE_UNCONFIGURED=1`; it intercepts nothing.

### Application draft recovery regression

`admin/e2e/clients-sms/draft-hardening.mjs` runs in the existing SMS journey
(including `--recovery-only`) at 390 and 1280 pixels. It holds an accepted
autosave response across closing/reopening the form, edits again, then reloads
while subsequent saves are unavailable. It also queues two distinct evidence
uploads and verifies both selected IDs after reload. Acquisition recovery
keeps uncertain and billing-reconciliation states fenced; only the server's
failed/unacquired pair, recorded after UOA confirms billing ended, releases
the saved purchase attempt. A failed payment URL exposes Choose number only
with fresh ended billing status. All boundaries are synthetic, with no provider
calls or charges.

The metadata recovery cases delay accepted document/address responses, edit their fields while pending
and after reopening, and verify the newer local draft survives reload at phone and desktop widths.
Address replay reuses the original submitted payload and key; a confirmed success or refusal retires
that key before newer fields can create another address. Invalid address input is rejected before
an operation is claimed or the provider is called. Transport ambiguity never retires a held key.

## Seamless Add number — 11 October 2026

The wizard decides everything it can and asks only what a person alone knows.
It is country-generic: every country's fields arrive from the regulations API
as `application.requirements`, and nothing special-cases a country.

- **Country** is a select sorted by the localized country name, with the
  one-line eligibility reason.
- **Business** is asked only when there is a choice (see J03).
- **Requirements** never show a provider requirement name or raw hint for a
  key Nessie knows (`admin/src/facades/sms/requirement-display.ts`); unknown
  keys take a label from the machine key and the provider description as help.
  Every closed value set is a choice (radios up to four, a select beyond).
  `business_identity`, `is_subassigned` and `business_registration_identifier`
  are internal and answered by the server (see the
  [provider contract](clients-sms-provider-contract.md)); the person picks
  "Registered in" beside the registration number. Fields prefill from the
  business and from the latest application of the same business in any
  country (`requirement-prefill.ts`) and stay editable; `comments` is behind
  Add a note. Every supporting-document requirement is its own slot, keyed by
  the provider's `requirement_name` as Twilio's evaluation reports it (the
  Czech regulation's register excerpt, representative's ID and authorisation
  are three slots, never one), and named for what proves it: its accepted type,
  or its types as one choice ("Government-issued ID or Passport"). Evaluation
  issues appear on the field or slot they name; any other issue is listed at
  the top of the step. A ready document of an
  accepted type is used and shown as one row (name · status · Replace), and the
  upload form appears only when nothing matches or after Replace. The only
  ready business address is used without asking. Autosave keeps one status line.
- **Review** is a compact summary, the prefilled contact email, one factual
  sentence (Twilio reviews it; the decision appears here and in Applications)
  and Submit application.
- **Pending** applications refresh from the provider once a minute while open,
  and the worker's review sweep checks every one under review every ten
  minutes whether or not anybody has it open;
  an approval inside the wizard moves on to Choose number.
- **Choose number** is a list of tick boxes, each just the number, with the
  first ticked for the person, "Show other numbers" above it on the right (the
  provider offers a different sample on every read; a spinner stands in for
  the list while it reads; ticks survive for numbers still offered, and when
  none are, the first new number is ticked), one monthly final price per
  number, "SMS is charged per message", the first matching ready address, and
  Next. The list is never re-read behind the person's back: only "Show other
  numbers", Refresh prices or a taken number read it again.
- **Name your numbers** lists each ticked number with one optional name
  (placeholder: the number; left empty, the number is its name) and the
  primary button carrying the count and total, "Add 3 numbers · GBP
  3.45/month". It buys the numbers one after another, each with its own
  idempotency key kept in the draft, so a retry replays rather than buys
  twice; a number refused on the way is named in the alert and the others'
  purchases stay. Without quotation the screen says so and offers nothing
  else; an expired or missing price offers Refresh prices first.
- **Payment** for several numbers is one payment row per number, each with
  its own Pay, and one Done once every row has settled (Phone numbers);
  a single number keeps the one payment screen and opens its page.
- **Payment** polls while shown and completes itself once paid (PAY-04).
- **After acquisition** a new number of an organisation with exactly one team
  is assigned to it through the same settings route, then Set up messaging runs
  through the routing route, with a progress line; the buttons remain only as
  retries. With several teams the number page first asks "Which team will use
  this number?". The team's number page offers its only candidate agent
  already chosen; Save is still the person's.
- **A refused action** shows one alert block at the top of the step (or
  beside the control outside the wizard): a translated sentence saying what
  happened and what to do (`smsErrorMessage`, `sms.json` `errors.<CODE>`), the
  server's code under it, scrolled into view and focused. A refusal from
  UnlikeOtherAI billing keeps UOA's own `BILLING_SMS_*` code
  (`uoaBillingRefusal`), so the sentence says why, not only that billing
  refused.
- **One press moves on.** Next, Back and Change move the wizard on the press:
  the step and application asked for are held until the address catches up
  (a router transition a busy page can hold back), and a step whose data is
  still on its way, such as a new application the directory has not read
  yet, shows a spinner instead of falling back to the first step.
- No SMS screen asks anyone to paste a command, SID, URL or key; the
  unconfigured state names server settings without inputs.
- Customer-facing copy says "the phone-number provider" and "the provider
  review", never "Twilio"; only operator-only guidance (Console settings,
  account permissions, the unconfigured server's settings and an operator's
  expired approval) names Twilio. A value list a provider description states is
  the choice and never repeats as its hint.
- **Official registers** check the registration number quietly once typing
  pauses, when the registered country has one Nessie reads (Czechia: ARES;
  United Kingdom: Companies House, with its key set). A spinner sits beside
  the number while the check runs; a match shows a green tick, fills the legal
  name and the type of business (when the application asks it) and opens the
  new-address form with the registered office and its country, all still
  editable. Without a match a new address starts in the registered country. No match, another country, an unset key or a failure show nothing
  at all: no message, no button, no retry.

| ID | Actions | Expected result |
| --- | --- | --- |
| SEAM-01 | Add number with one business, then with several | One business skips the business step and shows Applying as · Change; several show one chooser with the approved business chosen and no confirmation |
| SEAM-02 | Open a GB application for a new business | No registration authority, classification, sub-assignment or "Comments (Optional)" field; Registered in is asked; no provider hint, requirement name or "Add a new" wording |
| SEAM-03 | Open a draft whose business already holds ready evidence | Every document requirement shows its document as one row with Replace and no upload form; the selection autosaves |
| SEAM-04 | Open a country with an unknown closed field and an unknown text field | Radios (or the shared dropdown on a narrow screen) for the closed field, a machine-key label and the provider hint for the text field |
| SEAM-05 | Open Choose number, then Next | First number ticked, no name field, "Show other numbers" above the list, one monthly price and Next; then one optional name per ticked number and the priced primary button with the count, no consent checkbox and no description |
| SEAM-11 | Tick two numbers and buy them | Two purchases and two payment rows, one Done once both have settled; Done opens Phone numbers |
| SEAM-06 | Pay on another device while the payment screen is open | Processing and confirmation appear by themselves; the number is added once and its page opens |
| SEAM-07 | Acquire with one team, then with two | One team: assigned and set up once each, automatically. Two: "Which team will use this number?" first, then automatic setup |
| SEAM-08 | Every SMS route at 390, 800 and 1280 px | No horizontal page overflow |
| SEAM-09 | Registered in Czechia, type a number the register does not know, then IČO 00006947 | Nothing beside the unknown number; for the known one a tick, the legal name "Ministerstvo financí" and the business address form showing "Letenská 525/15", "118 00" |
| SEAM-10 | Choose a number that is taken before Add number is pressed | A full-width alert at the top of the step, in view and focused: "That number has just been taken. Choose another one." with "Code: NUMBER_UNAVAILABLE"; the list is read again without it |

`admin/e2e/clients-sms/wizard.mjs` (SEAM-01 to SEAM-05, SEAM-07 for two teams, SEAM-09, SEAM-10),
`payments.mjs` (SEAM-06, SEAM-07 for one team and the preselected agent, SEAM-11) and the
J16 loop in `run.mjs` (SEAM-08) run these in `test:e2e:clients-sms`, with the
mock's realistic GB, CZ and DE metadata in `requirements.mjs`.

## Cancel an application and start again

An application's page (Admin › Phone numbers › Applications › the application)
offers Cancel application in its header while no number holds the approval and
nothing is still running on it, and the Applications list offers the same
action in that row's "⋯" menu (`ApplicationRowMenu`), which never opens the row
(`cancelSmsApplication`,
`POST /api/sms/applications/:id/cancel`). What happens at Twilio depends on the
bundle: a draft, rejected or approved bundle is deleted (its end-user and
documents stay reusable in the same account); a bundle under review can be
neither deleted nor withdrawn, so the cancellation is Nessie's alone, the
confirmation says the review will still finish, and its later decision —
callback or refresh — is ignored. An approval that a number uses is refused
with `APPLICATION_IN_USE`. The cancelled application stays in Applications as
Cancelled, read-only, with Start a new application, which opens Add number on a
new application for the same business and country, prefilled from the
cancelled one and using its saved evidence. Only one open application per
business and country is allowed (a partial unique index ignoring cancelled
rows).

| ID | Actions | Expected result |
| --- | --- | --- |
| CANCEL-01 | Open an approved application that a number uses | No Cancel application; a forged request is refused with `APPLICATION_IN_USE` |
| CANCEL-02 | Cancel a draft or rejected application that has a provider bundle | The bundle is deleted once; the application is Cancelled |
| CANCEL-03 | Cancel an application under review | The confirmation says the review cannot be withdrawn; no provider delete; a later refresh or callback leaves it Cancelled |
| CANCEL-04 | Reload the cancelled application, then open Applications | Read-only Cancelled view without step tabs; the list shows Cancelled |
| CANCEL-05 | Start a new application | Add number opens a new application for the same business and country, prefilled, with saved evidence chosen |
| CANCEL-06 | In Applications, open a cancellable row's "⋯" and cancel | The same confirmation; the list stays open and the row shows Cancelled without a menu; an approval a number uses has no "⋯" |

CANCEL-01, -03 (UI part), -04, -05 and -06 run in `test:e2e:clients-sms`
(`admin/e2e/clients-sms/cancellation.mjs`) at 390 and 1280 px; CANCEL-01 to -03
against the actual API are in `api/test/sms-api.test.ts`.
