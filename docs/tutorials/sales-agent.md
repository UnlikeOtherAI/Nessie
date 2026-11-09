# Configure a sales agent

Give a shared sales agent access to its research documents, a computer when
needed, and the tools that prepare customer messages for review in
**Clients → Outbox**. These are separate permissions: access to a computer
does not grant access to Docs or a customer channel.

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

The agent configuration is still in progress. Maxis's installed CLI 1.0.21
rejects the documented `ai servers add <name> <address>` form with “Too many
words”. Its lower-level endpoint-configuration commands return
`EXECUTOR_MANAGED_LAUNCH_REJECTED` in the SSH context. No launcher protection
or installed file was changed to work around this. The next step is to add
Strata through the app's **Add a model server** control on Maxis. The Sales
Guy's saved model remains **Deepseek V4 Flash** until the local model is
available and selected.

## Prepare messages for the Client Outbox

The required tool is `clients_message_prepare`. It creates email or SMS
items for a person to review in **Clients → Outbox**. Preparing sends
nothing. `clients_outbox_read` and `clients_message_revise` let the preparing
agent read and rewrite its own items sent back for changes.

The agent must be a shared agent, have the required Clients tools enabled,
and be added to an eligible email or SMS channel in the same team. A tool
switch alone does not grant channel access. Use the channel's **Helps when
asked** role for requested work unless automatic drafting was also requested.
Do not replace another automatic responder to enable Outbox preparation.

To check the tool grants, open **Admin → Agents → Shared → The Sales Guy**,
choose **Access** from **Agent sections**, and search the tools for `outbox`.
The three required switches are **Prepare Client Messages**, **Read Sent-Back
Messages**, and **Rewrite Client Messages**.

Verified on 9 November 2026: all three switches were already on. The agent
also has all 25 Knowledge base tools and all 12 Spreadsheets tools enabled.
No additional tool grants were needed for these capabilities.

Email setup is deferred at the owner's request until local inference is
proven. The sender and Clients activation still need setup:

- **Admin → Clients** shows **No channels yet**.
- **Add channel → Email** says **Your team has no shared email address yet**.
- Opening **Clients** shows **Try Clients free for a month**. No trial was
  activated during this setup.

When email setup resumes, ask the owner which shared email address to connect
and whether to activate the trial. Use **Admin → Email addresses** to connect
the chosen mailbox, add its email channel under **Admin → Clients**, and add
The Sales Guy to that channel with **Helps when asked**. For SMS, configure the intended
team number and its channel instead. Check the saved sender and agent role.

Do not confuse the separate **Email address** and **Can write emails for you
to send** switches on the agent's Access page with the Client Outbox tools.
Those switches are not a substitute for an eligible Client channel.

## Verify a complete run

After the sender is connected, ask The Sales Guy to read a small selection
from `SharpGrid-Ustecky-kraj` in Docs and prepare a message for review. Give
the document link and the intended sender. Check its cited rows against the
spreadsheet, then open **Clients → Outbox → To review** and inspect the
recipient, subject, body and evidence. Send it back with a requested change
and check that the revision returns for review.

An agent-run document read, an Outbox preparation and the send-back/rewrite
flow have not yet been verified in this setup. No customer messages were
sent. The agent's page also shows **Error** from its last activity on
26 October 2026; that status has not been diagnosed or cleared here.

For the preparation, review and sending rules, see
[Clients Outbox](../standards/clients-outbox.md).
