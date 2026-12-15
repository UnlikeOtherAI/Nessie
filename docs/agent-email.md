# Agent email — hosted mailboxes on Amazon SES

Hosted agent mailboxes give each agent its own address (`{mailboxId}@agent.nessie.works`),
so people can CC an agent into an email thread and it can reply. This is the
operator guide: AWS setup, configuration, verification and the operating rules.

Current product contract: [emails.md](emails.md). Transport and disclosure
invariants: [the email standard](standards/agent-email.md). Deployment overview:
[deployment/configuration.md](deployment/configuration.md) → "Agent email (Amazon SES)".

Amazon SES is integrated **directly**: the deployment's own SES account sends
and receives, there is no intermediary service, and an address is therefore
unique per deployment.

This is one of two ways an agent gets email. For a mailbox that already exists
somewhere else — a person's own, or a team's shared `support@` on any provider —
see [connected-mailboxes.md](connected-mailboxes.md); nothing is configured by
an operator there and no mail is stored in Nessie.

The feature is **off unless configured**, and partial configuration is named
rather than degraded: the agent's Email section (its page's Access tab) says
email is not available here and no address is allocated, the inbound route answers `503`, and the worker logs
`[worker.agent-email] disabled` at boot and registers no handlers.

## AWS setup (one-time, per deployment)

All of it in **one region** — SES inbound receipt rules are regional, and the
bucket, topic and identity must live together.

The checked-in [AWS template](../infrastructure/aws/agent-mail.yaml) provisions
the bucket, topic, failed-delivery queue, receipt rule, feedback configuration
and scoped runtime user. Use [the AWS runbook](deployment/agent-mail-aws.md)
for the Nessie Mail account, CLI profiles, activation and recovery.

1. **Verify the sending domain.** SES → *Verified identities* → create a domain
   identity for e.g. `nessie.works` with **Easy DKIM (RSA 2048)**, then publish
   the three CNAME records it gives you. Wait for *Verified*; startup refuses to
   enable on an unverified identity.
   ```bash
   aws sesv2 create-email-identity --email-identity nessie.works \
     --dkim-signing-attributes NextSigningKeyLength=RSA_2048_BIT
   aws sesv2 get-email-identity --email-identity nessie.works \
     --query '{verified:VerifiedForSendingStatus,dkim:DkimAttributes.Status}'
   ```
2. **Leave the sandbox.** A new SES account can only send to verified addresses.
   Request production access before anyone expects outbound mail to work.
3. **Point MX at SES inbound**, so mail for the domain reaches you at all:
   ```
   agent.nessie.works.  MX  10 inbound-smtp.<region>.amazonaws.com.
   ```
   Preserve the root MX serving human mail. Explicit DNS names can shadow a
   wildcard: verify a nested team/org address. Use `mailout.nessie.works` for
   SES MAIL FROM, its feedback MX and SPF; keep the existing root DMARC policy.
4. **Create the S3 bucket for raw inbound MIME** and let SES write to it. The
   bucket is *transport staging only* — the pipeline parses each message, stores
   its attachments through `FileService`, and deletes the raw object after
   `NESSIE_EMAIL_INBOUND_RETENTION_DAYS`. Block all public access; enable
   default encryption.
   ```bash
   aws s3api create-bucket --bucket nessie-mail-inbound --region <region> \
     --create-bucket-configuration LocationConstraint=<region>
   aws s3api put-public-access-block --bucket nessie-mail-inbound \
     --public-access-block-configuration \
     "BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true"
   ```
   Bucket policy — scope it to SES and to your account, never `Principal: "*"`:
   ```json
   {
     "Version": "2012-10-17",
     "Statement": [{
       "Effect": "Allow",
       "Principal": { "Service": "ses.amazonaws.com" },
       "Action": "s3:PutObject",
       "Resource": "arn:aws:s3:::nessie-mail-inbound/*",
       "Condition": {
         "StringEquals": { "AWS:SourceAccount": "<account-id>" },
         "StringLike": { "AWS:SourceArn": "arn:aws:ses:<region>:<account-id>:receipt-rule-set/*" }
       }
     }]
   }
   ```
5. **Create the SNS topic** both inbound receipts and delivery events publish
   to, and restrict who may publish to it:
   ```bash
   aws sns create-topic --name nessie-mail
   ```
   Topic policy: `Allow` `SNS:Publish` to `Service: ses.amazonaws.com` with
   `AWS:SourceAccount` equal to your account id, and nothing else.
6. **Create the receipt rule set and a subdomain rule.** Configure the topic
   on the S3 action itself so the notification includes the bucket and object
   key. A separate SNS action has a different payload and cannot replace it:
   ```bash
   aws ses create-receipt-rule-set --rule-set-name nessie
   aws ses create-receipt-rule --rule-set-name nessie --rule '{
     "Name": "catch-all",
     "Enabled": true,
     "TlsPolicy": "Require",
     "ScanEnabled": true,
     "Recipients": ["agent.nessie.works"],
     "Actions": [
       {"S3Action": {"BucketName": "nessie-mail-inbound", "ObjectKeyPrefix": "inbound/",
         "TopicArn": "arn:aws:sns:<region>:<account-id>:nessie-mail"}}
     ]
   }'
   aws ses set-active-receipt-rule-set --rule-set-name nessie
   ```
   Keep `ScanEnabled` on: those spam and virus verdicts are what stop hostile
   mail from autonomously waking an agent.
