# The Agent Store — publish an agent, checked and anonymised; add one, already knowing its job

**Status: design, build in progress.** Written 2026-10-05 against `main`
(`5369b25d2`). Every "today" statement was checked against the code; every
"will" statement is this plan. Where the code and this plan disagree after a
wave lands, the code wins and the deviation is written into
[delivery](05-delivery.md).

**Related:**
[agent packages](../2026-09-17-agent-package-portability/overview.md) (the
content model and the scan this plan builds; its file form, signatures and
Designer drop stay there),
[memory gating and learning](../2026-10-02-memory-gating-and-learning.md) (the
kinds of memory and who each is for),
[the App Store](../../standards/app-store.md) (the surface this one sits
beside), [agent ownership](../../standards/agent-ownership.md),
[agent documents](../../standards/agent-documents.md),
[the team model](../../standards/team-model.md#the-team-is-the-data-boundary),
[organisation administration](../../standards/organization-administration.md).

## Outcome

A person who has built an agent that is good at its job presses **Publish to
the Agent Store** on that agent's page. Nessie makes a **copy** of what makes
the agent good — its instructions, the way it talks, the documents they tick,
the procedures and lessons it has learned, its checklists and schedules —
**rewrites the copy so it names nobody and links nowhere**, and checks it:
hidden text, credentials, links out of Nessie, leftover names, and instructions
that try to steer the agent or whoever installs it. The person reads exactly
what will be published, beside what was changed, fixes or leaves out anything
flagged, and publishes to **their team**, **their organisation** or
**everyone on this Nessie**. A public listing is read and approved by a Nessie
super-admin before anybody else can see it.

Somebody else opens **Agent Store** in the Admin menu, finds the agent, reads
what it will be told before adding it, and presses **Add to my team**. They
name it, **choose their own model**, decide who can use it and what it may
reach, and get a new agent that is theirs: a clean slate — no conversations, no
history, no access to anything — that already knows the procedures and lessons
the original learned.

The original agent is never shared, moved or linked. A listing is a
publication; an install is a copy of a publication.

## Decisions taken for the owner

Each is a recommendation already written into the chapters. Say which are wrong.

1. **"Public" means every organisation on this Nessie instance.** A catalogue
   shared between separate Nessie installations is the package file's job
   (the 09-17 plan, phase 3) and is not built here.
2. **One preparation and one set of checks for all three audiences.** What
   differs by audience is how strict a finding is and who decides
   ([the matrix](02-preparation-and-checks.md#what-a-finding-requires)), and
   that a public listing needs a super-admin.
3. **What travels from memory:** learned procedures, templates, examples and
   experiences. **Never:** facts the agent learned about the organisation,
   anything about a person, how a particular person likes to be treated.
   The agent's own working style and learned preferences travel inside its two
   instruction documents, which is where they already live.
4. **Publishing publicly takes an organisation owner or admin.** A member
   publishes to their team or organisation. Loosening this is a setting for
   later, not a v1 control.
5. **The installer chooses the model, the name, who can use it and every
   capability.** The listing carries a recommendation, never a pin.
6. **An installed agent is independent.** A newer version of the listing is
   shown on the agent's page; applying it in place is not built.
7. **The check's model is the deployment's**, set by the operator and
   defaulting to DeepSeek V4 Flash through Ledger — never the publisher's
   agent model and not affected by an organisation's model choices.
8. **No ratings, comments or prices in v1.** A listing shows how many teams
   added it.

## Vocabulary

| Word | Meaning |
| --- | --- |
| **Listing** | One agent's entry in the store. It has a stable address and a history of versions. |
| **Version** | One immutable prepared copy of the agent: configuration plus items. |
| **Item** | One piece of text in a version — an instruction document, a document, a learned memory, a checklist, a schedule. |
| **Preparing** | Copying the agent, rewriting each item without names or links, and checking it. |
| **Finding** | One thing a check saw in one item, with a place and a kind. |
| **Audience** | Who can see a listing: `team`, `organization`, `global` ("Public" on screen). |
| **Install** | The agent a team got by adding a listing, and the record that says which version it came from. |
| **Reviewer** | A Nessie super-admin (`User.superAdmin`) deciding a public submission. |

## Table of Contents

- [Product: audiences, lifecycle and what travels](01-product.md) — who may
  publish where, the states a listing and a version go through, what a copy
  carries and what it never carries, versions, withdrawal and removal.
- [Preparation and checks](02-preparation-and-checks.md) — the pipeline, the
  rewrite, every detector, what each finding requires at each audience, the
  model contract, and the super-admin review.
- [Architecture](03-architecture.md) — tables, the wire contract, services,
  routes, the worker job, seeding learned memories, and the invariants.
- [The screens](04-ui.md) — the store, a listing, adding one, publishing one,
  reviewing one: anatomy, states, copy, keyboard and phone.
- [Delivery](05-delivery.md) — waves, who builds what, verification, the
  standards to update and the questions still open.
