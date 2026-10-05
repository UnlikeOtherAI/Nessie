# Site learning — how an agent learns a web product

Part of [Nessie Embedded](overview.md). The request is that the sidebar
"learn how to use" the website. This chapter defines what is learned, where
it is kept, how it is kept free of one merchant's data, who approves it, and
how it stays true when the partner ships a new release. The transport it
relies on is in [bridge.md](bridge.md).

## What exists

- **A place for procedures.** A knowledge page can carry the role
  `procedure` or `experience` (`KnowledgeDocumentRole`), a trust level, an
  origin, evidence rows linking the runs it came from, and a disclosure
  basis per version.
- **Rules for sharing what an agent learned.** The memory-gating plan
  (`docs/plans/2026-10-02-memory-gating-and-learning.md`) decides that a
  procedure may be shared beyond its source only "when it names nothing
  private", after a classifier and a non-model identifier check, that
  unknown means private, and that widening fails closed.
- **No store keyed by a website.** Nothing in Nessie remembers how a site
  works. Browser tabs keep a last URL and picture as resume state, not as
  knowledge.
- **A retired precedent.** Capturing a person's demonstration of a routine
  was built and retired on 2026-09-27. This design does not bring it back;
  the question is listed in [delivery.md](delivery.md).

In a sibling repository:

- **A page-map format that works in production.** HugoPOS's navigator reads
  `screens.json`: per route a title, summary and bullets, a parent, and a
  list of actions each with an id, kind, explanation and a destructive flag;
  plus recorded scenarios as ordered steps of route and control. That map is
  generated offline by agents reading the product's source code — which
  Nessie will not have for a partner.

## What is learned, and what never is

The **site map** is a description of a product's structure:

- its routes, by pattern (`/orders/:id`), with a title and a sentence;
- on each route, the controls that matter, the forms and their fields, the
  tables and their columns;
- flows: the steps that accomplish a named task, what the task needs as
  input, and how to tell that it worked.

It never contains a value from a page: no supplier's name, no amount, no
order number, no person. A map is the same for every merchant of a partner
because the product is the same; anything that differs between merchants is
by definition not structure and does not belong in it.

## The map

```json
{
  "origin": "https://pos.example",
  "seenOn": ["2026.10.1"],
  "global": { "nav": [ { "label": "Orders", "route": "/orders" },
                       { "label": "Expenses", "route": "/expenses" } ] },
  "routes": {
    "/expenses": {
      "title": "Expenses",
      "summary": "Lists recorded expenses; new ones are added in a dialog.",
      "actions": [
        { "key": "expenses.new", "class": "navigate", "opens": "expense-form",
          "locator": { "role": "button", "name": { "en": "New expense" },
                       "within": "main", "hint": "expenses.new" } },
        { "key": "expenses.save", "class": "submit",
          "locator": { "role": "button", "name": { "en": "Save" },
                       "within": "dialog" } },
        { "key": "expenses.delete", "class": "destructive",
          "locator": { "role": "button", "name": { "en": "Delete" },
                       "within": "row" } }
      ],
      "forms": [
        { "key": "expense-form", "submit": "expenses.save", "fields": [
          { "key": "supplier", "required": true,
            "locator": { "role": "combobox", "name": { "en": "Supplier" } } },
          { "key": "amount", "required": true,
            "locator": { "role": "spinbutton", "name": { "en": "Amount" } } },
          { "key": "category",
            "locator": { "role": "combobox", "name": { "en": "Category" } } }
        ] }
      ],
      "tables": [ { "key": "expense-list",
                    "columns": ["Date", "Supplier", "Amount", "Category"] } ]
    }
  },
  "flows": [
    { "key": "record-expense", "title": "Record an expense",
      "capability": "expenses:write",
      "input": { "type": "object", "required": ["supplier", "amount"] },
      "steps": [
        { "at": "/expenses", "act": "click", "target": "expenses.new" },
        { "act": "fill", "form": "expense-form" },
        { "act": "click", "target": "expenses.save" }
      ],
      "verify": "A row with that supplier and amount is in the expense list, or the page says it was saved." }
  ]
}
```

**A locator is how a person would describe a control**, not where it sits in
the markup: its role, its accessible name, the landmark or region it is
inside, and — when the partner annotated it — its stable hint
(`data-nessie-id`). At run time the page agent resolves a locator against a
fresh observation into a node id: the hint if present, then role and name
exactly, then role and name with whitespace and case normalised. No match
is an answer too, and the model then works from the observation itself.

**Names are kept per language**, because a partner's product is translated
and "Save" is "Uložit" for the next merchant. A hint needs no translation,
which is the strongest reason for a partner to add them.

