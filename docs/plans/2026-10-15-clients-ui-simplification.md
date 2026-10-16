# Clients UI simplification (2026-10-15)

A review of the admin UI that landed between 2026-10-12 and 2026-10-15,
judged as a first-time person would: can they tell what a screen is for, and
is every control there because they need it. The Clients section carried the
worst of it. This plan is the design; the code follows it exactly, and the
specs it supersedes are amended in the same change.

Rules applied throughout (from [the UI design skill](../../skills/ui-design/SKILL.md)
and [the design system](../standards/design-system.md)): one job per control,
no confirmation step for a reversible action, a switch saves when it is
pressed, a rare action lives in a menu, and words a first-time person would
use.

## The journeys, and where the cuts land

Every change below was decided from the journey a person is on, not from the
form in front of them.

1. **Answering a customer.** Inbox → open the conversation (or the sender's
   grouped emails) → read, translated if needed → claim → write → send →
   resolve. The cuts: one Send; AI help is one button on email; translation
   is one switch per conversation that covers reading *and* replying, so the
   per-reply "Translate reply" button and the "Send as it is" label go, and the
   translation itself happens as the reply goes out, with no review step; saved
   replies live in one place; "Internal note" becomes "Note" because the tint
   and its hint already say who sees it.
2. **Having an agent write the email.** Three mechanisms reach the same end —
   the channel agent drafting on its own, asking the agent from the sender
   view, and the one-shot "AI Email" — and a person should not have to know
   which they are using. They keep their different jobs but one vocabulary:
   *Draft* (the composer's ✨ "Draft with AI", the sender view's "Draft
   replies"), one review form, and one primary button named "Send".
3. **Keeping the customer record right.** A message mentions a colleague, a
   number, an address → Nessie proposes it → the person adds it or not. The
   cut: a proposal is one row with one press, not a form; the proposals never
   push the conversation off the screen; what cannot be added says why in one
   sentence; "Always" and the paste-a-record-link recovery go.
4. **Knowing who this is.** An address or number reaches us → it is linked
   to a person or business in the CRM → that record is what every surface
   shows. The cut: "assign" becomes "link"; linking is one press on a search
   result with no confirmation; unlink is a menu item; nothing explains the
   mechanism ("only this address or number will change").
5. **Setting up language handling.** The client's languages and the
   operator's own are settings a person touches once. The cut: controls save
   as they change, with no Save buttons and no paragraphs of policy.

A larger cut was considered and not made here: Clients › Contacts ("All")
and Contacts › Records are two lists of people — Nessie's channel contacts
and the CRM's person records — and a person cannot tell why. Merging them
into one People list is a data-model change (a contact may have no record
and a record no contact) and is proposed as its own piece of work; this plan
makes the link between the two one press and one word so the split costs as
little as it can until then.

## 1. The reply composer

**Before.** On an email conversation the card held: `Reply | Internal note`
tabs, a `From Support → casey@acme.example` line, a paperclip, a saved-replies
book, a bookmark that saves the draft as a reply, a character counter, an
**AI Email** button, a **Translate reply** button and a Send button labelled
**Send as it is**, with a second row of CSS (`comms-compose-email`) to fit
the three buttons. "Send as it is" only makes sense once a person knows what
AI Email does, so the main button explained itself through an alternative.

**After.**

```
[Reply | Note]                               From Support → casey@acme.example
Write a reply…
[📎] [saved replies] [✨]                                               [Send]
```

- **Tabs**: `Reply` and `Note`. The note tint and its "Only your team sees
  this" hint say what a note is; "Internal" said it twice.
- **Sender line**: unchanged.
- **Placeholder**: "Write a reply…". The `/` shortcut is taught inside the
  saved-replies popover, not in the placeholder.
- **Toolbar**, left to right, each drawn only where it applies: the paperclip
  (email and Facebook), the saved-replies book (when the team has reply
  spaces), and one **✨ AI** button. The bookmark is gone: **Save this as a
  reply…** is the last row of the saved-replies popover, enabled when the
  draft has text, opening the existing save dialog.
- **✨ AI** opens a menu holding only the actions the conversation can take:
  **Write it as a full email** (email streams; the existing AI email flow,
  whose dialog is titled "Email draft") and **Translate into {language}**
  (when team translation is on and the client has languages; with several
  client languages and no preference the item reads **Translate…**). The
  button is absent when neither applies. A one-item menu is deliberate: one
  button means "AI help" everywhere.
- **Send** is labelled **Send** on every channel; **Add note** in note mode.
  The counter stays right-aligned and only where a channel limits a reply.
- The email-specific second action row and its CSS are removed; the card is
  the same shape on every channel.

**Translation is automatic as a reply goes out.** While a conversation is
being translated, Send translates what the person wrote into the client's
language (their stated preference, else their one stated language, else the
language their latest message was found to be in) and sends it, with no
review step. The toolbar says so ("Replies are sent in Vietnamese"), reads
"Translating…" while it works, and the bubble keeps the person's own words
with "Sent to customer in Vietnamese" and the translated text beneath, which
is the after-the-fact check. A reply found to be in the client's language
already is sent as written. A translation that fails is not sent: the
composer says "Could not translate the reply. It was not sent." and keeps the
draft. There is no translate dialog.

**Sender view composer** (grouped emails from one sender): wording only.
Button **Draft replies** instead of "Prepare reply"; placeholder "What should
{agent} say?".

## 2. Details found in a message (CRM suggestions)

**Before.** Each fact the model found became a card under the message with a
title, a business line, a quote, a labelled Name field, Create / Cancel /
Always buttons and help text; an unowned phone number showed a link, **Clear
selection**, **Choose a record**, **Create** and **Cancel** as five stacked
controls; an unknown outcome asked the person to paste a CRM record link and
press **Confirm matching record**. One customer email produced three cards and
the conversation scrolled away.

**After.** One compact block under the message, captioned "Found in this
message", one row per detail, at most two lines on a phone:

```
Found in this message
👤 Jessica · new person at Harbour Holdings                      [Add] [×]
👤 maya@harbour.example · CC          Name [            ]       [Add] [×]
📞 +44 7700 900123 · whose number?   (Casey Morgan) (Harbour Holdings) (Someone else…)   [×]
📞 +44 7700 900456 · Casey Morgan's number                       [Add] [×]
📍 18 Market Street, Bristol · new address for Harbour Holdings  [Add] [×]
🏢 Harbour Expansion Ltd · new business                          [Add] [×]
```

- **Add** is one press and creates the record with the row's facts. **×**
  dismisses (the existing cancel). No **Always**: the API refuses it today,
  so the button only disappointed.
- A person whose name is missing (a CC) has a compact name box in the row;
  Add enables when a name is typed. Nothing invents a surname.
- An unowned phone or email ("needs a target") offers the likely owners as
  chips: the conversation's linked person, the business the message named,
  and **Someone else…**, which opens the existing record picker. Pressing a
  chip adds with that owner at once.
- A provider confirmation shows its one sentence with **Confirm** and **×**.
- A row that cannot be acted on shows one muted sentence in place of Add
  (connect a CRM, no access, cannot be added here, being confirmed by
  someone else, recheck) and keeps × where it may be dismissed.
- A row once added collapses to one muted line "Jessica · added"; a dismissed
  row disappears. An unknown outcome reads "Jessica · couldn't confirm it was
  added" with **Open records** and **×**. The paste-a-record-link form is
  removed from the conversation.
- The "Checking recent messages for new customer details…" notice at the
  bottom of the timeline is removed; it was status telemetry. The "could not
  be checked yet · Retry" line stays, small, because it carries a remedy.

## 3. Linking an address or number to a record

**Before.** "Assign address or number": a line "Only this address or number
will change.", a search, **Add person / Add business / Add location**, a
**Choose the exact address or number** button, and after choosing a result a
second step: "Assign casey@acme.example to Harbour Workshop? Other addresses
and numbers keep their assignments." with **Assign to Harbour Workshop**,
**Back** and **Choose the exact address or number** again.

**After.** The concept is called **link** everywhere ("Not linked", **Link**,
**Change**). The dialog is one step:

```
Link casey@acme.example to…                                             [×]
[🔍 Search people and businesses                                           ]
  Casey Morgan · Harbour Workshop              Suggested match
  Harbour Workshop                             Business
  Harbour Office                               Location
  ─────────────────────────────────────────────
  + New person "Harbour"      + New business "Harbour"
```

- Pressing a result links it and closes the dialog; the row behind it shows
  the new link. The call carries the revision and current target read when
  the dialog opened, as before; a refusal shows one line in the dialog
  ("This contact just changed. Try again.") and reloads the contact.
- Creating a record is offered under the results only once something has
  been typed, prefilled with the search text; a created record is linked at
  once. Location is offered only when the CRM maps locations.
- A contact with several addresses, opened without one chosen (`?link=1`),
  first shows its addresses as rows; choosing one goes to the search. With one
  address that step is skipped. There is no button to go back; closing and
  reopening is the way back.
- **Unlink** moves to the address row's **…** menu beside "Move to a new
  contact", with no confirmation: relinking undoes it.
- In the conversation's customer panel the address list reads
  `casey@acme.example → Casey Morgan · Change` and `+44… → Not linked · Link`.

## 4. A client's languages

**Before.** "Communication languages: These are handling rules for Clients.
They do not replace the client's CRM profile.", a chip list, an "Add a
language" select, a "Preferred language for replies" select, a two-option
radio group with two sentences each, and **Save client languages** with a
saved/changed-elsewhere notice block.

**After.** A `Languages` section that saves as it is changed:

```
Speaks      [English ×] [Vietnamese ×] [+ Add a language ▾]
Reply in    [Vietnamese ▾]            ← only with two or more languages
[ ] Only people who speak one of these languages may handle this client
```

Each change sends the whole policy with the revision the section last saw. A
refusal because someone else changed it reloads the live values and says
"Updated by someone else just now" once. No paragraph, no Save button.

The operator's own page, Admin › Clients › Languages & translation, takes the
same treatment: chips for the languages they speak, one select for the
language customer messages are shown in, one select for new conversations
(Keep original / Translate when I ask / Translate automatically), and for an
admin one switch "AI translation for this team" with a model select — all
saving on change, with no description paragraphs and no Save buttons.

## 5. Lifecycle stage editor

Each stage is one row: icon button, name, colour swatch, remove. The hex box
and the repeated stage-name label under each row are removed; the swatch
opens the OS colour picker. The dialog's help sentence stays.

## 6. The other UI of the same days

Reviewed as a first-time person, from the components and their English
strings. Each item names what is on screen and what it becomes; the rule is
the same as above.

### 6a. Email triggers and mailbox automation (#1323, #1330, #1333, #1334)

- **"What happens next" on an agent's Email received trigger** reads out the
  routing internals: "Default incoming action: No action", "Inbox folder
  action: Use default", "Inbox incoming action: This agent", "Explicit folder
  actions are preserved (3)", red conflict lines and two links. It becomes one
  line, shown only when somebody else already answers: "Lena already answers
  new email in Inbox. [Let Fin answer instead]" — one press moves it.
- **Automatic replies took four presses by the same person**: pick "Reply
  automatically", Save, land on "Automatic replies are off", press "Review
  reply permission", choose a duration, press "Allow automatic replies". For
  the owner, Save is the approval: the editor says "Fin will reply to
  anna@x.com from you@y.com, in the same email thread. It never copies anyone
  in or starts new emails." with "Allow for [30 days ▾]". The separate review
  stays only for a reply an agent asked for: "Fin asked to reply automatically
  to anna@x.com. [Allow] [Decline]".
- **"Only reply to"** offers "Any sender · review only" beside addresses. It
  becomes "Reply only to emails from" with addresses only; help "Replies are
  sent from you@y.com."; the intro "Choose a mailbox and what Fin does when
  email arrives."
- **Folder actions** list every folder with an "Inherit" menu and a Save.
  It becomes one row "Whole mailbox: [Fin ▾]" plus "Different for a folder…
  [Add]" listing only the exceptions; "Inherit" reads "Same as whole mailbox".
- **Cancel and × on the trigger editor** behave differently (Cancel discards,
  × keeps). Both discard.
- **Publishing, then sharing** ("Review published sharing" → "Share published
  body with project", three sentences of mechanism). Button "Let {project}
  read this"; title "Let everyone in {project} read version 3?"; body
  "They'll see the text below, and email replies you've allowed can quote
  it. Drafts and the files it came from stay private. You'll be asked again
  when you publish a new version."; buttons Share / Stop sharing.

As built, where the design left a state open:

- The Inbox line has two cases the sentence does not cover. A mailbox reader
  blocked by an explicit Inbox No action reads "New email in Inbox is set to No
  action." with the same press. Another Clients responder is named the same way
  but links to the Clients roles instead of a press, because setup never
  replaces a Clients responder. The press is offered only to a person who can
  manage the mailbox, and the same line replaces the conflict text on a PA
  watch's row and detail page.
- Save in the editor grants without project information. Choosing project
  information stays on the trigger page, whose one press (Allow automatic
  replies, with Allow for) serves any state where replies are off. A refused
  approval keeps the editor open with its reason; Save again reuses the watch.
- Reply only to emails from appears only for Prepare a reply and Reply
  automatically; a Review watch reads every sender.
- The mailbox section keeps its title, Folder actions, and every choice saves
  when it is made; choosing a folder's default again removes it from the list.
- The Edit trigger dialog saves as it changes (§7), so the Cancel/× item
  became Close with one save status. Reply automatically and its duration can
  only be chosen on a create, because an Edit keeps the saved mailbox, address
  and behaviour; the owner's approval is therefore part of Create trigger, and
  the trigger page's Allow covers a later re-approval. A create keeps its
  draft when closed.
- The calendar note saves on blur or a starter pick, never on a pause, because
  each change re-grants for 30 days; a note left empty is held with its rule.
- The sharing button falls back to "Let the project read this" until the
  project's name has loaded; the dialog keeps its Close button.

### 6b. Agents, skills and apps (#1349, #1299, #1312, #1309, #1329, #1341)

- **The agent's Skills tab** is a policy editor: a mode dropdown, a per-skill
  dropdown with seven states, a "Default skill" list and Save. It becomes one
  switch per skill, "Fin can use this", saving when pressed, with a second
  switch "Read it at the start of every task" once on. Defaults are switches
  already on, marked "Added by Nessie".
- **App trust** has three vocabularies (trust levels, catalogue flags,
  curation labels) and every imported app repeats "Not currently approved by
  Nessie." under a chip that says so. One chip: "Reviewed by Nessie" (with the
  date and a link to the review), "Made by Nessie", "Not reviewed" or
  "Blocked"; help for Not reviewed: "Nessie hasn't checked this app. Connect
  it only if you trust who made it." The repeated line goes.
- **An agent's email address** uses checkboxes ("This agent has an email",
  "Can send emails") and a three-step naming ("Choose an address label" →
  "Preview address" → "Proposed address"). A switch "Email address"; one field
  "[fin]@acme.team.nessie.works" with live "Available" / "Taken"; a switch
  "Can write emails for you to send" with help "You press Send on each one."
