# Support mail and arrival events — production verification

This record captures the UnlikeOtherAI team's mail setup and the 13 October
2026 change to draft suggestions only. Agents must not send mail automatically.
They judge whether a message warrants attention and propose an unsent draft
for worthwhile mail; unsolicited promotions and spam do not merit a reply.
Provider-labelled Spam/Junk is excluded before unattended agent work. Mail
runs are quiet by default when nothing needs a decision or when they complete
the user's standing instruction. For Ondrej, job offers are marked read with
no further action or notification; their meaning is judged by the model.
Folder action settings inherit the mailbox default, disable work, or choose an
already authorized agent. Provider Spam/Junk defaults to no action. IMAP Inbox
keeps IDLE; non-Inbox folders establish content-free baselines and reconcile at
the account interval. Only new UID ranges in the same UIDVALIDITY are delivered;
enabling a route or transferring ownership never replays old folder history.
Live acceptance is recorded in the delivery evidence outside disposable
worktrees. Follow
[connected mailboxes](../connected-mailboxes.md) for the product contract.

## Scope and configuration

- Team: UnlikeOtherAI (`81d9f0e0-8bbe-43f1-a067-735bab265e0a`).
- Domains: `nessie.works`, `deepwater.live`, `deeptest.live`, `salesnerd.live`,
  and `unlikeotherai.com`.
- Independent shared mailboxes: `hello@`, `support@`, and `sales@` on each
  domain, fifteen in total. All fifteen were connected through the production
  address-and-app-password flow and their controlled setup messages were
  visible in the corresponding Nessie inboxes.
- Support agent: `0147b9e3-99d8-40d8-94bd-5df8bdf3a778`, model
  `deepseek-flash` (DeepSeek V4.1 Flash), shared with the team. Its tool
  categories are restricted to Clients. All five responder grants use
  **Drafts for approval**. Its instructions require model judgement of the
  actual message, an unsent draft for substantive requests, and no automatic
  sending or cross-channel workaround. The previous automatic helper reply
  was superseded before any test reply was sent.
- The existing `ondrej@unlikeotherai.com` mailbox passed authenticated IMAP
  and SMTP probes using a dedicated app password. Its primary password was
  preserved. It was connected privately as **Business email** using only its
  address and app password; the live inbox loaded successfully. Its connection
  is `74312ec9-4e8f-40fb-9c00-29aed579ffbb`, private to Ondrej, with access
  granted only to his Personal Assistant.
- `jakub@unlikeotherai.com` received a dedicated mail-app password which passed
  IMAP and SMTP authentication. Its primary password was subsequently reset at
  the user's request; both primary and app passwords passed public TLS IMAP
  and SMTP authentication and are saved in the private Desktop file. Its
  temporary private connection under Ondrej and immediate transfer to Jakub
  completed through the production UI. Connection
  `0816338b-3935-4664-ad2c-5e984e199630` changed owner to Jakub, incremented its
  ownership revision to one, and retained the sealed provider credential.
  The audit recorded success and the former owner's settings page refused
  access. Jakub's own authenticated browser session was not impersonated.
  The recipient does not accept an invitation: the owner
  selects a real person from the selected-team roster in the shared recipient
  picker and transfers ownership directly.
- The requested Personal Assistant notification scope is exactly
  `ondrej.rafaj@gmail.com` and `ondrej@unlikeotherai.com`. Fresh arrivals on both
  accounts produced private notifications and completed runs. The two active
  triggers now require substantive-mail judgement and draft suggestions only,
  keeping quiet for promotions. During the Spam/silent-outcome repair both
  triggers are temporarily paused, to prevent unwanted notices. They must be
  resumed and retested after the verified deployment. The fifteen shared team
  mailboxes are excluded.

The five support channels are active with complete initial history and healthy
sync. Controlled fresh arrivals reached all five and queued agent runs.
Those first runs exposed missing Ledger payer attribution before inference;
they sent zero replies and remain as failure evidence. Draft execution and
marketing suppression require the focused repair and fresh acceptance tests.

| Address | Clients endpoint |
| --- | --- |
| `support@nessie.works` | `05fcb6f7-a912-4e08-a4b7-40868a4dda77` |
| `support@deepwater.live` | `d54d7471-03e0-4f95-8a23-96dcc68ffb71` |
| `support@deeptest.live` | `76c0de9a-6bc9-4e48-92c7-19db7219cc62` |
| `support@salesnerd.live` | `ec288c5a-d051-4543-9db4-a3a8c86a27a5` |
| `support@unlikeotherai.com` | `21828cbf-6804-48e7-ac98-fb30f505c6ac` |

## Gmail infrastructure

The production Google OAuth client belongs to project `nessie-509313`
(`62822161273`). Its Gmail and Pub/Sub APIs were already enabled.
The following resources were created and read back:

- Topic: `projects/nessie-509313/topics/nessie-gmail-arrivals`.
- Authenticated push subscription:
  `projects/nessie-509313/subscriptions/nessie-gmail-arrivals-push`.
- Push endpoint and exact OIDC audience:
  `https://api.nessie.works/api/comms/webhooks/google`.
- Push identity:
  `nessie-gmail-push@nessie-509313.iam.gserviceaccount.com`.
- Gmail's `gmail-api-push@system.gserviceaccount.com` has Publisher only on
  this topic. Pub/Sub's service agent has Token Creator only on this push
  identity. The push identity has no user-managed keys.
- Retention: one day; acknowledgement deadline: thirty seconds; retry
  backoff: ten to six hundred seconds; no subscription expiry.

The topic, audience, and service-account environment values are present in the
verified API and worker deployment. A fresh Gmail message produced a validated
numeric-history notification, incremental sync, body-free receipt and event
dispatch in 4.232 seconds, independently of the ten-minute backup check. Its
body rendered in the authenticated inbox through exact-message search. Gmail
classified that controlled message as Spam; this proves push processing, not
Inbox placement. A business IMAP IDLE arrival was recorded in 1.427 seconds.

## Post-deployment acceptance checklist

1. Integrate and deploy the email responder and arrival-event implementation
   through the required green pull-request workflow.
2. Configure private Personal Assistant notifications for the two named accounts
   and verify fresh controlled arrivals, without granting Support access.
3. Read back the five active support channels with Support's draft role,
   checking the selected team, monitor, and agent authority.
4. Send fresh substantive and promotional controlled messages. Verify event
   wakes, successful model runs, substantive unsent drafts, model-decided
   no-reply outcomes for promotions, and zero outgoing SMTP messages.
   Verify provider Spam/Junk produces no agent run, and a job offer is marked
   read with no chat message, card, bell, or reaction. Manual mail reads and
   interactive assistant answers must remain available.
   Existing mailbox history must not start drafts or automatic replies.
5. Verify IMAP event ownership and the ten-minute reconciliation default;
   change and read back an optional per-account polling interval in the UI.
6. Verify authenticated Gmail notification ingestion and durable watch state.
   Microsoft native OAuth is not configured on this instance, so live Graph
   subscription acceptance requires that provider setup.
7. Connect Jakub's mailbox privately under Ondrej, transfer it to Jakub through
   the real-person recipient popup, and verify that the old owner loses mail
   access and prior grants and queued work cannot retain it.

Credentials and message bodies are excluded from this record. The requested
password file is stored privately outside the repository and worktrees.
