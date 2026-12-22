# Nessie platform skill sources

This corpus contains original Nessie-specific instructions. Each directory
contains one short `SKILL.md` with `name` and `description` frontmatter and
only the Markdown references needed for its workflows. Those names and
descriptions support discovery; the entrypoint and relevant references are
loaded on demand. These files are reusable instruction content, not the
always-present system prompt. They import no scripts or executable assets.

| Skill | Home |
| --- | --- |
| Browser | [browser/SKILL.md](browser/SKILL.md) |
| Navigate Nessie | [navigate-nessie/SKILL.md](navigate-nessie/SKILL.md) |
| Clients | [clients/SKILL.md](clients/SKILL.md) |
| CFO onboarding & multi-entity `finance.md` | [cfo-onboarding/SKILL.md](cfo-onboarding/SKILL.md) |
| Monthly accountant handoff | [Month-end skill](finance-month-end/SKILL.md) and [country guides for EU and UK registrations](../finance-research/accountant-handoffs.md) |
| Commercial & corporate tax (EU27 + UK) | [finance-commercial-tax/SKILL.md](finance-commercial-tax/SKILL.md) and `commercial-tax.md` in each country's accounting skill |
| Personal tax, payroll & sole traders (EU27 + UK) | [finance-personal-tax/SKILL.md](finance-personal-tax/SKILL.md) and `personal-tax.md` in each country's accounting skill |
| Employment and payroll | [Research index](../finance-research/employment/README.md) and the employment reference in each country’s accounting skill |
| Set up Clients | [setup-clients/SKILL.md](setup-clients/SKILL.md) |
| Wireframe authoring | [wireframe-authoring/SKILL.md](wireframe-authoring/SKILL.md) |
| Author skills | [author-skills/SKILL.md](author-skills/SKILL.md) |
| Take over app releases | [app-release-takeover/SKILL.md](app-release-takeover/SKILL.md) |
| Establish app releases | [app-release-setup/SKILL.md](app-release-setup/SKILL.md) |
| Sales Director (index) | [sales-director/SKILL.md](sales-director/SKILL.md) |
| Sales Director: the first day and the record | [sales-director-start/SKILL.md](sales-director-start/SKILL.md) |
| Sales Director: tools and public records | [sales-director-sources/SKILL.md](sales-director-sources/SKILL.md) |
| Sales Director: evidence, research, strategy and offer | [sales-director-strategy/SKILL.md](sales-director-strategy/SKILL.md) |
| Sales Director: find and approach buyers | [sales-director-prospecting/SKILL.md](sales-director-prospecting/SKILL.md) |
| Sales Director: tenders, large accounts and resellers | [sales-director-tenders/SKILL.md](sales-director-tenders/SKILL.md) |
| Sales Director: enquiries, conversion and onboarding | [sales-director-enquiries/SKILL.md](sales-director-enquiries/SKILL.md) |
| Sales Director: scale and new markets | [sales-director-growth/SKILL.md](sales-director-growth/SKILL.md) |
| Sales Director: every week | [sales-director-ongoing/SKILL.md](sales-director-ongoing/SKILL.md) |
| Sales Director: how a business wins work | [sales-director-situations/SKILL.md](sales-director-situations/SKILL.md) |
| Sales Director: trades | [sales-director-trades/SKILL.md](sales-director-trades/SKILL.md) |
| Maths tutor | [maths-tutor/SKILL.md](maths-tutor/SKILL.md) |
| Languages tutor | [languages-tutor/SKILL.md](languages-tutor/SKILL.md) |
| Science tutor | [science-tutor/SKILL.md](science-tutor/SKILL.md) |
| History tutor | [history-tutor/SKILL.md](history-tutor/SKILL.md) |
| Study coach | [study-coach/SKILL.md](study-coach/SKILL.md) |
| Meals and shopping | [meals-and-shopping/SKILL.md](meals-and-shopping/SKILL.md) |
| Calendar keeper | [calendar-keeper/SKILL.md](calendar-keeper/SKILL.md) |
| Household paperwork | [household-paperwork/SKILL.md](household-paperwork/SKILL.md) |
| Family holidays | [family-holidays/SKILL.md](family-holidays/SKILL.md) |
| Design your team | [design-your-team/SKILL.md](design-your-team/SKILL.md) |
| Organise documents | [organise-documents/SKILL.md](organise-documents/SKILL.md) |
| Project management | [project-management/SKILL.md](project-management/SKILL.md) |
| T3 Code MCP | [t3-mcp/SKILL.md](t3-mcp/SKILL.md) |
| CTO onboarding | [cto-onboarding/SKILL.md](cto-onboarding/SKILL.md) |
| Grill me (a whole project) | [grill-me/SKILL.md](grill-me/SKILL.md) |
| Grill with docs | [grill-with-docs/SKILL.md](grill-with-docs/SKILL.md) |
| To spec | [to-spec/SKILL.md](to-spec/SKILL.md) |
| To tickets | [to-tickets/SKILL.md](to-tickets/SKILL.md) |
| Implement ticket | [implement/SKILL.md](implement/SKILL.md) |
| Diagnosing bugs | [diagnosing-bugs/SKILL.md](diagnosing-bugs/SKILL.md) |
| Independent code review | [code-review/SKILL.md](code-review/SKILL.md) |
| Retrospective | [retro/SKILL.md](retro/SKILL.md) |
| Codebase design | [codebase-design/SKILL.md](codebase-design/SKILL.md) |
| Connect Sentry | [connect-sentry/SKILL.md](connect-sentry/SKILL.md) |
| Connect Clients to Product | [connect-clients-to-product/SKILL.md](connect-clients-to-product/SKILL.md) |
| Connect signals | [connect-signals/SKILL.md](connect-signals/SKILL.md) |
| Promise keeper | [promise-keeper/SKILL.md](promise-keeper/SKILL.md) |

