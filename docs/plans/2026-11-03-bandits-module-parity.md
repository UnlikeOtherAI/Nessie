# Bandits module parity: what a skill covers, what needs building

Proposal, 3 November 2026. Not yet decided. Compares the BANDITS offer
([banditshq.com/en/old-homepage](https://banditshq.com/en/old-homepage), its
fourteen module pages, six service pages, three case studies and the Lasso
product site, all read on 3 November 2026) with this checkout at `e9f8948702`.
Every Nessie fact below was checked against the standards in `docs/standards/`
and the code paths named; nothing was run.

## The answer

Bandits sells fourteen modules, six services and a control panel. Against
them, Nessie splits four ways:

| Verdict | Count | Modules |
| --- | --- | --- |
| Skill plus an Agent Store listing on tools we already have | 5 | Sales Agents, Intelligent Monitoring, Client/Employee Onboarding, Recruitment & Screening, Project Management |
| Mostly skill, blocked on one shared capability | 3 | Scout (needs source sync), Document Creation & Translation (needs DOCX/PDF output), Invoicing & Backoffice (needs an approval step and a Czech ledger) |
| Capability work, no skill can stand in | 3 | Saddle captions, Voice Agents, Hub's run monitoring |
| Not our product; do not chase | 3 + services | Lasso, Sheriff, Video & Image Analysis; audits, workshops, grants, model training, on-prem consulting |

Two framing facts decide the plan:

1. **A Nessie skill is instructions only.** It grants no tool, connector or
   identity ([platform skills](../standards/platform-skills.md)). A Bandits
   "module" is instructions *and* integrations *and* a schedule, so its Nessie
   shape is one **Agent Store listing** (a prepared agent carrying its
   instruction documents, procedures, templates, paused schedules, recommended
   apps and skill policy, [Agent Store](../standards/agent-store.md)) plus the
   skills it reads. One listing per module, installable per team, is the
   packaging. No new catalogue.
2. **Six shared capabilities unlock most of what skills cannot.** In order of
   how much they unlock per unit of work: an admin Runs page, approval and
   wait steps in workflows, Docs page export to DOCX/PDF, file transcription
   through Ledger, knowledge source sync (Drive, SharePoint, SFTP, website),
   and public intake forms that accept files. Everything else is a per-module
   connector or a strategic decision.

## What Bandits is

A Prague consultancy. Modules are customised per client in a discovery, pilot
and retainer cycle (setup fee plus 10,000–100,000 CZK a month per module, by
their own FAQ). Nothing except Lasso is self-serve; "Hub" is their client
control panel. Lasso has been spun out as a SaaS PIM
([productlasso.com](https://productlasso.com), free tier, 149 €/month Pro),
and Sheriff is their own Czech speech-to-text model. So "parity" here means a
Nessie customer can reach the same outcome by installing a listing and
switching skills on, without a Bandits-style integration team.

## Module by module

The "Nessie today" column names the owning surface or standard; "Gap" is what
a customer could not do today; "Verdict" says what closes it.

| Module | Bandits lists | Nessie today | Gap | Verdict |
| --- | --- | --- | --- | --- |
| Scout: knowledge chat | Chat across CRM, ERP, mail, wiki, Drive, databases, web; citations; charts; RBAC; Slack/Teams/web; customer-facing site chat; MCP servers | Docs with semantic search over 30+ formats and OCR ([document extraction](../standards/document-extraction.md)); `kb_*` tools; 43,000-entry MCP catalogue; DeepCRM/HubSpot; dashboards; website chat and Site Agent; team boundary and agent ownership; memories | No ingestion from Drive, SharePoint/OneDrive, SFTP or a crawled site (Drive is stated unimplemented in `docs/google-workspace.md`); answers do not carry a clickable source (the `search.summary` design in `docs/plans/2026-07-06-documents-rag-redesign.md` is unbuilt); no agent reachable from Slack or Teams; SQL only via an MCP server | Skill for the answering discipline now; capability C5 for sync; decision C8 for Slack/Teams |
| Lasso: product data | Supplier PDF/XML/Excel extraction, enrichment with web research and citations, image generation and editing, PIM/DAM, Shopify and feed sync, bulk per-cell runs | `attachment_read`, spreadsheets with twelve `sheet_*` tools, batch jobs ([task sets](../standards/task-sets.md)), `web_search`, browser control | Product schema and catalogue store, per-cell confidence, image generation beyond avatars, PIM and shop connectors, bulk enrichment UI | Out of scope as a product. One bounded skill, "Enrich a supplier sheet", covers small catalogues through batch jobs |
| Saddle: captions | Upload audio or video; transcript in 60+ languages with speakers, confidence and dictionaries; collaborative editor; SRT/VTT/ASS export; Drive/FTP/CMS | 55-second dictation through Ledger's Google Speech route (`api/src/routes/voice.ts`); call transcripts for browser voice; nothing for uploaded files (no ffmpeg, Whisper or SRT code anywhere in `api`, `worker`, `packages`) | File transcription entirely | Capability C4. A skill cannot help until it exists |
| Sheriff: Czech STT model | Own model, < 3 % WER Czech, on-prem, 28 languages | Speech-to-text is a Ledger route | Nothing to build in Nessie; the Czech-quality question is a Ledger route choice | Out of scope |
| Sales Agents | Lead generation, meeting summaries and prep, follow-up mail, CRM updates from calls, quotes and proposals with approval, pipeline reports | DeepCRM and HubSpot tools, Gmail and Calendar tools, Clients inbox with CRM suggestions and next steps, newsletter, DeepWater research, dashboards over HTTPS JSON sources | Lead sourcing (Sales Nerd flow is "nothing built", `docs/plans/2026-10-10-clients-first-run-review.md` §5); meeting recordings (C4); a proposal as a sendable PDF (C3); the pipeline dashboard needs a DeepCRM source recipe | Skills now: meeting prep and follow-up, CRM hygiene, offer drafting as a Docs page, pipeline dashboard recipe. Listing: "Sales assistant" |
| Voice Agents | Inbound and outbound calls, qualification, booking, follow-ups, 20+ languages, emotion, human takeover, transcription and analytics, 100+ concurrent | Twilio telephone runtime implemented but "no live-call verification" (`docs/plans/2026-10-20-agent-telephone-voice.md`); inbound binding, domestic outbound lasting as long as its credits (up to four hours), transfer to a human, guest booking; SMS live; browser voice via Gemini Live | Live proof; caller transcription and recording are absent by design today; outbound call lists; international; analytics | Capability C7 on the existing plan. Skill only after |
| Document Creation & Translation | Proposals, reports, decks from CRM and spreadsheets; templates; glossaries; layout-preserving translation; DOCX, PDF, PPTX, HTML, MD; batch | Markdown and rich-HTML Docs pages with live streaming; XLSX export; reading of DOCX/PDF/PPTX; Clients message translation per contact language | No DOCX, PDF or PPTX output (no generation library in any `package.json`); no document-translation tool or glossary object; no batch | Skill now for Markdown pages and a glossary kept as a Docs page; capability C3 for the file formats |
| Hub: control panel | Live runs with status, restart failed runs, schedules, users and roles, module access, analytics and ROI, audit trail with execution logs, tutorials and support chat | Audit log with hash chain and verify; `/admin/usage`, `/admin/billing`, `/admin/advanced/telemetry`; Automations (triggers, batch jobs, workflows); People, Teams, Access rules, SSO; per-page help rail and the page assistant pilot; thought process per run | The org-wide active-run list and restart have no admin surface although `GET /api/runs/active` and `POST /api/runs/:id/restart` exist (`docs/standards/tech-and-run-budgets.md` line 662); no outcome metric such as time saved; no tutorials | Capability C1 (small). Decision C10 for the outcome metric |
| Intelligent Monitoring | Media and social listening, tenders, competitors, filings; sentiment; alerts under five minutes to Slack, email, API; dashboards; human review before action; 50,000 sources | Scheduled and interval triggers with [rolling status](../standards/rolling-watch-status.md); `web_search` and browser; DeepSignal sibling for tender insights with a Signals page; dashboards; alerts by message, bell, push and email | No feed sources (RSS, news or social APIs); five-minute trigger floor; no Slack or Teams delivery | Skills now: competitor watch, tender watch (DeepSignal), media watch, with a dashboard recipe. Sentiment is model-judged and needs no code |
| Client/Employee Onboarding | Role-specific flows, document collection with OCR validation, progress dashboard, milestone alerts, compliance checks, audit | Boards with columns, ticket types, checklists and [ticket work](../standards/ticket-work.md); email triggers; OCR; approval cards; dashboards over ticket data; audit log; contact forms and website chat | External people cannot upload files into a flow (C6); no wait or approval step in a workflow (C2) | Skill now: "Onboarding board" set up by the Project Manager. Listing: "Onboarding coordinator" |
| Recruitment & Screening | Sourcing from boards and LinkedIn, CV parsing and scoring, candidate mail, interview scheduling, ATS sync, interview transcription, EU AI Act alignment | `attachment_read` for CVs, Gmail and Calendar, boards, email triggers, web search; LinkedIn only as a contact import | ATS connectors (only via the MCP catalogue); job-board sourcing; interview transcription (C4) | Skills now: CV screening against a role brief, hiring pipeline board. Note: automated candidate scoring is a high-risk use under the EU AI Act; the skill must keep a person deciding and the audit log as evidence |
| Invoicing & Backoffice | Invoice extraction and generation, multi-level approvals by amount or department, accounting sync, payment tracking, month-end reports; Pohoda in the Mavedo case | CFO agent ([financial guidance](../standards/financial-guidance.md)); Xero supplier bills with attachments ([Xero](../standards/xero.md)); OCR; one-step approval card; email triggers | Sales invoices; multi-level approval flows (C2); Pohoda, Fakturoid, iDoklad, Abra (zero matches); payment tracking | Skill now: incoming-invoice intake to a Xero draft bill behind an approval card. Capabilities C2 and C9 |
| Project Management | One view over ClickUp, Notion, Slack and CRM; weekly summaries; accountability; context on every task; risk alerts | Boards, epics, iterations; Jira, GitHub, Linear and Trello sources (`packages/board-source-*`); Project Manager and Delivery Manager agents; scheduled triggers; dashboards over ticket data | ClickUp, Asana and Notion sources (C11) | Skills now: weekly status report, risk review on a schedule. Listing: "Project reporter" |
| Video & Image Analysis | Object and action detection, tagging, live CCTV, sports highlights, custom models | Vision on image attachments (six per prompt, 4 MB each); no video processing | Everything beyond tagging a handful of images | Out of scope |
| Services: audit, workshops, grants, model training, private/on-prem AI | Consulting and sovereign hosting (Czech GPUs, TEE, air-gapped) | Self-hosted Compose stack ([deployment](../deployment.md)); Ledger carries inference; local Ollama is owner-host only; no EU or Czech region pin | A sovereign-inference story is a Ledger decision, not Nessie code | Decision C12; the rest is not a product |

## Shared capabilities, ranked

Each one names the home and the doorway rule zero demands.

**C1. Runs page.** Home: Admin › Automations › Runs, reading
`GET /api/runs/active` and its restartable list, with Stop, Pause, Continue and
Restart from the existing routes. Doorways: the overview's attention items and
the agent page status pill. This is recorded debt in
`docs/standards/tech-and-run-budgets.md` and is the whole "running tasks" half
of Bandits' Hub. Small.

**C2. Approval and wait steps in the workflow designer.** `approval`,
`human_input` and `wait` are planned in
`docs/plans/2026-08-12-workflows-first-class.md` §4.1 and confirmed unshipped in
`docs/plans/2026-10-14-trigger-workflow-unification/overview.md`. The approval
step writes the existing card into the thread the run came from
([approval gating](../approval-gating-spec.md)); nothing new is listed
anywhere. Unlocks invoice approval chains, onboarding compliance checks and
monitoring with review before action. Medium.

**C3. Docs page export to DOCX and PDF.** One renderer in `packages/knowledge`
from the page's HTML, reachable from the page's menu and from a `kb_export`
tool, with the file entering through `FileService` ([file storage](../standards/file-storage.md)).
PPTX later, only if asked. Unlocks proposals, reports, translated deliverables
and the invoice as a file. Medium.

**C4. File transcription.** A worker job that sends an uploaded audio or video
attachment through a Ledger speech route and stores a transcript page with
timestamps and speakers beside the file, plus SRT and VTT export. Home: the
file's viewer in Docs and chat; doorway: a Transcribe action on any audio or
video pill, and `attachment_read` returning the transcript. Unlocks Saddle,
meeting notes from recordings, interview summaries and call analytics.
Long-file transcription is new on the Ledger side too. Medium, two
repositories.

**C5. Knowledge source sync.** A knowledge space bound to Google Drive,
SharePoint or OneDrive, an SFTP folder or a crawled site, re-read on a
schedule by the same extraction path, with the source named on every page.
Google Drive first because the consent surface exists at `/settings/google`.
Unlocks Scout parity and every "chat with our files" pitch. Large; phase per
source.

**C6. Intake forms with files.** Contact forms
([contact forms](../standards/contact-forms.md)) accept attachments, which
enter through uploads and land on the matching ticket or CRM record. Unlocks
document collection in onboarding and recruitment. Small to medium.

**C7. Telephone to live.** Finish the existing plan: a verified live call,
caller transcription with explicit recording consent, and a call list for
outbound campaigns. Large, already planned; this analysis changes nothing in it.

**C8. Agents reachable from Slack and Teams.** Declined in
`docs/plans/2026-05-30-slack-parity-plan.md`. Bandits lists it for Scout and
for alert delivery. Reopen only if customers ask; a Slack alert webhook is a
much smaller first step than a bot.

**C9. Czech accounting connectors.** Pohoda (mServer or XML), Fakturoid and
iDoklad as first-party apps on the Xero pattern (`packages/xero-connect`),
bills first, sales invoices second. Medium each; order by customer demand.

**C10. Outcome metric.** Bandits sells "80 % of processes automated" and the
Lasso ROI calculator. Nessie has no time-saved number. The honest version is
per-listing: each module's listing declares the manual minutes its procedure
replaces, and a report multiplies by completed runs. Needs a decision on
whether an estimate belongs in the product at all.

**C11. More board sources.** ClickUp, Asana and Notion on the
`packages/board-source-*` pattern. Medium each; only on demand.

**C12. Sovereign inference.** Whether Ledger gets an EU or Czech GPU route or
can itself be deployed beside a self-hosted Nessie. Not Nessie code; a
decision for the Ledger roadmap.

## The skills wave

Skills go into `UnlikeOtherAI/nessie-skills` under `/skills`, imported at a
pinned commit, checked and published by a superuser, then switched on per
agent from its Skills tab. Five new categories alongside the existing eight:
Sales and clients; Finance and back office; People and hiring; Knowledge and
monitoring; Projects and delivery. Each skill below names the tools it leans
on; where a tool is missing the skill waits for the capability named.

| Skill | Category | Covers | Leans on | Waits for |
| --- | --- | --- | --- | --- |
| Answer from the team's documents, with sources | Knowledge and monitoring | Scout | `kb_search`, `kb_page_read`, `web_search`; says the page title and section for every claim, and says when nothing was found | Nothing; a clickable citation later via the `search.summary` design |
| Set up a knowledge assistant | Knowledge and monitoring | Scout | Agent Designer verbs, Docs folders, App Store connections, website chat | C5 for synced sources |
| Competitor watch | Knowledge and monitoring | Intelligent Monitoring | scheduled trigger with rolling status, `web_search`, browser, `dashboard_*` | Nothing |
| Tender watch | Knowledge and monitoring | Intelligent Monitoring | DeepSignal, scheduled trigger, Clients tasks | Nothing |
| Media and brand mentions watch | Knowledge and monitoring | Intelligent Monitoring | `web_search`, scheduled trigger, dashboard recipe, email alert | Nothing; Slack delivery is C8 |
| Meeting prep and follow-up | Sales and clients | Sales Agents | `calendar_*`, DeepCRM or HubSpot tools, `gmail_*`, `clients_tasks` | C4 for recordings |
| CRM hygiene after every conversation | Sales and clients | Sales Agents | CRM suggestions, DeepCRM tools, Clients inbox | Nothing |
| Draft an offer | Sales and clients | Sales Agents, Document Creation | `kb_document_compose` from CRM record and price list page; approval card before sending | C3 for a PDF |
| Pipeline dashboard | Sales and clients | Sales Agents, Hub analytics | `dashboard_source_create` on the CRM's HTTPS API, `dashboard_widget_*` | Nothing; needs the DeepCRM endpoint recipe written down |
| Translate a page with the company glossary | Sales and clients | Document Creation & Translation | glossary kept as a Docs page, `kb_page_read`, `kb_document_compose` | C3 for DOCX in and out |
| Incoming invoice intake | Finance and back office | Invoicing & Backoffice | Email received trigger, `attachment_read` with OCR, Xero `bill_draft_create` and `bill_attach`, approval card | C2 for multi-level chains, C9 for Czech ledgers |
| Month-end close checklist | Finance and back office | Invoicing & Backoffice | CFO guidance, Xero `bills_list`, checklists, scheduled trigger | Nothing |
| Onboarding board | People and hiring | Client/Employee Onboarding | Project Manager: board, columns per milestone, ticket types with checklists, email trigger for documents, dashboard over ticket data | C6 for file intake, C2 for compliance gates |
| Screen CVs against a role brief | People and hiring | Recruitment & Screening | `attachment_read`, role brief page, board; person decides, agent proposes | C4 for interview notes; EU AI Act high-risk note in the skill |
| Hiring pipeline board | People and hiring | Recruitment & Screening | Project Manager, `calendar_*` for interviews, `gmail_*` for candidate mail | Nothing |
| Weekly project status report | Projects and delivery | Project Management | scheduled trigger, `ticket_*`, board sources, `kb_document_compose`, channel post | Nothing |
| Project risk review | Projects and delivery | Project Management | interval trigger with rolling status, ticket data, Delivery Manager | Nothing |
| Enrich a supplier sheet | Projects and delivery | Lasso, bounded | batch jobs over a spreadsheet, `sheet_*`, `web_search`, `attachment_read` | Nothing; stops at hundreds of rows |

Agent Store listings, one per module that has a home agent, published at the
global audience after review: Knowledge assistant, Sales assistant, Market
watcher, Onboarding coordinator, Hiring coordinator, Finance intake, Project
reporter. Each carries the skills above as its skill policy and its schedule
paused, as the standard already provides.

**One structural gap stays open.** Skills are platform-wide and superuser-only;
a customer cannot write a skill of their own. Bandits' whole model is
per-client customisation. Today that customisation lives in the agent's own
documents (`AGENTS.md`, `personality.md`, procedures and templates,
[agent documents](../standards/agent-documents.md)) and in Docs pages the
skills point at (glossary, brand rules, price list). That is enough for the
wave above. Whether organisations should author skills in their own catalogue
is a separate decision, not needed for parity.

## Order of work

| Phase | Work | Why this order |
| --- | --- | --- |
| 1 | The skills wave and the seven listings; C1 Runs page | Cheapest coverage: eleven of eighteen skills wait for nothing; the Runs page is recorded debt and the visible half of Hub |
| 2 | C2 approval and wait steps; C3 Docs export; C6 intake files | Each unlocks two or more modules and the skills already written start producing files and gated flows |
| 3 | C4 transcription; C5 Drive sync first, then SharePoint and SFTP; C9 one Czech ledger | The large connectors, ordered by how many pitches they unblock: transcription feeds four modules, Drive feeds Scout |
| 4 | C7 telephone live; C11 board sources; C8, C10, C12 as decided | Already planned or decision-gated |

Each capability lands as its own PR on its own branch, with the standard it
changes updated in the same change and its skills switched on in the
listings that need them. Phase 1 is one skills PR to `nessie-skills` plus one
Nessie PR for the Runs page.

## Decisions needed

1. Lasso: bounded skill only, or a product line. This plan assumes bounded.
2. Transcription and the EU AI Act: recording consent wording and whether
   caller recording on telephone calls is ever enabled.
3. Slack and Teams: keep the earlier no, or allow an alert webhook.
4. The outcome metric: an estimate in the product, or none.
5. Sovereign inference: a Ledger route, a self-hosted Ledger, or neither.
6. Which Czech ledger first: Pohoda (Mavedo's), Fakturoid or iDoklad.

## What this analysis did not do

It read Bandits' marketing, not their product; feature claims such as 99 %
answer accuracy or 50,000 monitored sources are theirs. It did not run Nessie
or verify that every named tool behaves as its standard says. Counts of
skills and modules are from the tables above and can be recounted there.
