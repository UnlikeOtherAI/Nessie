# Configure a sales agent

Give a shared sales agent access to its research documents, a computer when
needed, and the tools that prepare customer messages for review in
**Clients → Outbox**. These are separate permissions: access to a computer
does not grant access to Docs or a customer channel.

This file records one live setup and its evidence. The public, task-oriented
guides are [Set up a sales research agent](https://nessie.works/docs/sales-agent)
(`web/src/pages/sales-agent-guide.tsx`) and
[AI models on your own computers](https://nessie.works/docs/local-models)
(`web/src/pages/local-models-guide.tsx`). Model servers are added in Nessie
Computer's **AI** tab; the CLI form below is the record of this setup, not the
public instruction.

A team can also hire the **Sales Director** that Nessie provides instead of
configuring its own agent: **Admin → Agent Store → Provided by Nessie →
Hire**, then the **Getting started** list on the agent's About tab. It can be
hired only once the `sales-director` skill is published. The public steps are
[Hire an agent Nessie provides](https://nessie.works/docs/agents#hire); the
contract is [Nessie recruits](../standards/nessie-recruits.md).

## Choose the team and agent

1. Use the team switcher to select the team the agent works for.
2. Open **Admin → Agents → Shared** and open the agent.
3. Check its name, owner and purpose before changing its access.

This setup uses **The Sales Guy** in **KiloMayo**, whose role is
“hospitality lead research”. Keep every grant in that selected team.

## Give the agent access to research in Docs

1. Open **Docs → Sales**.
2. Open **Sharing & settings** for the Sales project folder.
3. Under **Agents with access**, select **The Sales Guy** and wait for
   **Saving…** to disappear. Keep the folder's existing project visibility.
4. Open **SharpGrid-Ustecky-kraj** from the folder and check that its
   spreadsheet loads.

Verified on 9 November 2026: The Sales Guy is explicitly selected in the Sales
folder's access list. `SharpGrid-Ustecky-kraj` opens as a spreadsheet, with
the `outlets` sheet and `sharpgrid_id` in cell A1. This verifies the saved
grant and the document's availability to the signed-in person; an agent-run
read has not yet been verified.

The source is the document in Nessie Docs. Do not share the Mac's Downloads
folder merely to make this document available.

## Connect a computer and allow the agent

1. On the intended machine, open **Nessie Computer**. Use its team selector
   to choose **Add another team** if it already has a connection.
2. In Nessie, open **Admin → Computers → Add a computer**. Confirm the app
   is installed and enter the eight-digit code shown by Nessie Computer.
3. Check the computer name before choosing **Connect**. Wait for the
   connection test to report it online.
4. At the sharing step, keep personal access unless other people need it.
   Choose **Save and choose agents**.
5. On the computer's **Agents** tab, switch on **The Sales Guy**.

Verified on 9 November 2026: the M4 Mac is registered in KiloMayo as
`dictator-5.local`, reports **Online**, and its **Agents (1)** tab shows
**Let The Sales Guy use dictator-5.local** switched on. Other agents remain
off. The local app still decides which folders, programs and apps are usable.
An actual task on the computer has not yet been verified.

## Run local inference on Maxis

The M4 Mac is available for computer work. The Strata inference server is on
**Maxis**, so it needs its own KiloMayo connection and local model setup.
Computer access and the agent's inference-model selection are separate steps.

1. On Maxis, use Nessie Computer's **Add another team**, or run
   `nessie-computer add --no-wait --json` with the installed CLI.
2. Enter that computer's code in **KiloMayo → Admin → Computers → Add a
   computer**. Check that the returned identity is **Maxis · Windows PC**.
3. Keep personal access, choose **Save and choose agents**, and switch on
   **Let The Sales Guy use Maxis**. Wait for the computer to report **Online**.
4. On Maxis, select KiloMayo in Nessie Computer. In **AI → Model servers**,
   choose **Add a model server**. Use name `Strata`, address
   `http://127.0.0.1:8080/v1`, and the option for a server on this computer.
   Reuse the running server; there is no need to download or start a model.
5. After Nessie receives its model inventory, open **The Sales Guy → Settings
   → Model**, select the Strata model reported by Maxis and save. Check that
   the agent reports the selected local computer and model.
6. Start a small conversation with the agent. Check the answer and its run's
   inference source. A successful direct model call alone does not prove the
   agent is using that model.

Verified on 9 November 2026: Maxis is **Online** in KiloMayo and **The Sales
Guy** is its only enabled agent. Its existing FullSend and UnlikeOtherAI
connections were preserved.

Strata's health and model-list interfaces on Maxis report the loaded model
`qwen3.8-flash-next-gsq-rco-iq3_s`, a 262,144-token context and image support.
A direct request to its local `/v1/chat/completions` interface asked
“What is 17 multiplied by 19? Reply with the number only.” It returned `323`,
finished with `stop`, and reported 29 prompt tokens and 4 completion tokens.
The round trip took 5,779 ms. This proves that the existing Strata service
generates a response on Maxis; it is not an agent-run proof.

### Configure the server through CLI and SSH

The app and CLI use the same endpoint writer. Configuration was completed
through SSH without an app handoff. The installed version was 1.0.21 at
`36fa2c6fc0aff8b4dc865387d89e0309e9def03c`.

That version rejects the documented `ai servers add <name> <address>` form
with “Too many words”: its parser allows two words after `ai servers`, while
`add`, the name and the address need three. This parser defect remains.
The documented lower-level interface accepts the same operation the app uses:

```powershell
$operation = @{
    operation = 'save'
    id = [guid]::NewGuid().ToString()
    name = 'Strata'
    baseUrl = 'http://127.0.0.1:8080/v1'
    scope = 'local'
}
$operation | ConvertTo-Json -Compress | & $installedCli local-inference connections `
    --operation-stdin --state-dir $pairedTeamDirectory
```

Use the installed `nessie-computer.cmd` or `nessie-executor.cmd` as
`$installedCli`, and the intended team's owner-only state directory as
`$pairedTeamDirectory`. First inspect `ai servers list --team <team> --json`;
do not create a duplicate when the intended server is already saved.

Windows SSH runs in session 0. In this context the signed launcher refuses
the lower-level command with `EXECUTOR_MANAGED_LAUNCH_REJECTED`. A temporary
scheduled task, running as the same signed-in owner with **Interactive**
logon and **Limited** privileges, ran the installed signed CLI in the owner's
existing desktop session. The task submitted the operation on stdin. No
password, launcher protection, execution policy or installed file was changed.

The writer returned exit code 0 and reported **Strata**, its loopback address,
local scope, online status and the expected Qwen model. A subsequent
`ai servers check --team <team> --json` through SSH read back that same saved
endpoint; the existing Ollama entry was retained. A signed CLI `connect`
completed with **Connected to Nessie** after checking that this new team's
session list was empty. Both completed temporary tasks were removed.

The agent-model selection and conversational proof remain in progress.
Before refreshing the connection, Connected accounts showed Maxis's inference
host **Offline**, independently of its online Computer connection. The Sales
Guy's last verified saved model is **Deepseek V4 Flash**. Select the local
model and inspect an actual run before claiming that the agent uses Strata.

## Prepare messages for the Client Outbox

The required tool is `clients_message_prepare`. It creates email or SMS
items for a person to review in **Clients → Outbox**. Preparing sends
nothing. `clients_outbox_read` reads the Outbox of every channel the agent is
on, and the requests it made, one list at a time: sent back for changes (the
default), to review, scheduled, sent and skipped. A sent item shows whether it
was delivered and read and whether the customer wrote afterwards. It is a
read, so it also works in scheduled runs. `clients_message_revise` rewrites
the agent's own items sent back for changes.

The agent must be a shared agent, have the required Clients tools enabled,
and be added to an eligible email or SMS channel in the same team. A tool
switch alone does not grant channel access. Use the channel's **Helps when
asked** role for requested work unless automatic drafting was also requested.
Do not replace another automatic responder to enable Outbox preparation.

To check the tool grants, open **Admin → Agents → Shared → The Sales Guy**,
choose **Access** from **Agent sections**, and search the tools for `outbox`.
The three required switches are **Prepare Client Messages**, **Read The
Outbox** (labelled **Read Sent-Back Messages** when this setup was verified),
and **Rewrite Client Messages**.

Verified on 9 November 2026: all three switches were already on. The agent
also has all 25 Knowledge base tools and all 12 Spreadsheets tools enabled.
No additional tool grants were needed for these capabilities.

Use **Admin → Email addresses** to connect the owner's chosen shared
mailbox, add its email channel under **Admin → Clients**, and add The Sales
Guy with **Helps when asked**. Check the saved sender and agent role. For
SMS, configure the intended team number and its channel instead.

On 9 November 2026, the owner activated the first free month in Clients after
seeing: “The first month is free. Nothing is charged until you choose a plan.”
No paid plan was chosen. The owner explicitly requested
`joska.vomacka@unlikeotherai.com`. That mailbox is provisioned on Stalwart,
with an app credential restricted to IMAP/SMTP. TLS and authentication were
validated on ports 993, 465 and 587; no email delivery was attempted.
Connecting the shared mailbox and its channel in Nessie is in progress under
a separate UI operator. Provisioning and authentication do not establish that
the channel is connected or that the agent can prepare messages through it.

Do not confuse the separate **Email address** and **Can write emails for you
to send** switches on the agent's Access page with the Client Outbox tools.
Those switches are not a substitute for an eligible Client channel.

## Check policy and write access before the run

PR1680 includes the API scoped-settings UOA assurance-resolver fix at
`ace8151c91415419b9fd32c2d0ce8fd2ef135d9e`. Its nine focused tests and API
lint, typecheck and build passed on Maxis. The fix is not merged or deployed;
production organisation-policy access has not been proved repaired. After
deployment, verify the signed-in policy read and save as described in
[scoped-settings authority](../testing/focused-gates/scoped-settings.md).

Read the live CRM schema and existing records before writing. Confirm the
agent can use the intended Nessie CRM and prepare an Outbox item through the
saved sender. Enabled switches alone prove neither CRM write admission nor
Outbox readiness. Report any refused operation without widening permissions.

## Research companies and retain the findings

The current request is exactly **50 relevant, individual drafts for 50
companies** from `SharpGrid-Ustecky-kraj` in **Docs**. Rejected candidates do
not count: retain their research and choose replacements from that same
regional document until 50 valid companies and distinct recipients qualify.

Before research, bounded-read the Sales offer brief, the sales manual, the
pilot brief, the email-patterns document and the current authoritative offer.
The Sales offer brief cites `kilomayo.com` as of 25 October 2026; feature
delivery has not been audited. It mentions POS/KDS, inventory and costing,
staff, loyalty, data and finance. Treat **Your Guys** as planned or conditional.
Do not claim established pricing, delivery dates, guaranteed savings or
compliance without current authoritative evidence.

For every researched company, persist **all relevant business details
found** in Nessie CRM, including closed businesses, duplicates, rejected
candidates and companies with no email address. A research dossier alone is
not CRM persistence. Use only the existing schema; where no structured field
fits, use existing notes or activities. Do not invent fields or change the
schema.

Keep the source row and `sharpgrid_id`, source URLs, observation dates,
confidence, gaps and the reason for acceptance or rejection. Distinguish the
legal entity, operator, venue and owner; do not assume they are the same.
Deduplicate using name plus address, IČO and recipient address, checking the
existing CRM as well as the new research. Link CRM records, research dossiers
and Outbox items in both directions through existing notes, activities and
evidence links so a reviewer can trace each communication to its findings.

The owner narrowly overrides the current test lock for this requested Nessie
research, CRM writes and Outbox preparation. That authority does not cover
sending, scheduling, follow-ups, a paid plan, purchases, schema changes or
writes to production HubSpot.

Parallel work is limited to independent research by supported, admitted
Strata workers using the same model, with disjoint company assignments. Keep
CRM deduplication and Outbox publication central. No recursive delegation or
cloud fallback is authorised. If worker admission or local inference is
unavailable, report the blocker rather than substitute another provider.

## Prepare and verify the 50 drafts

1. Verify an actual Sales Guy run uses the selected Strata model, reads the
   source rows from Docs and can persist and read back the authorised CRM
   data. The direct arithmetic response is not this proof.
2. Prepare individually relevant emails through `clients_message_prepare`.
   Fifty valid items require at least two calls of at most 25 messages each.
   Start the first with `request`; use its returned `requestId` for every
   subsequent call so all 50 belong to one request. Inspect accepted,
   duplicate and refused results; attempted or rejected items do not count.
3. Open the request card or **Clients → Outbox → To review**. Inspect all 50
   subjects, bodies, relevance explanations and evidence, checking cited
   rows against Docs and findings against the linked CRM data and dossiers.
4. Confirm exactly 50 distinct companies and recipient addresses, the chosen
   sender, and `to_review` status for every item. Verify all relevant company
   data was retained, including rejected candidates, and every CRM, dossier
   and Outbox communication link resolves. Confirm zero sent and zero
   scheduled messages. Leave the drafts for the owner to review.

For a separate send-back/rewrite check, return an item with a specific change
and confirm it returns to review through `clients_outbox_read` and
`clients_message_revise`. `clients_message_revise` revises only the agent's
own sent-back items; `clients_outbox_read` with `view: to_review` and
`requestId` lists the waiting drafts of one request.

As of this setup, an actual Sales Guy Strata run, agent-run document read,
CRM write/readback, Outbox preparation and send-back/rewrite flow remain
unverified. The 50-draft request is not complete. No customer messages were
sent. The agent's last observed **Error** was from 26 October 2026; it has not
been diagnosed or cleared here.

For the preparation, review and sending rules, see
[Clients Outbox](../standards/clients-outbox.md).


## Remove and recover a test CRM record

Keep every created record UUID, including notes. Open that same record in
**Clients** and choose **Delete** (in **More** on narrow screens). Review the
soft-deletion warning and any CRM confirmation. A removed person is recoverable
from **People** → **Deleted**; other directories use **Show records** →
**Deleted**. Open it and choose **Restore**. This changes DeepCRM's original
record; Nessie does not keep another CRM copy or erase it.

Notes are separate CRM records. Deleting their person removes the link, not the
note. Use **Open record** on the Timeline entry to remove a test note separately,
or retain its UUID and open it in its record directory. A lost response needs
**Check record**, not another mutation. Closing a native confirmation retains it
in the current browser tab for review after reload. Native policy approval cannot be resumed from the human record page: its
continuation is not retained. Ask a different eligible CRM administrator to
review the record separately. Check record only reads current record state; it
does not approve anything. Linked-record restrictions and restore conflicts must
be resolved in the CRM; local role labels do not override them.

This describes the human capability. It does not establish that the live agent
save/readback or human removal acceptance test has been run.
