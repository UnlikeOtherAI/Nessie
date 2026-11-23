# Personal and team channels in Clients

## Connect a channel

Every member of the selected team can open **Clients → Inbox → Add channel**. The same dialog opens from an empty Inbox and from Channels. A provider that supports both audiences asks **Who is this for?** before sign-in.

| Choice | Explanation | Continue button |
| --- | --- | --- |
| Personal, selected initially | Only you can read and reply. | Connect for me |
| Team | Everyone in {{team}} can read and reply. | Connect for {{team}} |

Show both explanations on the same screen, including at 390 px. Team-only providers show **Shared with {{team}}**. When an address is already shared, open its existing channel. When the member already owns the address personally, offer **Share with {{team}}**. A different person's personal connection gives no hint about who owns it. If this team already has the address, Share opens its existing Team channel only when the caller can read it. The owner's personal copy, drafts and notes keep their current audience.

## Inbox and Outbox

The combined Inbox includes personal channels owned by the reader and team channels in the selected team. Personal conversations belong to their owner and show **Only you** in place of an assignee picker. **Mine** includes those conversations and team conversations assigned to the reader. **Unassigned** contains team conversations. Any current teammate can reply through an active Team channel whoever is assigned. Assignment records who is handling the conversation. Agents need a separate channel grant and authority for that conversation at dispatch. Existing grant-restricted channels keep their audience and reply rules.

The Outbox keeps its five status lists. The same Mine control narrows them to messages prepared on the reader's personal channel, replies to their requests and items from conversations assigned to them. The URL stores the filter as `mine=true`. Counts, pagination and search use the same entitlement and assignment checks as the rows. Show **Only you** or **Shared with {{team}}** beside From and on the approval card. Replies use the channel that received the message.

Only the owner may retrieve a Personal channel's incoming and sent messages, titles, direct links, files, search results, CRM suggestions, alerts, activity, approvals, counts and agent answers. Verify the audience when fetching and serving each attachment. A personal read registers the existing owner-only disclosure basis. If an answer would appear in a team room or a supervised conversation accessible to anyone else, withhold its private content there. The owner can open the original in their personal reader. Assignment, supervision and organisation administration confer no personal access.

## Share an existing channel

The owner's row menu and account settings open the same **Share {{address}} with {{team}}?** dialog. Name the selected team, eligible incoming and sent history, files, future deliveries and reply rights. **Cancel** leaves the connection personal. **Share with {{team}}** publishes the channel in one transaction. Sharing is one-way. Disconnecting ends future delivery. History already shared stays with the team. The connecting member and current organisation owners or admins who belong to the selected team can reconnect or disconnect a Team channel and manage its agent grants. Only the personal owner manages a Personal channel.

For every provider, lock the channel or source connection, recheck membership and audience, and invalidate pending send authorizations from before the change. Recheck the intended audience at dispatch. Earlier private notes stay author-only. Pending personal drafts and approval cards stay with their owner. New Team Outbox items use the Team channel's audience.

Gmail sharing covers the mailbox. Personal drafts, labels, mail-run conversations, Drive and Calendar remain with the owner. Turn off personal incoming actions. Live delivery uses the owner's Google grant. A revoked grant or lost membership shows a channel health problem and a reconnection action. An incremental Google consent screen must bind the same verified account. For SMTP/IMAP, prove both incoming delivery to the exact address and sending from it before publishing the channel. Deliver an independent challenge to that address. Send a separate challenge from the same address through the staged SMTP credentials. Verify both receipts in the staged inbox, including the From address of the SMTP challenge.

Personal SMS reads the owner's existing SMS threads. Only external-sender exchanges and the assistant's SMS replies to those people are eligible for sharing. The confirmation explains that those replies can contain the owner's busy times and identifies who pays for future replies. Owner-to-assistant threads, scheduling requests, in-app messages and withheld history stay personal. The personal service does not import MMS files. A team needs a funded responder before taking over replies. Show only numbers the member may use. Provisioning and carrier verification keep their existing authority.

## WhatsApp Business

Use Meta Embedded Signup and Cloud API for one-to-one conversations. Keep AWS End User Messaging Social phone IDs and template credentials in Outreach. Exclude direct Meta senders from the Outreach picker and enforce that boundary on template submission.

Any current team member can connect a number. Show Personal and Team in the Add channel dialog with Personal selected. Beside the verified number, repeat the selected audience and team name before confirmation. Bind completion to the initiating member, team and provider-verified number. Persist the credential and enable message delivery only after confirmation. A conflicting binding says “This number is already connected to Nessie.”

Check the number’s registration status with Meta after signup. Show **WhatsApp PIN** only for a verified number that requires registration. Accept six digits and send them only in the final registration request. Redact the PIN from request logs and clear it after an attempt. An already connected Cloud API number skips registration. Meta’s Business app coexistence route also skips registration. Check provider status before retrying an uncertain registration. A PIN mismatch links to WhatsApp Manager. A registration rate limit pauses retries. **Finishing setup** keeps replies and agent work disabled until the WABA subscription is confirmed. [Registration](https://developers.facebook.com/docs/graph-api/reference/whats-app-business-account-to-number-current-status/register/) · [Business app onboarding](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/onboarding-business-app-users/)

Personal rows show Only you in Accounts, Inbox and the thread. Keep personal numbers out of shared activity, CRM, attachments, search, alerts, approvals, agent tools and counts. Channel agents cannot operate on Personal WhatsApp numbers in this release. The same Team reply and management rules apply to WhatsApp.

Use verified inbound customer messages to open the 24-hour reply window. Permit text replies up to 4,096 characters. Keep an expired draft visible in Reply with Send disabled and offer a private note only to a caller allowed to create one. Recheck the window and audience before dispatch. Fetch inbound media via the attachment job. Deduplicate webhook deliveries and associate delivery status with the attempt. Never resend a message whose delivery is uncertain. If the provider has supplied no conclusive receipt after 24 hours, show the sender that delivery could not be confirmed. A matching late receipt can still settle the original attempt.

Sharing names the number and selected team, explains access to existing and future customer conversations, files and contacts, and requires explicit confirmation. Keep earlier private notes author-only. Lock the endpoint and recheck authority before changing its audience and invalidating old pending sends. Reconnection requires the same number. A lost provider grant sends a health alert to the personal owner. On confirmed loss of membership, disable personal delivery. An unavailable membership service suspends access until authority can be checked.

## Verification

Use two independent Kelpie WebKit sessions, one isolated, against test fixtures that represent two FullSend members. The live Gmail handover and sharing check was waived. Use an isolated mailbox simulator and the actual account, Inbox and Outbox routes. Check the second member's Inbox, Outbox, counts, search, direct attachment links, approvals and agent replies before sharing. Then share, open eligible earlier sent and received messages as the second member, and reply to a team conversation assigned to the first. Exercise both viewports, duplicate addresses, cancellation and revoked provider consent. Use signed webhook fixtures and a simulated phone provider through the real Clients interface. Cover Embedded Signup bound to the initiating member, team and number, duplicate numbers, expiry at 24 hours with the draft visible and Send disabled, rejection at 4,097 characters, duplicate delivery, an uncertain send followed by its matching receipt, and incoming media fetched by the attachment job. For SMS, verify exclusion of owner-to-assistant threads, scheduling requests, withheld history and in-app messages. Use simulated providers for WhatsApp, SMS and Gmail.
