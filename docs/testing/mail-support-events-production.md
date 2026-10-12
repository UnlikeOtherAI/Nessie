# Support mail and arrival events — production verification

This record captures the UnlikeOtherAI team's mail setup before deploying the
responder and arrival-event changes on 12 October 2026. It distinguishes
provisioned resources from tested provider traffic at that point. Subsequent
live acceptance is recorded in the delivery evidence outside disposable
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
  categories are restricted to Clients. Its verification instruction is to
  reply once in the incoming conversation with `Hello, I'm a good helper.`
- The existing `ondrej@unlikeotherai.com` mailbox passed authenticated IMAP
  and SMTP probes using a dedicated app password. Its primary password was
  preserved. It was connected privately as **Business email** using only its
  address and app password; the live inbox loaded successfully. Its connection
  is `74312ec9-4e8f-40fb-9c00-29aed579ffbb`, with no team or shared-agent grants.
- `jakub@unlikeotherai.com` received a dedicated mail-app password which passed
  IMAP and SMTP authentication. Its primary password was subsequently reset at
  the user's request; both primary and app passwords passed public TLS IMAP
  and SMTP authentication and are saved in the private Desktop file. Its
  temporary private connection under Ondrej and immediate transfer to Jakub
  remain pending. The recipient does not accept an invitation: the owner
  selects a real person from the selected-team roster in the shared recipient
  picker and transfers ownership directly.
- The requested Personal Assistant notification scope is exactly
  `ondrej.rafaj@gmail.com` and `ondrej@unlikeotherai.com`. Notification acceptance
  is pending; the fifteen shared team mailboxes are excluded.

The five support mailboxes are enrolled in Clients as receive-only channels;
activation and automatic-responder acceptance are pending:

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

The topic, audience, and service-account environment values were saved in the
host-only Compose environment for the next verified deployment. This did
not restart services or bypass the exact-SHA promotion gate. Creating the
subscription alone does not prove Gmail watches, webhook validation, or
mail arrival delivery; those checks remain pending.

## Post-deployment acceptance checklist

1. Integrate and deploy the email responder and arrival-event implementation
   through the required green pull-request workflow.
2. Configure private Personal Assistant notifications for the two named accounts
   and verify fresh controlled arrivals, without granting Support access.
3. Activate the five support channels and assign Support to reply
   automatically, checking the selected team, monitor, and agent authority.
4. Send a fresh controlled message to each support address and verify its
   event wake, model run, SMTP reply, matching sender, and one-reply result.
   Existing mailbox history must not start automatic replies.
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
