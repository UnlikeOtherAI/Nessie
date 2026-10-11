# Facebook and Instagram in Clients

Messages people send to your Facebook Page and to your Instagram account
arrive in the Clients Inbox, beside email. Your team answers them there, and
agents you add to a channel can answer too.

This guide has two parts: what a person does in Nessie, and what whoever runs
the server sets up once with Meta. The rules the code follows are in
[the standard](standards/clients-meta-channels.md); the design is in
[the plan](plans/2026-09-28-comms/meta-channels.md).

## Using it

### Connect

1. Open **Clients › Channels** and press **Add channel**.
2. Choose **Facebook & Instagram** and sign in with Facebook. Facebook asks
   which Pages Nessie may use; choose the ones you want.
3. Back in Nessie, tick the Facebook Pages and Instagram accounts to connect,
   choose the team that answers, and press **Connect**.

You need to be an administrator in Nessie, and on Facebook you need the
Messaging task on the Page. An Instagram account appears when it is a
professional account (Business or Creator) linked to that Page.

Instagram only hands messages to connected tools when **Allow access to
messages** is on in the Instagram app, under Settings › Messages and story
replies › Message controls. If Instagram messages never arrive, check this
first.

The most recent conversations are imported when a channel is connected, so
you can see who you were already talking to. They are there to read; nothing
is reopened and nobody is notified about them.

### Answer

Open a conversation in the Inbox, press **Claim**, and write. The line above
the editor says which account answers and until when.

Meta allows a reply for **24 hours after the customer's last message**. After
that the composer says the window has closed; the customer writing again opens
it. Where the server holds Meta's Human Agent feature, people on your team can
reply for up to 7 days. Agents always have 24 hours.

Photos, videos, voice messages and files are kept and shown in the
conversation: pictures open full size, videos and voice messages play in place,
and other files download. Shared posts, story mentions and reels are shown as
what they are — "Shared post", "Story mention" — since there is no file to
keep; open Facebook or Instagram to see them. A file Nessie could not fetch
shows its kind with **Try again** for whoever manages the channel. On a
Facebook Page the reply card's paperclip sends files too; Instagram replies
are words only.

A message sent from Meta Business Suite or the Instagram app appears in the
conversation too, marked "Sent from Facebook" or "Sent from Instagram".

Each reply shows ticks: one when Meta accepted it, two when it reached the
customer, two in colour when they opened it — hover them for the time. When
the conversation is yours and open, the customer sees that their messages
were seen; somebody only looking at it, and agents, do not mark them seen.

### Add an agent

On the channel's page, under **Agents**, add an agent and choose its role:

| Role | What the agent does |
| --- | --- |
| Helps when asked | Reads conversations and drafts replies when somebody asks it to. A person approves anything it sends. |
| Drafts for approval | Drafts a reply to every new message. A person approves each one. |
| Replies automatically | Answers new messages on its own, and hands over when it cannot help. |

One agent at a time drafts or replies on a channel. Press **Take over** in a
conversation to answer it yourself: the agent stops, and a reply it was about
to send is not sent. **Resume auto replies** hands the conversation back.

An agent woken by a customer's message can read your knowledge and answer that
customer. It cannot use any other tool in that run, whatever the message asks
it to do.

Automatic replies stop after 8 replies to one conversation in an hour, or 30
in a day, and a person is told.

### Answer comments with an agent

Public comments on your Page's posts and your Instagram posts can be answered
by an agent. There is no screen for comments themselves yet: the agent reads
and answers them.

1. In **Schedules and triggers › Triggers**, create a trigger for the agent of
   type **Event**, and under **What happens** choose **Someone comments on a
   post**.
2. Choose the Page or Instagram account. One connected before comments were
   available shows "(reconnect to allow comments)": reconnect it first.
3. Choose the mode. **Suggest replies for approval** (the default): every
   public reply and hide comes to a person as a card in the post's thread in
   the channel's agent activity room. **Reply automatically**: the agent
   replies and hides on its own while whoever set it up still manages the
   channel.
4. Optionally write instructions, then **Create trigger**.

Each post gets its own thread. The agent never deletes a comment; it can hide
one. It replies at most 8 times under one post in an hour and 30 in a day, and
a post wakes it at most 12 times an hour and 40 a day. Comments your Page or
account writes itself — the agent's own replies included — never wake it.

To allow comments on a channel connected before they were available, press
**Reconnect** on the channel's page and accept the new permissions.

### When a channel stops

If Facebook stops accepting Nessie's access — somebody changed their Facebook
password, left the Page, or removed the app — the channel says **Needs
reconnecting**, its managers get an alert, and no message arrives until
somebody presses **Reconnect** and signs in again. Messages customers send in
between do not come into Nessie afterwards: answer those in Meta Business
Suite.

