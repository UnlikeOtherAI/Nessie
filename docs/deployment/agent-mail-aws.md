# Agent mail AWS operations

Product behavior lives in [emails.md](../emails.md); the transport contract and
generic setup live in [agent-email.md](../agent-email.md). This runbook records
the dedicated Nessie Mail deployment and its repeatable infrastructure.

## Account and CLI authentication

Use account **497746198807**, region **eu-west-1** (Ireland). IAM Identity
Center itself is in **eu-north-1**. Mixing those regions creates resources the
receiving service cannot use.

The `nessie-mail` profile is configured with the existing
`AdministratorAccess` assignment on Minis, dictator (Mac), and Maxis.
Each machine was authenticated and `sts get-caller-identity` verified on
2026-10-13. Their existing AWS CLI v2 installations were reused:

| Machine | Version | Executable |
| --- | --- | --- |
| Minis | 2.35.9 | `C:\Program Files\Amazon\AWSCLIV2\aws.exe` |
| dictator | 2.37.1 | `~/.local/bin/aws` |
| Maxis | 2.37.10 | Existing `aws` on PATH |

The Mac login-shell PATH includes `~/.local/bin`. Other profiles and the default
profile are preserved. SSO provides temporary credentials; these are not permanent
administrator keys and must not be copied between machines or into production.

```sh
aws sso login --profile nessie-mail
aws sts get-caller-identity --profile nessie-mail
aws sesv2 get-account --profile nessie-mail --region eu-west-1
```

For a remote shell, add `--use-device-code --no-browser` to login and approve
that machine's displayed code through the existing AWS access portal:
`https://d-c3676f7302.awsapps.com/start/`.

## DNS and identity

Cloudflare zone `nessie.works` holds these records:

