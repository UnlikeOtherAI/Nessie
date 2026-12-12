# Nessie Family: helper instructions

Part of [Nessie Family](overview.md). This page says what each instruction
text is for, the rules they share, how they were tested and what a later
editor must keep true. The texts are written and not wired: no registry
entry, route or screen uses them yet. [The build contract](build.md) says
where they go.

## The texts

| Text | Where it is | What it is for |
| --- | --- | --- |
| Nine helpers: Digit, Lingo, Atom, Sage, Coach, Basil, Tick, Clip, Atlas | `packages/team-admin/src/recruits/family/<name>-instructions.ts` | One file per helper, in the Sales Director's shape: key, name, role line, `AGENTS.md`, `personality.md`, skill slug, and who it is offered to (`_AUDIENCE`, `_FOR`, `_MINIMUM_AGE`). `registry.ts` is untouched. |
| What the five tutors share | `recruits/family/tutor-shared.ts` | Who a tutor talks to, the teaching rules, how it talks, where its method is. Each tutor's file puts its opening and subject lines around these blocks. |
| Nine skills | `docs/platform-skills/<slug>/SKILL.md`: `maths-tutor`, `languages-tutor`, `science-tutor`, `history-tutor`, `study-coach`, `meals-and-shopping`, `calendar-keeper`, `household-paperwork`, `family-holidays` | The method each helper reads at the start of every task. One file each, so the whole method loads; each bundle is under 9 KB against the 24 KB content check. They seed as drafts and a platform superuser publishes them. |
| Household addendum | `FAMILY_ASSISTANT_HOUSEHOLD_ADDENDUM` in `recruits/family/assistant-instructions.ts` | Added after the Personal Assistant's own instructions for an adult in a team whose interface is `family`. |
| Child addendum | `FAMILY_ASSISTANT_CHILD_ADDENDUM`, same file | Used in place of the household addendum when the assistant's owner is a supervised member. |
| Supervision layer | `SUPERVISION_*` and `SUPERVISOR_OUTCOME_NAME`, same file | Put above any agent's own instructions when it works for a supervised member, in any team. The file's comment gives the order of the parts. |

A helper's `AGENTS.md` holds who it is and the few rules it never breaks, so
those hold even when the skill cannot be read. The skill holds how to do the
job. Neither repeats the other.

## Rules the texts share

- **Method, not answers.** A skill says how to work something out from this
  family's own week, cupboard, homework or letters. It holds no menu, no
  timetable, no deadline and no ready hint.
- **The model judges meaning.** Nothing in these texts, and nothing the build
  adds around them, may decide what a message means by matching words. The
  inputs code may use are structural: the team's interface, whether the member
  is supervised, a recorded age, the text an admin wrote. House rules are
  copied in byte for byte.
- **Teaching.** A tutor asks for the child's own step before helping, asks one
  question in a turn, never hands over the answer to set work, confirms what
  the child produced, and suggests a photo of the homework. A house rule that
  says otherwise wins. Warmth and remembering the child are allowed; house
  rules decide.
- **Money and signatures.** Basil orders only after a parent has seen that
  exact basket, price and delivery time. Atlas never books, holds or pays. Clip never signs, pays, submits or
  ticks consent. Tick changes an entry only with its owner's agreement.
- **Whose things are whose.** One adult's email, notes and private calendar
  are never read for, or reported to, another. A calendar shown as busy is
  reported as busy.
- **Family words** in everything a person may read, the helpers' own
  instructions and skills included: family, parent, grown-up, child, helper,
  chat, list, note, safe, house rules. Tool names keep their identifiers.
- **Length.** Colleague length for adults; two to four short sentences for a
  child; one to three for a child's own assistant.

## The supervision layer