- **Agent mailbox wording**: title "Fin's inbox"; spam restore reads "Restore
  to Inbox: future mail from this sender skips Spam."
- **Using a personal ChatGPT plan for scheduled tasks** asks three times
  (allow here, allow on the computer, check again). One switch per agent,
  "Let Fin's scheduled tasks use your ChatGPT plan while your computer is
  on"; while the computer must still agree, "Waiting for you to allow it on
  Studio Mac", refreshing by itself; no "Check again". On the connection row,
  "Requests at once" moves under an Advanced fold; "Open executor" reads
  "Open computer" and "Paired executor" is the computer's name.
- **Invitation rows** with no team name read "You're invited to Team · Acme";
  they read "You're invited to a team in Acme".
- The design standard still says built-in agents are not a scope (line 689)
  under the tabs #1349 shipped; the stale bullet is removed.

### 6c. Chat: steering, thinking, folding (#1257, #1265, #1261)

- **Two composers reach a working agent**: the chat's ("Message Fin — it
  reads this at its next step") and the thought-process dialog's ("Steer Fin
  …", with an audience note, a files refusal and a "Send to the chat"
  recovery). The thought-process composer stays, since that is where a person
  watches the agent think, but it is named the same way — "Message Fin" — with
  one short line "Fin reads this at its next step · kept in its thought
  process" and nothing else around it.