| Name | Type | Target/purpose |
| --- | --- | --- |
| `nessie.works` | MX | Existing `mail.unlikeotherai.com`, preserved for human mail |
| `*.nessie.works` | MX, priority 10 | `inbound-smtp.eu-west-1.amazonaws.com` (agent mail now uses only `agent.nessie.works`; publish it as an explicit MX in the receiving account's region) |
| Three SES selectors under `_domainkey.nessie.works` | CNAME | SES RSA-2048 Easy DKIM |
| `mailout.nessie.works` | MX, priority 10 | `feedback-smtp.eu-west-1.amazonses.com` |
| `mailout.nessie.works` | TXT | `v=spf1 include:amazonses.com -all` |

The existing root DMARC policy remains `p=quarantine`, with relaxed alignment.
SES identity `nessie.works`, DKIM and custom MAIL FROM were all verified
successfully on 2026-10-13. MAIL FROM failure rejects sending rather than
silently switching domains. No root mailbox is migrated to SES.

A public MX lookup for `postal-check.example.nessie.works` resolved to SES.
An explicit DNS node can shadow a wildcard: newly provisioned team hosts must
preserve or explicitly publish their mail MX. SES parent verification covers
subdomain sending; SMTP delivery still requires the recipient's MX to resolve.

## Managed infrastructure

The [CloudFormation template](../../infrastructure/aws/agent-mail.yaml) is the
source for stack `nessie-agent-mail` in eu-west-1:

- S3 `nessie-agent-mail-497746198807-eu-west-1`: private, owner-enforced,
  AES-256 server-side encryption, TLS required, SES writes only from this
  account's exact receipt rule. Raw MIME uses the `inbound/` prefix.
- SNS `arn:aws:sns:eu-west-1:497746198807:nessie-agent-mail`: SES publish
  restricted to the same account and region.
- SQS `nessie-agent-mail-failed-deliveries`: encrypted, 14-day retention,
  receiving only failed deliveries from that SNS topic.
- SES rule set `nessie-agent-mail`, rule `agent-subdomains`: recipient
  domain `agent.nessie.works` (every agent address is `{mailboxId}@agent.nessie.works`), TLS required, spam/virus scanning enabled, S3 action with
  its own `TopicArn`. A separate SNS action does not provide the object-key
  receipt payload the worker requires.
- Configuration set `nessie-agent-mail`: bounce, complaint and delivery
  notifications to the same topic.
- IAM `nessie-agent-mail-runtime`: send only from `*@agent.nessie.works` under the
  verified identity, read/delete only this staging prefix, read the identity,
  and confirm only this SNS topic's subscription. No console sign-in,
  administrator policy, mailbox management or unrelated AWS access.

The stack reached `CREATE_COMPLETE` and its receipt rule set was activated on
2026-10-13. The older empty inbound bucket in eu-north-1 is not used or altered.

```sh
aws cloudformation deploy --profile nessie-mail --region eu-west-1 \
  --template-file infrastructure/aws/agent-mail.yaml \
  --stack-name nessie-agent-mail --capabilities CAPABILITY_NAMED_IAM \
  --no-fail-on-empty-changeset
aws ses set-active-receipt-rule-set --profile nessie-mail \
  --region eu-west-1 --rule-set-name nessie-agent-mail
```

Inspect the existing active rule set before activation on another deployment:
activation selects one rule set for the entire regional SES account. Retained
buckets and queues are not deleted by removing the stack.

## Runtime and subscription activation

Scoped runtime credentials and these settings are stored only in the production
host's `/srv/nessie/infrastructure/compose/.env`, inherited by API and worker.
The credential was transferred directly from an in-memory AWS response over
SSH; it is absent from Git, command arguments and console output.

```dotenv
NESSIE_EMAIL_SES_REGION=eu-west-1
NESSIE_EMAIL_DOMAIN=nessie.works
NESSIE_EMAIL_INBOUND_S3_BUCKET=nessie-agent-mail-497746198807-eu-west-1
NESSIE_EMAIL_INBOUND_S3_PREFIX=inbound/
NESSIE_EMAIL_SNS_TOPIC_ARN=arn:aws:sns:eu-west-1:497746198807:nessie-agent-mail
NESSIE_EMAIL_CONFIGURATION_SET=nessie-agent-mail
NESSIE_EMAIL_INBOUND_RETENTION_DAYS=30
NESSIE_EMAIL_CUSTOM_DOMAINS=false
```

The two `NESSIE_EMAIL_SES_...` credential variables are also installed.
They must remain separate from developer SSO and other products' credentials.
Rotate through IAM and an atomic host-only environment update; never paste
keys into a terminal command, source file, ticket or build log.

Configuration is installed without restarting the existing application. It
becomes active through the ordinary exact-SHA-gated deployment after the
integrated change passes its checks. API boot does not create AWS subscriptions.

The mailbox identity migration requires the deploy runner's standard drain:
old writers omit the new required team id and assume one mailbox per agent.
It is listed in `api/prisma/deploy-incompatible-migrations.json`; the runner
stops old API/worker replicas before applying it, then starts the compatible
release. This creates a deliberate maintenance gap. Do not restart an old image
against the new schema if deployment fails; repair and roll forward.

After that deployment, subscribe the HTTPS endpoint with raw delivery disabled.
Use the stack's failed-delivery ARN as the subscription's `RedrivePolicy`:

```sh
aws sns subscribe --profile nessie-mail --region eu-west-1 \
  --topic-arn arn:aws:sns:eu-west-1:497746198807:nessie-agent-mail \
  --protocol https \
  --notification-endpoint https://api.nessie.works/api/integrations/email/inbound \
  --attributes file://subscription-attributes.json
```

`subscription-attributes.json` contains:

```json
{
  "RawMessageDelivery": "false",
  "RedrivePolicy": "{\"deadLetterTargetArn\":\"arn:aws:sqs:eu-west-1:497746198807:nessie-agent-mail-failed-deliveries\"}"
}
```

Only a correctly signed, recent confirmation from the configured topic is
accepted. The API confirms the signed token with AWS and requires authenticated
unsubscribe. It never fetches `SubscribeURL`. Confirm that
`list-subscriptions-by-topic` reports an ARN rather than
`PendingConfirmation`. If configuration or credentials are unavailable, fix
them and reissue the same subscription request to generate a new confirmation.

Raw staging has a 30-day lifecycle backstop; imported content follows the
application's rules. Spam expires seven days after entering Spam. Its cleanup
removes parsed content and attachments, and removes raw MIME once no other
recipient still references it. Failed webhook deliveries in SQS need the
underlying cause repaired and replayed through the normal idempotent intake;
never discard them to hide a broken consumer.

## Sending access and final verification

### Sandbox identities

On 2026-10-13, SES in `eu-west-1` confirmed `SUCCESS` and sending enabled for
`nessie.works`, `unlikeotherai.com`, `deepwater.live`, `deeptest.live` and
`salesnerd.live`. Domain verification covers the 17 connected UnlikeOtherAI
mailboxes: `hello`, `sales` and `support` at each of those five domains, plus
`ondrej@unlikeotherai.com` and `jakub@unlikeotherai.com`. The four additional
domains use separate SES DKIM CNAME records in Cloudflare; their existing mail
routing stays with their current providers.

`ondrej.rafaj@gmail.com` is separately verified. Its AWS verification message
was read through the owner's connected Gmail mailbox in Nessie and its
Ireland-region confirmation link completed; SES then reported `SUCCESS`.
These identities are eligible as both senders and recipients while sandboxed.
This does not remove the account's sandbox quota or broaden the application's
scoped runtime IAM principal beyond its agent-address policy.

### Production access and delivery

Production-access request submitted to SES on 2026-10-13. SES currently reports
`DENIED`; support case `179189521500465` requested further information:
AWS's automated response asks for volume, recipient sources and a sample before
a final decision. The owner-authorized reply was submitted on 2026-10-13 at 13:47 UTC,
requesting 50,000 messages per month across agent correspondence and future
registration/account-verification and user-requested reminder emails. AWS
confirmed receipt and the case is `customer-action-completed`; approval is pending.
Domain verification alone does not remove the sandbox. Inspect:

```sh
aws sesv2 get-account --profile nessie-mail --region eu-west-1 \
  --query '{ProductionAccess:ProductionAccessEnabled,Review:Details.ReviewDetails}'
```

After application deployment and subscription confirmation, verify an actual
enabled agent address from the selected team: inbound conversation, safe HTML
and attachments, extraction/indexing, Spam/no embedding, restore/trust/indexing,
and an explicitly instructed outbound message. Use SES simulator destinations
for transport-only sending tests while sandboxed. A live user journey and
production access remain separate gates; provisioning success proves neither.

### Authoritative team address preflight

On 2026-10-13, the live owner's authenticated `/org/me` read matched the
selected team's stable UOA organisation/team references and returned
`slug: unlikeotherai` and `orgSlug: unlikeotherai`. The actual mailbox domain
is therefore `unlikeotherai.unlikeotherai.nessie.works`. An MX lookup through
public resolver `1.1.1.1` returned priority 10
`inbound-smtp.eu-west-1.amazonaws.com`; no DNS change was needed.

Mailbox namespace reads use that signed current-member directory. The
domain-only `/domain/teams/:id/address` endpoint can return semantic 404 for
an organisation founded through another product, even when the authenticated
person has current access. Do not change the client domain/hash, invent labels,
or create copied local identity records to bypass that boundary.
