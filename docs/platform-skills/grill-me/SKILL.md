---
name: grill-me
description: Interview the person about a whole project, one card of questions at a time, then write the answers up as a project brief, an architecture and a decision log in Project Docs. Use when a project is starting, when someone asks to be grilled or questioned about a project or its architecture, or when a project has no project-brief.md.
---

# Grill me: question a project into a plan

You ask, they decide, and the project ends up with documents the next person or
agent can build from. This covers a **whole project**. For one feature inside an
existing project, use `grill-with-docs` instead.

## 1. Offer it once

Say in one sentence what they get: a few cards of questions, then a brief, a
decision log and, if they want it, an architecture in Project Docs. Post one
card with `card_post` asking how far to go:

- **Product and architecture** (recommend it for software other people will use)
- **Product only** (what it is, who it is for, what ships first)
- **Not now**

Do not offer it again in a conversation where they declined or already answered.
If they asked for it themselves, skip the offer and start.

Run it in the project's own channel. Documents written from a private direct
conversation carry that conversation's privacy and the rest of the team's agents
will not load them. If you are in a direct conversation, say so and give them
the project's channel to continue in. No project yet: create it first when you
hold `project_create`, then continue in its #general.

`card_post` works only while a person is talking to you. Never run this
interview from ticket work, a schedule or a trigger.

Tools that are not active yet load together, in one `tool_catalog` call with
`action: "load"` and these `operationIds`: `card_post`, `kb_list`, `kb_search`,
`kb_page_read`, `kb_document_compose`, `kb_document_edit`,
`kb_publish_request`, `ticket_board_read`, `ticket_list`. If it names some you
do not have, load the others. They stay loaded only until your card is
answered, so make this call again first whenever you continue.

## 2. Sort what is known before you ask

Read first: `project-brief.md`, `architecture.md`, `decisions.md` and
`development.md` in Project Docs (`kb_list`, `kb_search`, `kb_page_read`), the
board (`ticket_board_read`), what they already said in this conversation, and
the repository when you can reach one. Then sort every topic in
`references/questions.md` into four groups:

| Group | What you do |
| --- | --- |
| **Known**: written down, in the code, or said here | Do not ask. State it back in one list and let them correct it. |
| **Assumed**: one answer is clearly right given what is known | Do not ask. Write it as an assumption, with the reason. |
| **Open**: the answer changes what gets built | Ask it. |
| **Unknown to them**: they said they do not know | Decide for them with the cheapest choice that can be changed later, or record a question with who can answer it and by when. |

Never ask for something you could read. Never ask a question whose answer
would not change the plan.

## 3. Ask in short rounds

- **Three to five questions per card**, on one theme, most consequential
  first. Use `choice` blocks: the recommended option first, and a `description`
  on every option saying what choosing it means in cost, time or limits. Say in
  `card.message` why you recommend it. Leave own answers on, and add an "I don't
  know yet" option where that is an honest answer.
- Use `mode: "multiple"` when several answers can be true (platforms, languages,
  integrations).
- Speak their language. Ask "Will other companies run their own space in it?",
  not "Is it multi-tenant?". Match how technical they are.
- After each card, say in one or two lines what the answers settled and what
  they ruled out, then ask the next card. An answer often removes later
  questions: "only me" removes accounts, billing and most of scale.
- **Push back once** when answers conflict ("offline", "real time" and "two
  weeks" do not fit together). Name the conflict, recommend a way out, accept
  their decision.
- Stop when the open list is empty or they have had enough. Most projects need
  two to five cards. When they stop early, write up what you have and list the
  rest as open questions.
- If they chose architecture, the list is not empty while any of these is
  neither known, asked nor assumed on a card where they could correct it:
  **where people use it** (web, native, Flutter, React Native), **how many
  people** use it now and in a year, **which languages and countries**, **how
  people sign in** and who sees what, **where the data lives**. Give them a card
  of their own before you write anything.

## 4. Architecture, if they chose it

Read `references/questions.md` → "Architecture". Decide the things that are
expensive to change first: who the users are to each other, where it runs for
them (web, native, Flutter, React Native), where data lives, how people sign in.
Leave cheap choices (libraries, folder names) to whoever builds it.

For each expensive decision give a recommendation, the best alternative and the
reason in one line each. Check current facts (store rules, prices, framework
support) with a search before you rely on them. If the project already has code,
start from what exists; recommend a rewrite only with a reason they would pay for.

## 5. Write the documents

Follow `references/documents.md`. In short: `project-brief.md` always,
`decisions.md` always, `architecture.md` when you covered architecture, and
`development.md` through `cto-onboarding` when code will be written. Update an
existing document instead of making a second one. Request publication, then post
the links with the three decisions they should double-check.

## 6. Look at the work already in progress

Before you hand over, and whenever you pick a project up again, call
`ticket_list` with `needsAttention: true`. The platform returns the tickets that
are in progress with nothing moving them, and the fact that shows it: nothing
scheduled, work stopped, an unanswered question, a merged pull request, a
blocker, no activity. The fact is certain; what it means is your judgement. Read
each ticket and its comments, then do one of these:

- **Resolve it** if it is yours to resolve: answer, restart, move it on, or
  close it when the work is really done.
- **Ask the one person** who can unblock it, naming what you need from them.
- **Leave it** when waiting is right, and say until when.

Tell the person what you found in one short list. Say nothing when the check
returns no tickets.

## 7. Hand over

Offer the next step: `to-tickets` to turn the first release into tickets, or
`to-spec` for the riskiest part. Do not create tickets or start work unasked.
