# Homes and links

## Product homes

| What the person needs | Home and doorway |
| --- | --- |
| Team chat or a private conversation | **Channels** (`/channels`), then the room or person. |
| Customer conversations and contacts | **Clients** (`/comms`), then **Inbox** or **Contacts**. |
| Project work | **Projects** (`/projects`), then the named project and its relevant section. |
| Team documents | **Knowledge** (`/knowledge-base`); project documents also have their project's Docs doorway. |
| Agents, computers, organisation tools or setup | **Admin** (`/admin`), then the named home. |
| The person's profile, notifications or connected accounts | Avatar menu → **Your settings** (`/settings`). |
| Search across accessible content | **Search** (`/search`). |

Use the selected team. Opening a link does not change entitlement; if it
cannot be read, explain that specific access issue. Do not switch teams or
recommend an administrator view to get around a refusal.

Clients' daily work stays in Clients. **Channels**, **Saved replies** and
**Customer records** configuration live in **Admin → Client tools**, even
though their URLs start with `/comms`. Their empty-state/setup links also
lead there. See the Clients skills for the exact task.

On a phone the section root shows its list. A wider screen can show the list
beside its selected content. Use the screen's Back control to return to its
origin while keeping filters. Avoid telling a person to repeatedly use browser
Back when a dialog or nested view has its own Back or Close control.

## Named resource links

`nessie_link` takes `kind`, `id`, and `name`. Pass actual lookup results,
including the additional context below. Keep IDs in tool arguments.

| Kind | Additional identifiers |
| --- | --- |
| `document` | `spaceId` |
| `ticket`, `board` | `projectId` |
| `conversation` | `channelId` |
| `message` | `channelId`, `threadId`; a reply also needs `rootMessageId` |
| `terminal` | `executorId` |
| `connection` for an email account | `accountKind` returned by its account list: `provider` or `mailbox` |

Other supported kinds are `agent`, `executor`, `trigger`, `task_set`,
`channel`, `project`, `dashboard`, `space`, and `app`. Clients contacts and
customer conversations are not kinds of `nessie_link`: reuse links from
their lookup or the observed UI rather than passing them as team chat.

To show another agent conversation in the current chat, use
`conversation_reference` with the thread ID from `agent_conversations_list`
or a conversation you just started. An optional `note` explains why it is
useful. The live card reports current status; do not add an invented status
or duplicate one that will become stale.