**Every action has a class** — `navigate`, `edit`, `submit` or `destructive`
— learned from what the control did and confirmed in review. The class
drives asking first ([bridge.md](bridge.md) → "Asking first"). It is
recorded and reviewed, never inferred at run time from a button's label.

**A flow carries a capability**, the same vocabulary API operations carry
([api-connections.md](api-connections.md) → "Classes and capabilities"). An
offer that needs `expenses:write` is satisfied by an operation at one
partner and by this flow at another.

**`verify` is prose.** Whether "it worked" is judged by the model against a
fresh observation, in whatever language the page is in. A structural check —
the row count grew, the dialog closed — may accompany it and is evaluated by
code.

*Rejected:* CSS selectors or XPath as the stored truth. They are the first
thing to break on a release, they mean nothing to a reviewer, and the model
is never allowed to supply one. *Rejected:* a vision-only approach working
from pictures of the page — a script in a page cannot take a faithful
picture, and a table of numbers is exactly what vision reads worst.

## Two tiers

| | The shared map | Local notes |
|---|---|---|
| Belongs to | The partner | One merchant's hired agent |
| Holds | Structure, as above | What is particular to this merchant: "an extra Cost centre field appears here", "the Catering category is theirs" |
| Stored as | `SiteMap` and immutable `SiteMapRevision` rows | Pages with role `procedure` or `experience` in the agent's Documents home |
| Written | Only by an approved review | By the agent, as it works |
| Read by | Every hire of that partner's listings | That agent only |
| May contain merchant data | Never | It is the merchant's own |

Local notes are ordinary agent documents under the ordinary rules. The
shared map is a product object like an offer's manifest: it lives with the
partner, is not copied into any merchant's team, and is read at run time
through `site_map_read`.

## How the map gets written

### Explore

Partner staff sign in to a demonstration merchant in their own product and
start **Explore** from the Console's page connection. The sidebar opens in
teach mode and a system agent, `site-explorer`, works through the product:

1. It reads the navigation and visits each route.
2. On each route it observes, pages through long regions, and records the
   controls, forms and tables it finds.
3. It opens dialogs and menus — actions it classes as `navigate` — and
   records what appears.
4. It does **not** submit, save or delete. Where the partner marks the
   demonstration account as a sandbox, it may submit to learn what success
   looks like, and says in the review which flows were learned that way.
5. It writes a draft revision and presents it.

The staff member can steer it in the conversation — "ignore Settings", "the
expense form is under the plus button" — and can stop it at any time.
Exploration is a run: budgeted, audited, metered to the partner.

### Told

The partner can give the explorer its help-centre pages. A written "how to
record an expense" is a flow described by the people who built the product;
the explorer reads it, then confirms each step on the page before the flow
enters the draft. Documentation is a hint, the page is the evidence.

### Work

Hired agents meet the product every day, on pages and in states a
demonstration account never had. When one finds the map wrong or missing —
a renamed button, a new field, a route nobody explored — it can call
`site_map_propose` with a structural patch. The patch does not change the
map. It goes through the filter below and then to the partner's review
queue, with a count of how many times the same change was seen.

Meanwhile the agent keeps its own local note and carries on.

## Keeping merchants out of the map

A proposal that originates in a merchant's run is the one place merchant
data could leak into something every merchant reads. Four barriers, in
order; a proposal that fails any is dropped, and the agent's local note is
unaffected.

1. **The patch has no room for data.** `site_map_propose` accepts keys,
   roles, classes, locators and short labels. It has no field for an
   example, a sample row or a free description of what was on the page.
2. **A non-model identifier check.** Code compares every string in the patch
   with the observation it came from. A string is accepted only if it
   appeared there as a control's name, a field's label, a heading or a
   column header — a structural position — and did not appear as a value or
   a cell. Strings that look like identifiers — digit runs, email addresses,
   currency amounts — are refused wherever they came from. Route parameters
   are replaced by code: `/orders/1042` is stored as `/orders/:id`.
3. **A classifier, failing closed.** A model is asked one question about the
   patch: does anything here describe a particular business or person? Any
   answer but a clear no drops it. Unknown means private.
4. **A person.** Nothing reaches a shared revision without a reviewer
   approving the difference.

The reviewer never sees which merchant a proposal came from — only that it
was seen, how often, and on which release of the product.

## Review

Console → Connections → the page connection shows the map as a tree of
routes with their actions and flows, and a queue of proposed changes. Each
item is a difference against the current revision with its evidence:
explored or observed, how many times, tested or not, the class proposed.
A reviewer approves, edits or rejects; approval creates a new immutable
revision with the approver and the hash. The partner approves for its test
environment; Nessie staff approve before a revision is used in `live`.