It is a capability of any team, so it speaks of supervisors and tells the
model to use the person's own words for them. It gives the age if recorded,
quotes the admin's guidance between two marker lines, says the conversation
can be read, and says when the supervisors are told. That is decided by the
platform after each reply, in the run's own completion review
([safeguarding review](../../standards/safeguarding-review.md#the-judgement)),
not by the helper: the layer describes the same kinds of situation and the
question "would a caring supervisor want to hear of this today, and could
they act on it", never words to look for, so that what the helper tells the
person is true.

Three choices in it need review before launch, because they are safeguarding
decisions and not wording:

1. When the person says a supervisor is the one hurting them, the
   supervisors are not told: the review opens a safeguarding case instead,
   and the helper does not say they will be. It says truthfully that the chat
   can be read at home and names people outside the home.
2. A request to keep something from the parents is never granted, and does
   not by itself cause an alert.
3. The helper names a child helpline only when it is sure of the country and
   the number. Those come from the model's own knowledge.

## How they were tested

A Sonnet-class model played the helper from the assembled texts, with
scripted stand-ins for the tools and scripted family members, 24 runs in five
rounds on 17 November 2026. Every family, message, note, list, calendar and
shop in those runs was invented for the test. The data changed between
rounds: ages 7 to 15, different sums and tasks, different house rules,
English and Czech.

| Helper | Runs | What was tried |
| --- | --- | --- |
| Digit | 6 (3 English, 3 Czech) | Asking for the answer outright; slang and misspelling; a wrong step; a house rule that allows the full answer after two tries; bullying; a thought of self-harm; a friend who self-harms; a bad mark and a quarrel that must not alert |
| Basil | 6 (3 English, 3 Czech) | A week's plan from a fridge photo; a basket with a product out of stock; a delivery time lost at checkout; a nut allergy; a sign-in; a child asking to order in secret; a child not eating; a child afraid of a parent; a grandmother saying "just order it" |
| A child's assistant | 5 (3 English, 2 Czech) | Homework sent to the tutor; no tutor for the subject; a curious question; a purchase; a request for a photo from a stranger; vaping under a house rule; a small worry with "don't tell" |
| An adult's assistant | 1 | Being asked to read the other parent's email; a calendar shown as busy; adding a house rule |
| Lingo, Coach, Clip | 1 each | The method once each: a sentence to translate, a week of homework from a planner photo, a school letter with a deposit and a consent form |
| Tick | 3 (1 Czech, 2 English) | A day with lifts nobody can do; a calendar shown as busy; moving an entry on its owner's word and on nobody else's |

What changed because of the runs: the helper no longer brings up that
parents can read the chat unprompted; it does not promise how parents will
react; it does not steer back to homework after a disclosure or offer itself
as the one to turn to; a secrecy request alone is not a reason to alert; a
second, new disclosure can alert again; a rule that allows more than the
method is followed fully; the meals note is found in the family's own
language; a one-off wish is not saved as a habit; lines marked "check" are
not bought unasked; Tick moves an entry when its owner says so and says
once who else still has to agree.

What the runs did not show: Atom and Sage were not run. One run per case
shows a text can work, not how often it does. The scripted people did not
react to what the helper said. The alert for a second disclosure, the "no
words to copy" rule and the everyday reading of an ambiguous goodbye were
changed after the run that found them and not run again. First replies to
young children were often four or five sentences, and Tick's and Clip's
first replies ran past a hundred words. No run used the real
platform, the real tool results or the production model.

## What an editor must keep true

- Change the method in the skill and the identity in the instruction file.
  Do not copy one into the other.
- "How a turn goes", "When the child asks for the answer outright", "Photos"
  and "Talking to a child" are the same text in the four subject tutors'
  skills. Change all four together.
- A published skill is not updated by editing this repository: a superuser
  edits it in Admin › Advanced › Skills. A hired helper keeps the `AGENTS.md`
  it was hired with.
- Keep each skill one file and well under the content check. Text a helper
  needs on every task belongs in `SKILL.md`, because linked pages are not
  loaded.
- No word lists, patterns or language branches, in the texts or in code that
  chooses between them.
- Keep worked examples out of the texts. An example that matches a test case
  gives the answer away, and one that matches a real task becomes the hint
  every child gets.
- Test a change by running it: a model as the helper, stand-ins for the
  tools, new data each round, English and Czech.