7. **Create the configuration set** so bounces and complaints come back. Without
   this the suppression list stays empty and the deployment keeps mailing
   addresses that already hard-bounced, burning its own sending reputation.
   ```bash
   aws sesv2 create-configuration-set --configuration-set-name nessie-mail
   aws sesv2 create-configuration-set-event-destination \
     --configuration-set-name nessie-mail \
     --event-destination-name sns \
     --event-destination '{
       "Enabled": true,
       "MatchingEventTypes": ["BOUNCE","COMPLAINT","DELIVERY"],
       "SnsDestination": {"TopicArn": "arn:aws:sns:<region>:<account-id>:nessie-mail"}
     }'
   ```
8. **Subscribe the API after deploying its configuration.** Create an HTTPS
   subscription to `https://api.<your-domain>/api/integrations/email/inbound`.
   The route verifies a confirmation's signature, timestamp and configured
   topic, then confirms its signed token through the AWS SDK. It never follows
   `SubscribeURL`. Check that the subscription has an ARN rather than
   `PendingConfirmation`; API startup does not create subscriptions.

**IAM.** The API/worker need `ses:SendEmail`, `ses:GetEmailIdentity`,
`sns:ConfirmSubscription` on the topic, and
`s3:GetObject`/`s3:DeleteObject` on the inbound prefix — plus
`ses:CreateEmailIdentity` only if you enable custom domains. Prefer an instance
profile or IRSA role over static keys: leave `NESSIE_EMAIL_SES_ACCESS_KEY_ID`
and `NESSIE_EMAIL_SES_SECRET_ACCESS_KEY` unset and the AWS SDK default
credential chain applies.

## Environment variables

| Variable | Required | Meaning |
|---|---|---|
| `NESSIE_EMAIL_SES_REGION` | yes | SES region. Everything above lives in it. |
| `NESSIE_EMAIL_DOMAIN` | yes | The deployment's mail domain (`nessie.works`). Must be a verified SES identity. Agent addresses are `{mailboxId}@agent.<this domain>`, so `agent.<this domain>` needs the SES inbound MX. |
| `NESSIE_EMAIL_INBOUND_S3_BUCKET` | yes | Bucket the receipt rule writes raw MIME to. |
| `NESSIE_EMAIL_SNS_TOPIC_ARN` | yes | The one topic. Notifications from any other topic are refused even when correctly signed. |
| `NESSIE_EMAIL_SES_ACCESS_KEY_ID` / `NESSIE_EMAIL_SES_SECRET_ACCESS_KEY` | no | Static credentials. Omit both to use the SDK default chain (instance profile / IRSA). |
| `NESSIE_EMAIL_INBOUND_S3_PREFIX` | no | Key prefix, matching `ObjectKeyPrefix` above. |
| `NESSIE_EMAIL_CONFIGURATION_SET` | no (recommended) | Stamped on every send; its event destination is what delivers bounces and complaints. |
| `NESSIE_EMAIL_INBOUND_RETENTION_DAYS` | no | How long raw MIME stays in the bucket after import. Default `30`; `0` keeps it forever. |
| `NESSIE_EMAIL_CUSTOM_DOMAINS` | no | `true` lets org owners verify their own domains through this SES account. Default `false` — every tenant domain shares this account's reputation. |
| `NESSIE_AGENT_MAIL_MAX_SENDS_PER_HOUR` | no | Per-mailbox outbound cap. Default `30`; overflow parks as approvals rather than being dropped. |
| `NESSIE_AGENT_MAIL_MAX_INBOUND_BYTES` | no | Inbound size ceiling, checked with `HeadObject` before the body is streamed. Default 25 MiB. |

## Verifying

```bash
# The API knows it is configured (owner session; a member sees only `available`).
curl -s -H "Authorization: Bearer $TOKEN" https://api.nessie.works/api/agent-email/config

# The inbound route is reachable and refuses an unsigned body — a 403, never a 200.
curl -s -o /dev/null -w '%{http_code}\n' -X POST \
  https://api.nessie.works/api/integrations/email/inbound -d '{}'
```

Then give an agent an address from its page's **Access** tab (**This agent has
an email**, governed by its existing edit authority), send it a message from a
real mailbox, and watch the conversation appear at
`/admin/agents/:agentId/mailbox`. Worker logs `[worker.agent-email] disabled` when the
configuration is incomplete.

## Operating notes

* **Reputation is per SES account, so the suppression list is deployment-wide.**
  A permanent bounce or a complaint suppresses that recipient for *every*
  organisation on this deployment; `email_send` then refuses with
  `RECIPIENT_SUPPRESSED`. Watch the SES reputation dashboard.
* **An ambiguous send is never retried.** If the worker dies between SES
  accepting a message and recording that it did, the message shows
  `delivery_unknown` in the mailbox and stays there — a retry would be a second
  copy in the recipient's inbox, which is not recoverable.
* **An address is never reused.** It is the mailbox's own id, so no later
  mailbox can inherit an old correspondent's trust. There is no way to take an
  agent's address away: turning receiving off keeps it, and deleting the agent
  ends its mailbox.
* **Sending requires current authorization**: **Can write emails for you to send** is a separate
  mailbox permission, authorized instructions govern whether it should send,
  and inbound replies pass Jev before waking the agent. The mailbox's send policy decides
  whether a person approves each message, and a run that read anything its
  recipient cannot reach always parks an approval naming those sources. That
  includes another correspondent's conversation in the same mailbox, the
  mailbox listing, the team's, project's and organisation's own knowledge
  spaces and connectors, and any public room other than the mailbox's own,
  even in the agent's own team; what the agent may say on its own belongs in
  its own documents.

The [product contract](emails.md) describes naming, privacy and Spam behavior.
Run `test:agent-email` through Turbo for transport, folder-list and send-gate
regressions, plus the identity and processing gates linked there. Inbox list
ordering, subjects, participants, snippets and counts derive only from messages
in the selected folder; a newer Spam message cannot bump or relabel an Inbox
conversation. Equal timestamps retain the id tie-breaker across pages.