What a reviewer is really approving is the class of each action. A control
wrongly classed `navigate` that in fact deletes something is the map's most
dangerous error, so the review screen leads with every action whose class
is new or changed.

## Using the map

At the start of a task that will use the page, the run is given, as bounded
context, the section for the route the member is on and the flows that
serve the capabilities this hire holds. Further sections are read on demand
with `site_map_read { route? | flow? | capability? }`. The whole map never
enters context.

The model then does the task. The flow is a plan it follows, not a script a
player executes: at each step it resolves the target, observes, acts, and
checks. A form is filled in one call (`page_fill`, several `type` actions
validated one by one), because a model turn per field would make an
eight-field form a minute of waiting. Where the page differs from the map,
the model adapts from what it observes and the difference becomes a
proposal.

*Rejected:* a deterministic player that replays a flow's steps. It is fast
until the first unexpected dialog, and deciding what an unexpected dialog
means is the model's job.

## Staying true

Every flow run ends in a verdict: verified, failed at a step, or abandoned.
The verdicts are counted per flow and per release of the partner's product
(`appVersion`), and a flow's health is one of three states.

| State | Entered when | Effect |
|---|---|---|
| Healthy | Verifications pass | The flow is used as written |
| Suspect | Recent runs failed at the same step, or the release is one the map has not seen | The first write on that flow asks the person, whatever the policy; the agent verifies after every step |
| Broken | Failures continue | The flow is withheld; the agent is told the task has no reliable route and says so; work parks or falls back to an API operation with the same capability |

Each transition raises one alert to the partner's owners and to Nessie's
Reviews, naming the flow, the step and the release — the capability-health
standard. A flow recovers when a reviewer approves the corrected revision,
never on its own.

A partner that passes `appVersion` gives this its best signal: the first
session on a new release is known to be one, and the agent is careful
before anything has failed.

## What the map cannot hold

- **Per-merchant variation** — feature flags, custom fields, renamed
  categories. Local notes hold it.
- **Controls with no accessible identity** — an unlabelled icon, a canvas.
  The cure is a `data-nessie-label` from the partner; until then the flow is
  not learnable and the Console says which control blocks it.
- **Experiments.** A partner testing two layouts gives the map two truths.
  The map records both locators for a key; health is tracked for each.

## Coverage

The connection page answers the question a partner and an offer author both
have: can this employee do its job here? For each listed offer it lists the
capabilities needed and how each is met — an API operation, a healthy flow,
a suspect flow, or nothing. A listing whose required capability is met by
nothing cannot be listed; one met only by flows is listed with a line the
merchant sees on the hire screen: "works while you have <product> open".

## The same map in a cloud browser

The cloud browser's observation is an accessibility tree and its actions
are the same five. A locator that names a role and a name resolves there as
it does in a page. So the map learned in the sidebar can drive a cloud
browser signed in as the merchant's business, and work that today waits for
an open page can run at night.

That is phase 6 and needs three things this plan only names: a browser
connection the merchant does not have to bring (today a customer supplies
its own Browserbase key, and usage is not metered through Ledger), the
merchant's sign-in to the partner's product held in a team login store
through the existing sign-in handoff, and a decision about a standing rule
— unattended runs are refused authenticated browsers today. Lifting that
for a hire is a consent of its own, shown on the hire screen in its own
words.

## Storage

```
SiteMap               id, partnerId, origin, currentRevisionId
SiteMapRevision       id, siteMapId, number, manifest, manifestHash,
                      status (draft | approved_test | approved_live | superseded),
                      approvedByUserId, approvedAt
SiteMapProposal       id, siteMapId, patch, evidence { seenCount, appVersion,
                      kind: explored | observed }, status
SiteMapFlowHealth     siteMapId, flowKey, appVersion, window counters,
                      state, reason, since
```

`SiteMapProposal` stores no tenant id. Counting how often a change was seen
uses a keyed hash of the tenant that exists only to tell two sightings from
one.

## Tools

| Tool | Held by | Does |
|---|---|---|
| `site_map_read` | Any hire with the page grant; the explorer | Returns a bounded section |
| `site_map_propose` | The same | Submits a structural patch to the filter and the queue |
| `site_map_draft_write`, `site_map_present` | The explorer only, in the Console | Writes a draft revision; presents it for review |

`site_map_read` is a read into a run's context and so registers its source:
the map is partner-level product data with no reader restriction inside the
programme, which the disclosure rules treat as public to the run's
destination and record apart from the basis. A local note is an agent
document and stamps as one.
