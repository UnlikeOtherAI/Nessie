# Clients activity rooms

Clients owns its internal agent activity rooms. A `client_channel` is owned by
its account's selected team and has no project. Every ordinary channel still
requires a valid project; the database enforces this distinction. Room creation
never creates or borrows a project to carry Clients activity.

The migration detaches existing Clients rooms in place. Room ids, threads,
messages, runs, agent bindings and pending approvals remain intact. Existing
work resumes in the same room; detaching a room must never recreate or cancel it.

The shared channel-team predicate admits project-free Clients rooms through
their explicit team. Project-based channel authority retains the project's team.
Clients room reads still require the account's current entitlement. Ordinary
channel directories, project menus, search, favorites and recents exclude this
structural room type; account and conversation activity are reached in Clients.

Clients' Inbox Accounts and Lifecycle groups are independent small folds using
the shared SidebarMenu disclosure. Each choice is remembered for the admitted
server, account, organisation and selected team. Contact Lifecycle keeps its
existing fold.

Account badges count conversations with unread inbound messages needing
attention in `needs_reply` or `needs_routing`, using the viewer's existing read
marker. Replied, no-reply, deleted, imported and outbound messages do not count.
Counts are aggregated in the database inside current selected-team entitlement;
reading a conversation removes only that viewer's news.
