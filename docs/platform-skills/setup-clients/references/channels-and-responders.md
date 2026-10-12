# Channels and responders

## Connect the incoming channel

Open **Admin → Client tools → Channels** (`/comms/accounts`) and choose
**Add channel**. The Clients setup guide can open the same dialog. Adding
channels requires an organisation owner or admin.

| Channel | What to do |
| --- | --- |
| Email | Choose an already connected shared mailbox. If none is available, use the dialog's **Add email address** doorway (`/admin/email-addresses/new`) and finish its connection flow. Enrol the chosen mailbox and open the resulting channel. |
| Facebook & Instagram | Choose the combined provider, sign in with Facebook, allow the intended Pages, then select the returned Page and professional Instagram accounts and the team that answers. Connect only those requested. An Instagram account must be linked to a Page. |
| SMS | Follow the dialog to **Admin → Phone numbers** (`/admin/phone-numbers`) and configure the requested number through its offered flow. The doorway is available to organisation admins when the server's SMS provider is set up. |
| WhatsApp | The dialog currently marks it unavailable. Do not promise a working connection. |

Let the person complete provider sign-in. When using Browser, use its sign-in
handoff or secure-entry flow as appropriate. Do not collect credentials through
chat, screenshots or a record field. A provider marked **not set up** needs
the instance operator; repeating the connect action cannot fix server setup.

## Decide who answers

Open the resulting channel from **Channels**. Use its actual name and link;
details have `/comms/accounts/<endpointId>` addresses.

- Under **People**, add the intended colleagues as **Responder** or **Manager**.
  For shared email, select whose mailbox access Nessie
  monitors with. A read-only email channel needs its activation flow before
  people or agents can reply. Email offers the same **Agents** roles as
  Facebook and Instagram; only shared agents in the mailbox's selected team
  are eligible. Automatic replies start with new arrivals after activation,
  not the imported mailbox history.
- On a channel that offers **Agents**, choose an eligible agent and its role:
  **Helps when asked**, **Drafts for approval**, or **Replies automatically**.
  Role changes take effect when chosen. Only one agent can draft or reply
  automatically on that channel. Do not replace the existing responder unless
  that change is part of the request. Use **Reauthorize** when the row says its
  authorization is no longer valid.
- On Facebook/Instagram, check the channel's reply switch and connection
  state. **Reconnect** repairs revoked provider access. Enabling replies does
  not reopen an expired customer reply window.

Email channel details currently offer people and activation rather than the
Meta agent-role section. For SMS responders use the number/channel controls
actually offered. Do not infer that every provider has the same settings.

Prepare the material the responder should use in **Knowledge**
(`/knowledge-base`). Manage **Saved replies** in **Admin → Client tools**
(`/comms/saved-replies`); people can choose them from the conversation composer.
Use the agent's activity-room link on its channel to review agent work.

## Verify setup

Read back the saved channel, team, people and responder mode. A saved
connection is not proof that inbound messages reach it. If authorised, have
a test customer message arrive, open it in **Clients → Inbox**, and verify
the intended reply path and delivery state.

For Instagram, check **Allow access to messages** in Instagram's Message
controls if incoming messages do not arrive. A disconnected channel retains
old conversations but stops receiving/sending. Messages missed during a Meta
access outage are not backfilled; answer those in the provider's own app.