**Disconnect channel** stops receiving and sending. Conversations already in
the Inbox stay.

## Setting it up on the server

Facebook & Instagram is off until the server has a Meta app. Until then **Add
channel** shows it as not set up.

### 1. Create the Meta app

In [Meta for Developers](https://developers.facebook.com/apps/creation/),
create an app for a business and add the use cases for messaging on Messenger
and on Instagram, and the Pages use case for comments. The app needs these
ten permissions:

`pages_show_list`, `pages_manage_metadata`, `pages_messaging`,
`pages_read_engagement`, `business_management`, `instagram_basic`,
`instagram_manage_messages`, and for comments `pages_read_user_content`,
`pages_manage_engagement` and `instagram_manage_comments`.

Under Facebook Login for Business, add the redirect URI — exactly, including
the scheme:

```text
<NESSIE_API_PUBLIC_URL>/api/comms/meta/callback
```

For the hosted service that is
`https://api.nessie.works/api/comms/meta/callback`.

If you create a Login for Business *configuration* that lists the ten
permissions, put its id in `NESSIE_META_LOGIN_CONFIG_ID`. Without one, Nessie
asks for the permissions itself.

### 2. Point Meta's webhooks at Nessie

In the app's Webhooks settings, for both the **Page** and the **Instagram**
objects:

| Setting | Value |
| --- | --- |
| Callback URL | `<NESSIE_API_PUBLIC_URL>/api/comms/webhooks/meta` |
| Verify token | the value of `NESSIE_META_WEBHOOK_VERIFY_TOKEN` |
| Fields | Page: `messages`, `message_echoes`, `message_deliveries`, `message_reads`, `feed`. Instagram: `messages`, `messaging_seen`, `comments` |

`message_deliveries`, `message_reads` and `messaging_seen` are the
customer's delivery and read receipts: without them a reply shows one tick
and never "Delivered" or "Seen". Nessie subscribes each connected Page to its
fields itself, and a Page connected before receipts were asked for is
subscribed again by the next verification (every fifteen minutes); the
app-level fields above are yours to tick.

Set the environment variables and restart Nessie **before** pressing Verify:
Meta calls the address immediately, and Nessie answers only when it is
configured.

### 3. Set the environment

| Variable | Value |
| --- | --- |
| `NESSIE_META_APP_ID` | the app's id |
| `NESSIE_META_APP_SECRET` | the app's secret |
| `NESSIE_META_WEBHOOK_VERIFY_TOKEN` | a long random string you choose, for example `openssl rand -hex 32` |
| `NESSIE_META_LOGIN_CONFIG_ID` | optional |
| `NESSIE_META_GRAPH_VERSION` | optional; defaults to `v26.0` |
| `NESSIE_META_HUMAN_AGENT_TAG` | optional; `true` only after Meta granted the Human Agent feature |

The API and the worker both read them. With some of the first three set and
others missing, both log which names are missing and the feature stays off.
`NESSIE_API_PUBLIC_URL` and `NESSIE_ADMIN_PUBLIC_URL` must be set, as for every
other sign-in.

### 4. Who can connect

| The Meta app is in | Who can connect a Page |
| --- | --- |
| Development mode, Standard access | People with a role on the Meta app (administrator, developer, tester), for Pages they manage. No review by Meta. |
| Live mode, Advanced access | Anybody, for Pages they manage. Needs Meta's App Review for the permissions above and Business Verification. |

Running Nessie for your own business needs only the first row: add the people
who will connect Pages to the Meta app's roles.

Serving other businesses needs the second. Meta's review also asks for a
privacy policy, a way for people to have their data deleted, and a screen
recording of the connect flow. Nessie does not yet implement Meta's
deauthorize and data-deletion callbacks; they are needed before that review.

### 5. Check it works

1. **Add channel** offers Facebook & Instagram.
2. Connecting your own Page creates the channel and imports recent
   conversations.
3. A message sent to the Page from another Facebook account appears in the
   Inbox within a few seconds.
4. A reply from the Inbox arrives in Messenger.
5. The same on Instagram.
6. A comment on a post, from another account, wakes the comment agent in the
   post's thread within seconds; in suggest mode its reply arrives as a card.

If messages do not arrive: the webhook is verified in Meta's dashboard; the
Page shows the app under its connected apps; for Instagram, **Allow access to
messages** is on. The channel's page in Nessie says when it last checked and
what it found.

## What is not here yet

A screen for comments, sending files on Instagram, Instagram accounts with
no Facebook Page, message reactions, and WhatsApp. Instagram
tells Nessie about new comments only: an edit or a deletion there is not seen
until a reply to it is refused. Agents
answer on Facebook and Instagram channels; on email channels people do.