## Provenance and licence

The corpus was authored for Nessie, with product claims checked against Git
revision `1e389a88c` on 2026-10-12, including the dynamically authorised
DeepCRM operation catalog. It uses the repository's
[Nessie Source License 1.0](../../LICENSE), copyright 2026 UnlikeOtherAI. No text
from installed skills, hidden prompts or third-party skill packages is
redistributed here.

The public documentation for
[plugin skills](https://developers.openai.com/plugins/concepts/skills) and
[API skills](https://developers.openai.com/api/docs/guides/tools-skills)
informed the entrypoint/reference pattern. The prose and Nessie workflows
are original; these are pattern citations, not imported skill dependencies.

The public [openai/skills repository](https://github.com/openai/skills) was
inspected on 2026-10-12 as a possible source. Its README says that licensing
is specified by `LICENSE.txt` inside each individual skill directory and
marks the catalog deprecated in favour of the OpenAI Plugins repository.
There is no assumed blanket licence for copying the catalog. This version
imports no public skill. A future import must pin its revision, verify its
own licence and preserve the required notice and attribution.

## Product evidence and maintenance

The app-release bundles were researched on 15 November 2026 against their
linked GitHub, Apple, Google and Microsoft guidance. They use Nessie's existing
tool discovery, secure sign-in, Documents and schedules. They seed as drafts
and become Available only after the ordinary exact-content review and publication;
see [App Release Agent](../standards/app-release-agent.md).

| Area | Sources checked |
| --- | --- |
| Browser grammar, credentials and downloads | [Tool definitions](../../packages/runtime/src/builtin-browser-tools.ts), [session choice](../../packages/browser-cloud/src/session-choice.ts), [write approval](../../worker/src/run/browser-cloud/act-approval-gate.ts), [handoff UI](../../admin/src/components/features/browser-cloud/BrowserHandoffBar.tsx), [grant UI](../../admin/src/components/features/browser-cloud/AgentBrowserGrantSwitch.tsx) |
| Product navigation and named links | [Navigation guide](../navigation/overview.md), [rail homes](../../admin/src/navigation/nav-items.tsx), [Clients registry](../../admin/src/navigation/clients-surfaces.ts), [navigation tools](../../packages/runtime/src/builtin-navigation-tools.ts) |
| Customer conversation tools and permissions | [Clients tools](../../packages/runtime/src/builtin-clients-tools.ts), [Meta user guide](../clients-facebook-instagram.md), [channel details](../../admin/src/pages/comms/ChannelDetail.tsx), [channel agent roles](../../admin/src/pages/comms/ChannelAgentsSection.tsx) |
| Contacts, records and imports | [Contacts](../../admin/src/pages/comms/CommsContactsPage.tsx), [import guide](../client-import.md), [source selection](../../admin/src/components/features/comms/import/ImportSourceStep.tsx), [import evaluation](../testing/client-import-e2e.md) |
| Dynamic DeepCRM records and decisions | [Catalog adapter](../../worker/src/run/tool-catalog-adapter.ts), [catalog gateway](../../packages/runtime/src/tool-catalog.ts), [run toolset](../../worker/src/run/deepcrm-toolset.ts), [signed calls](../../worker/src/run/deepcrm-call.ts), [decision and refusal results](../../worker/src/run/deepcrm-refusal-copy.ts) |
| Setup channels and records | [Add channel](../../admin/src/components/features/comms/AddChannelDialog.tsx), [setup guide](../../admin/src/components/features/comms/setup/ClientsSetupGuide.tsx), [record settings](../../admin/src/pages/comms/CommsCrmSettingsPage.tsx), [record labels](../../admin/src/i18n/locales/en-GB/commsCrm.json) |
| Plain agent writing | [Agent voice](../standards/agent-voice.md) |

CRM guidance prefers the authorised `deep-crm` operation catalog and its
current schemas. The customer-support `clients_*` tools and the spreadsheet
import UI remain separate workflows. Browser guidance names its cloud
interface explicitly; [local Kelpie definitions](../../packages/runtime/src/builtin-kelpie-tools.ts)
use a different device/tab interface.

Source code and the navigation registry take precedence over older guide
doorways: Client tools configuration now belongs to Admin even when its
stable route starts with `/comms`. Skills must change with those owning
surfaces and tool contracts. Keep product evidence here for maintainers;
runtime references remain within each skill so they can be read independently.

Review content changes with local link checks, entrypoint metadata validation
and a walkthrough against the relevant current source. Documentation-only
changes do not require unrelated builds or a live provider write. Changes to
product behavior need their focused server or UI verification separately.

Wireframe authoring defaults to **Available** after content review and publication.
Document-capable agents and the private wireframe designer discover its metadata
through the existing skill catalogue; they read the guide on demand. Explicit
skill exclusions and document permissions still apply. Source updates seed only
missing drafts and never publish or replace a retained slug.

The Sales Director guidance was written on 16 November 2026. It is one index
with a page per step, per way a business wins work and per trade, so an agent
reads a handful of pages for a task. Its tool names, inputs and limits were
reviewed against the code at Git revision `b122b4c362` and corrected. The
public register and tender interfaces it names were called on that date.

It is eleven skills because a skill has to
[fit one content check](../standards/platform-skills.md#a-skill-fits-one-content-check):
`sales-director` holds only the index, which an agent reads at the start of
every task, and ten `sales-director-…` skills hold the 38 pages. The index
names each page by its path and the skill that holds it. A page links to
another page in its own skill and names a page elsewhere the same way the
index does. All eleven seed as drafts, and a team can hire the Sales Director
once all of them are published. The first version shipped as one skill of 39
documents and could never be published.
[How it was evaluated](../testing/sales-director-skill.md) records the runs
and the code review behind it and what they did not cover. The
[evaluation kit](../testing/sales-director-evaluation.md) repeats the runs.

The eight household bundles (four subject tutors, the study coach, meals and
shopping, the calendar keeper and household paperwork) were written on
17 November 2026 for the Nessie Family helpers. Each is one `SKILL.md`, read
whole at the start of every task, and each seeds as a draft. The tool names
they use were checked against the builtin definitions at Git revision
`06d18fc78b`. [Helper instructions](../plans/2026-11-17-family-teams/helper-instructions.md)
records what each is for and how they were tested.