- **Three ways into the same thread**: the thinking bubble gains a third
  button, "Message Fin", that only focuses the composer already on screen.
  The bubble keeps Pause and Stop; the slim row above the composer, "Fin is
  answering in a thread · Open thread", stays; the placeholder is "Message".
- **The answer a person came back for is folded**: the newest long message
  opens folded, and a message they watched arrive collapses as soon as
  somebody else writes. The newest message in a conversation never folds and
  nothing collapses while it is on screen; only older messages fold.
- **An approval card offers two ways to approve** (an Approve | Reject
  toggle and an "Approve action" button). One primary button named for the
  action ("Send", "Approve") and one secondary "Cancel".

### 6d. Computers (#1280, #1278)

- Every row carries a "Private | Team" toggle, untrue when people or
  projects have access, and sits inside a row that opens the computer. The
  column reads the truth — "Only you", "You and 2 people", "Everyone in
  Acme" — as a menu with "Just me", "Everyone in {team}" and "Manage
  people…" (the People tab, where the same switch already lives).

### 6e. Billing region and credits (#1259, #1267, #1273, #1282, #1285)

- **Choosing the region** is cards, Save, then a dialog "Set the billing
  region … [Set to Europe]", and the explanation is out of date. One button
  per region, "Bill in euros (EUR)", with "This can't be changed later."
  above it and the copy "Credits, phone numbers and texts are charged in this
  currency." Once set, the permanent section goes; "Billed in EUR" sits
  beside the balance.
