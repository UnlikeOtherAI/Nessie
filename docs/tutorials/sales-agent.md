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

The remaining setup is blocked on a sender and Clients activation:

- **Admin → Clients** shows **No channels yet**.
- **Add channel → Email** says **Your team has no shared email address yet**.
- Opening **Clients** shows **Try Clients free for a month**. No trial was
  activated during this setup.

Ask the owner which shared email address to connect and whether to activate
the trial. Then use **Admin → Email addresses** to connect the chosen mailbox,
add its email channel under **Admin → Clients**, and add The Sales Guy to
that channel with **Helps when asked**. For SMS, configure the intended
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