- **Three currencies at once**: "€50.00 buys ≈57,320 credits (≈ US$57.32)",
  "1 EUR ≈ 1,146 credits", "1,000 credits always equal US$1.00". For GBP and
  EUR organisations no USD figure is shown: the offer reads "€50 — about
  57,000 credits", the balance "€42.18 left (about 48,300 credits)", and the
  rate once, in Buy credits: "Today's rate: €1 ≈ 1,146 credits".
- **Automatic top-up** is a data sheet (status, payment method, charged this
  month, cap, option cards, a four-cell grid, a rate line, three buttons).
  Each option is one sentence — "When credits fall below €10, add €50 (about
  57,000 credits). At most €200 a month." — then one button; "Charged this
  month" appears only once it is on.
- Money is written one way: "€4.00 a month per number", never "EUR 4.00".

### 6f. SMS numbers (#1251, #1255, #1331)

- **Several numbers mean several payment sections**, each with "Open secure
  payment", "Cancel number request" plus a confirmation, three paragraphs, and
  a "Check status" button beside a status that refreshes itself. One line at
  the top ("Each number is paid separately: 3 payments of £4.00 a month.
  Texts are paid from team credits."), then one row per number — "+44 7700
  900123 · £4.00/month [Pay]" becoming "Added ✓" — "Don't add this number"
  without confirmation while nothing is paid, and no Check status.
- **Naming numbers is a whole wizard step** although optional. A "Name
  (optional)" field appears beside each ticked number on the choose step, the
  priced button moves there, and the step goes.
- **The search button** under "Digits to include" says "Show other numbers".
  With digits typed it reads "Find numbers with 8888"; empty, "Show different
  numbers".
- **A member's credit refusal** shows the sentence, UOA's request button and
  a "View credits" button to a page they cannot act on. The sentence and one
  button, "Ask for credits", which becomes "Your billing manager has been
  told."

### 6g. Mobile (#1325)

- "Unable to connect / Check your internet connection, then try again." blames
  the person's network when Nessie is down. "Can't reach Nessie / Check your
  connection, or try again in a minute."

## 7. Nothing needs a Save button

The owner's rule: everything is saved automatically. The standard now says
so in full ([design system → "Settings save as they change"](../standards/design-system.md));
this section lists every persist button a read-only audit of the admin found
on 2026-10-15 and what each becomes. The mechanism is one hook and one
status line — `admin/src/hooks/useAutosave.ts` and
`components/shared/SaveStatus.tsx` — never a second pattern.

**How a control saves.** A switch, select, chip, colour or picker saves on
change (`save`). A typed field saves when the person leaves it, presses
Enter in a single-line field, or stops for 800 ms (`saveAfterRest` /
`flush`), and is flushed when the control leaves the screen. An endpoint
that takes the whole object is sent the current object, merged one request
at a time. A revision guard sends the last revision read; a 409 reloads the
live values and the status line says "Updated by someone else just now". A
change that makes the object invalid is held with its rule shown inline
until it holds. A one-field rename is inline, no dialog. Dialogs that only
edited settings become sections of the page they were opened from, or keep
their frame with a Close and no Cancel. No Discard, no "Unsaved changes", no
leave guard.

**What keeps a button** (named for what it does, never "Save"): creating
(Create, Add, Connect, Publish, Send, Schedule, Create trigger, Create
task); a secret submitted whole (Change password, Connect HubSpot, the
browser key, APNs/FCM files, Save secret → "Add secret"); an irreversible or
consented act (billing region, purchases, ownership transfer, delete,
archive, "Show to everyone"); editing text others already read (a posted
message, a comment: Save and Cancel stay); an assistant's proposal (Apply);
a review the server drives (CRM confirmation, profile setup "Apply reviewed
additions", app curation "Save and check" → "Check"/"Apply"); the end of a
gesture (Use photo, Use avatar, Use this folder → the pick itself saves).

### 7a. Settings, Clients and admin surfaces (tranche S1)

| Today | Becomes |
|---|---|
| Customer records setup `/comms/crm-settings` "Save" | Provider radio saves on choice; DeepCRM mapping names save on blur; HubSpot token keeps **Connect HubSpot** (secret). The verification refusals show on the status line. |
| SMS number "Edit number" dialog "Save changes" | Name and description save on blur inside the dialog; Close only. (Owned by the billing-sms implementer.) |
| Rename list / Rename campaign / Rename computer / Rename conversation dialogs | Inline rename on the name itself (press, type, Enter/blur). Campaign name already has `SavedTextField`. |
| Mail "Folder actions" and "Mail updates" Saves on an account page | Whole-mailbox agent select and per-folder exceptions save on choice; poll interval saves on blur. (Owned by the email-triggers implementer.) |
| Browser homepage "Save" / "Clear" | Saves on blur/Enter; the lock already saves on press; Clear becomes an × in the field. |
| Calendar assistance boundary "Edit → Save/Cancel" | The note saves on blur; the 30-day re-grant happens when the note changes. |
| Organisation "Save name" | Saves on blur/Enter (relayed to UOA once per commit). |
| Team "Save" (name + address) | Name on blur/Enter; address on blur with its consequence line shown first and a one-press **Change address** confirm, because the old hostname stops working. |
| Organisation theme "Save theme" / "Reset to saved" | Colours save on pick (debounced 800 ms while dragging); the live preview is the saved state. Contrast failures hold the write and say why inline. |
| People "Member details" dialog "Save changes" | Role select saves on choice; team checkboxes save on press. Close only. |
| Model choices "Save"/"Discard", profiles dialog "Save", installation levels "Save levels" | Levels save on change; "at least one level on" is held inline; numeric fields on blur; profile fields on blur/choice. |
| Credit budgets "Save budget", storage quotas "Save storage limit" | New budget keeps **Add budget**; editing a budget's mode/limit saves on change; a storage limit saves on blur. |
| Status detail "Save status" | Label on blur, emoji on pick, clear-after on choice. |
| Announcements strip "Save strip", article "Save article" | Text and link save on blur; "Show to everyone" stays a switch (consented). Article: title/body save on blur, Published is a switch; create keeps **Create article**. |
| Platform skills "Save details" (details and categories) | Fields save on blur/choice; the endorsed tick is a switch; create keeps **Write instructions**. |
| HubSpot sync "Save directions" | Direction choices and field mappings save on change; Preview reads the saved state as before. |
| App transport "Save method" | The select saves on choice. |
| Agent Store listing "Save", item text "Save"/"Cancel" | Listing fields save on blur; the item text saves after rest and on blur (it is a draft under review, not published). |
| Translation settings and client languages | Already converted by the languages implementer. |
| Client record Details "Save" and its draft (`crm-records/CrmRecordForm.tsx`) | Each field saves on its own through the record PATCH with the record, authority and schema versions, read again after each write: picks at once, typed and multi-part fields after a rest, on leaving or on Enter. Rules are held on the field; a DeepCRM confirmation shows above the fields with Confirm; a version refusal reloads the record. Adding a record keeps its draft and **Create**. |
| Dead: `BudgetDialog`, `billing.seats.save`, `sms.saveService/saveAssignment/saveDraft`, `agents.saveChanges`, `channels.settings.save`, `modelTiers.settings.save` | Delete. |

### 7b. Agents, channels, projects, triggers (tranche S2)

| Today | Becomes |
|---|---|
| Agent page "Save changes" bar (Instructions, Settings) + "Discard" + leave guard | Name, role, speaking style, effort, context strategy, model save on blur/choice. Instructions and manner autosave after rest; a `AGENTS.md`/`personality.md` version is minted when the person leaves the tab or stops for ten minutes (server collapses saves inside the quiet window). The Design Assistant's edits stay a proposal until **Apply** (unchanged). Name and model rules are held inline. |
| Ticket dialog "Save changes" | Title on blur/Enter, description after rest/blur, priority/due date/type/epic/labels/assignee/column on change — each its own write, each refusal on its field. Create keeps **Create task**. Close only. |
| Edit trigger dialog "Save changes"/Cancel | Fields save on change (a schedule re-arms once per committed field, not per keystroke); create keeps **Create trigger**. (Owned by the email-triggers implementer, who also drops the × / Cancel distinction.) |
| Channel Details General "Save", Responses "Save" | Name on blur (server validation shown on the field), topic/description after rest, visibility on choice with its consequence line first; the decision policy's guidance after rest, confidence on change, reactions on change. |
| Project General "Save changes" | Name/description on blur, visibility on choice with its consequence line. |
| Space settings dialog "Save"/Cancel, Folder settings "Save" | Name/description on blur; visibility, restrict and members on change; folder rename inline. |
| Board watchers "Save watchers"/Cancel | Each pick or removal writes the list. |
| Specialist relationship dialog "Save" | Purpose after rest; the delegation switch on press; create keeps **Add specialist**. |
| To-do template editor "Create template" while editing | Fields and steps save on change; create keeps **Create template**. |
| Checklist "Save title/step/result" | On blur / Enter. |
| Linear boards "Save Linear boards" | Routes save on change, with the consequence sentence shown above the controls. |
| Task sets "Save configuration", "Save item" | Fields on blur/choice; mapping text after rest; create keeps **Create**. |
| Workflow designer "Save" | Autosave is already on; the button remains only to create a new workflow and reads **Create workflow**. |
| Memory correction "Save draft" | Keeps a button, renamed **Propose correction** (it creates a draft revision). |

### 7c. Documents and dashboards (tranche S3)

| Today | Becomes |
|---|---|
| Documents page editor "Save version" (+ local draft) | The body autosaves to the server after rest (through `useAutosave`, the standard's one mechanism: it serialises the sealing save behind the last autosave, which the unused `useDraft` server lane could not); a `KnowledgePageVersion` is minted on Publish, on leaving the editor, or after ten quiet minutes, never per save (server-side quiet-window collapse). "Name this version…" lives in the More menu for a deliberate snapshot with a comment. |
| Markdown file "Save new version" | Same: autosave the text, version on leave/quiet; keep the `baseVersionId` guard. |
| Dashboard "Edit layout → Done" | Layout saves at the end of each drag or resize with `If-Match`; a `DashboardVersion` is minted when the person leaves edit mode or after ten quiet minutes. "Done" only leaves edit mode. |
| Spreadsheet "Save version" | Stays: it names a restore point; cells already persist. |

### 7d. Left for later

- Platform Skills still edits through the page editor's submit path and shows
  "Save version"; it takes the documents' autosave when its editor is unified
  with theirs.
- Clients › Contacts and Contacts › Records remain two lists of people (see
  "The journeys" above); merging them is its own piece of work.
- The "Send to the chat" receipt of a thought-process steer is still returned
  by the server though the client no longer reads it.

## Specs amended by this change

- [Inbox §5 Composer](2026-09-28-comms/inbox.md) — the toolbar, the ✨ menu,
  Send's label, Save as reply's new home.
- [Clients identity assignment](2026-10-15-clients-identity-assignment.md) —
  one-step link, Unlink in the row menu, the "link" vocabulary.
- [Contact identities surfaces §3, §5, §7](2026-09-28-comms/contact-identities/surfaces.md)
  — the Languages section and the link dialog.
- [Clients translation](../standards/clients-translation.md) — save on change,
  automatic outbound translation in place of the reviewed dialog.
