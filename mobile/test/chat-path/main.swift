import Foundation

let channel = "A9B09A87-13AB-423D-9F87-94F97D68FA2F"
let thread = "614B10BE-27B1-4820-89C1-4DB11414E992"
let message = "25EA1E97-E08C-43AC-80A8-F2C24151D0EA"
let room = "/channels/" + channel
let conversation = room + "/threads/" + thread
let replies = conversation + "/replies/" + message
for path in ["/alerts?unread=1", "/alerts?unread=true"] {
  precondition(ChatPath.canOpenFromChannels(path) && ChatPath.unreadAlertsOnly(path), path)
}
for path in ["/alerts", "/alerts?unread=false", "/alerts?unread=0"] {
  precondition(!ChatPath.unreadAlertsOnly(path), path)
}
for path in [room, conversation, replies, replies + "?message=" + message, conversation + "?messageId=" + message,
             room + "/files", room + "/info", room + "/info?section=webhooks", room + "/info/members",
             room + "/info/members/add", conversation + "/info", conversation + "/info/members",
             conversation + "?tab=files&files-view=thread",
             conversation + "/tools/browser?take=" + message, conversation + "/tools/conversations",
             room + "/search", room + "/tools/conversations", room + "/tools/browser",
             room + "/tools/browser?session=team", room + "/tools/browser?handoff=" + message,
             room + "/tools/browser?take=" + message, room + "?research=" + thread, room + "?tab=files",
             "/threads", "/threads?research=new", "/unread-messages", "/unread-messages?channelId=" + channel,
             "/alerts", "/alerts?unread=true&page=1"] {
  precondition(ChatPath.canOpenFromChannels(path), path)
}
for path in [room + "#review", conversation + "?compose=research",
             replies + "?message=invalid", replies + "?tab=files",
             room + "?tab=files&files-view=thread", conversation + "?files-view=thread",
             conversation + "?tab=files&files-view=thread&files-view=thread",
             conversation + "?tab=files&files-view=other",
             room + "/threads/invalid/tools/browser", conversation + "/tools/other", room + "/threads/invalid", room + "/threads/" + thread + "/unknown", "/channels/new",
             room + "/tools/unknown", room + "/tools/browser?session=other",
             room + "/tools/browser?take=other",
             "/admin/computers?accessChange=" + channel + "#confirmationToken=test", "//elsewhere.example/channels/" + channel] {
  precondition(!ChatPath.canOpenFromChannels(path), path)
}
precondition(ChatPath.message(replies + "?message=" + message) == message)
precondition(ChatPath.message(conversation + "?messageId=" + message) == message)
precondition(ChatPath.tab(room + "?tab=files") == "files")
let filesOffset = "&files-cursor=after_200-a&files-page=2&files-trail=after_100&files-scope="
let roomFiles = room + "?tab=files" + filesOffset + channel
let threadFiles = conversation + "?tab=files&files-view=thread" + filesOffset + thread
precondition(ChatPath.fileCursor(roomFiles) == "after_200-a")
precondition(ChatPath.fileCursor(threadFiles) == "after_200-a")
precondition(ChatPath.fileCursor(conversation + "?tab=files" + filesOffset + channel) == "after_200-a")
precondition(ChatPath.fileCursor(conversation + "?tab=files" + filesOffset + thread) == nil)
precondition(ChatPath.fileCursor(room + "?tab=files&files-cursor=old") == nil)
precondition(!ChatPath.canOpenFromChannels(roomFiles + "&files-cursor=twice"))
precondition(!ChatPath.canOpenFromChannels(room + "?tab=messages" + filesOffset + channel))
precondition(!ChatPath.canOpenFromChannels(room + "?tab=files&files-cursor=%2F"))
// A conversation offers its tickets; its info pages and a reply thread do not.
precondition(ChatPath.tab(room + "?tab=tickets") == "tickets")
precondition(ChatPath.canOpenFromChannels(room + "?tab=tickets"))
precondition(ChatPath.canOpenFromChannels(conversation + "?tab=tickets"))
precondition(!ChatPath.canOpenFromChannels(room + "/info?tab=tickets"))
precondition(!ChatPath.canOpenFromChannels(replies + "?tab=tickets"))
precondition(ChatPath.infoSection(room + "/info?section=webhooks") == "webhooks")
precondition(ChatPath.research(room + "?research=" + thread) == thread)
// A push names the call to answer in a room, never in a reply thread, and only by its id.
let incoming = "C6B6E1D2-8888-4A9E-9B1B-2C3D4E5F6071"
precondition(ChatPath.canOpenFromChannels(room + "?incomingCall=" + incoming))
precondition(ChatPath.canOpenFromChannels(conversation + "?incomingCall=" + incoming))
precondition(!ChatPath.canOpenFromChannels(replies + "?incomingCall=" + incoming))
precondition(!ChatPath.canOpenFromChannels(room + "?incomingCall=not-a-call"))
let both = conversation + "?message=" + message + "&incomingCall=" + incoming
precondition(ChatPath.canOpenFromChannels(both))
precondition(ChatPath.incomingCall(both) == incoming)
precondition(ChatPath.incomingCall(room) == nil)
// A trigger's link connects a repository over the channel itself, never in a reply thread.
precondition(ChatPath.canOpenFromChannels(room + "?repositorySetup=" + incoming))
precondition(!ChatPath.canOpenFromChannels(replies + "?repositorySetup=" + incoming))
precondition(!ChatPath.canOpenFromChannels(room + "?repositorySetup=not-an-agent"))
precondition(ChatPath.repositorySetup(conversation + "?repositorySetup=" + incoming) == incoming)
precondition(ChatPath.repositorySetup(room) == nil)
precondition(ChatPath.channelFilter("/unread-messages?channelId=" + channel) == channel)
let inboxProjectID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
let inboxAccountID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"
let inboxChannelID = "cccccccc-cccc-4ccc-8ccc-cccccccccccc"
let inboxCardMessageID = "dddddddd-dddd-4ddd-8ddd-dddddddddddd"

for path in [
  "/channels/inbox",
  "/channels/inbox/all",
  "/channels/inbox/threads",
  "/channels/inbox/unread",
  "/channels/inbox/unread?section=direct",
  "/channels/inbox/direct",
  "/channels/inbox/shared",
  "/channels/inbox/projects/" + inboxProjectID,
  "/channels/inbox/mail/gmail/" + inboxAccountID + "/msg-thread-1",
  "/channels/inbox/mail/compose?mode=reply_all",
] {
  precondition(ChatPath.canOpenFromChannels(path), path)
}

precondition(ChatPath.inboxRoute("/channels/inbox") == .mailInbox(account: nil, folder: nil, filter: nil))
precondition(ChatPath.inboxRoute("/mail") == .mailAccounts)
precondition(ChatPath.canonicalPath(for: .mailAccounts) == "/mail")
precondition(ChatPath.inboxRoute("/channels/inbox/direct") == .unread(.direct))
precondition(ChatPath.inboxRoute("/channels/inbox/shared") == .unread(.shared))
precondition(ChatPath.inboxRoute("/channels/inbox/projects/" + inboxProjectID) == .unread(.project(inboxProjectID)))
if case .mailThread(let account, let threadID, let folder)? =
  ChatPath.inboxRoute("/channels/inbox/mail/gmail/" + inboxAccountID + "/thread-99?folder=INBOX")
{
  precondition(account.source == "gmail" && account.accountID == inboxAccountID)
  precondition(threadID == "thread-99" && folder == "INBOX")
  precondition(
    ChatPath.canonicalPath(for: .mailThread(account: account, threadID: threadID, folder: folder))
      == "/channels/inbox/mail/gmail/\(inboxAccountID)/threads/thread-99?folder=INBOX"
  )
} else {
  preconditionFailure("3-segment mail thread route should parse")
}
if case .mailCompose(let target)? = ChatPath.inboxRoute("/channels/inbox/mail/compose?mode=reply_all") {
  precondition(target.mode == "replyAll")
} else {
  preconditionFailure("compose mode=reply_all should normalize to replyAll")
}
let mixedGroups: [ChatPath.InboxTriageScope] = [.direct, .project(inboxProjectID), .direct, .shared]
let directOnly = ChatPath.UnreadSection(path: "/channels/inbox/unread?section=direct")
precondition(ChatPath.unreadRequests(for: mixedGroups.filter(directOnly.includes)) == [["scope": "direct"]])
let projectsOnly = ChatPath.UnreadSection(path: "/channels/inbox/unread?section=projects")
precondition(ChatPath.unreadRequests(for: mixedGroups.filter(projectsOnly.includes)) == [
  ["scope": "project", "projectId": inboxProjectID],
])
precondition(ChatPath.unreadRequests(for: mixedGroups.filter(ChatPath.UnreadSection.shared.includes)) == [
  ["scope": "shared"],
])
precondition(ChatPath.unreadRequests(for: mixedGroups).count == 3)
precondition(ChatPath.unreadRequests(for: []).isEmpty)

// One channel's unread messages are a list of their own, not the inbox's triage.
precondition(ChatPath.channelUnread("/channels/inbox/unread?channelId=" + inboxChannelID) == inboxChannelID)
precondition(ChatPath.inboxRoute("/channels/inbox/unread?channelId=" + inboxChannelID) == nil)
let agentCardCompose = "/channels/inbox/mail/gmail/" + inboxAccountID + "/compose"
if case .mailCompose(let target)? =
  ChatPath.connectedMailRoute(agentCardCompose + "?agentCard=" + inboxCardMessageID + "&threadId=proof") {
  precondition(target.agentCardID == inboxCardMessageID && target.threadID == "proof")
  precondition(
    ChatPath.canonicalPath(for: .mailCompose(target))
      == agentCardCompose + "?threadId=proof&agentCard=" + inboxCardMessageID)
} else {
  preconditionFailure("Edit on an agent's mail card should open the composer")
}
precondition(ChatPath.canOpenFromChannels("/mail/mailbox/" + inboxAccountID + "/compose?agentCard=" + inboxCardMessageID))
for refused in [agentCardCompose + "?agentCard=card", agentCardCompose + "?agentCard=",
                agentCardCompose + "?agentCard=" + inboxCardMessageID + "&to=other@example.com",
                agentCardCompose + "?agentCard=" + inboxCardMessageID + "&agentCard=" + inboxCardMessageID,
                "/channels/inbox/mail/microsoft/" + inboxAccountID + "/compose?agentCard=" + inboxCardMessageID,
                "/channels/inbox/mail/gmail/" + inboxAccountID + "?agentCard=" + inboxCardMessageID] {
  precondition(!ChatPath.canOpenFromChannels(refused))
}

let canonicalAccount = "/channels/inbox/mail/mailbox/" + inboxAccountID
let canonicalFolder = canonicalAccount + "?folder=Studio%20reviews"
let connectedAccount = ChatPath.MailAccountRouteRef(source: "mailbox", accountID: inboxAccountID)
precondition(ChatPath.connectedMailRoute(canonicalFolder) == .mailInbox(
  account: connectedAccount, folder: "Studio reviews", filter: nil
))
let providerThread: ChatPath.InboxRoute = .mailThread(account: connectedAccount, threadID: "studio/proof%20", folder: "Studio reviews")
let encodedThread = ChatPath.canonicalPath(for: providerThread)
precondition(encodedThread == canonicalAccount + "/threads/studio%2Fproof%2520?folder=Studio%20reviews")
precondition(ChatPath.connectedMailRoute(encodedThread) == providerThread)
for endpoint in ["/api/v1/comms/mail/accounts/mailbox/\(inboxAccountID)/threads",
                 "/api/v1/comms/mail/accounts/mailbox/\(inboxAccountID)/threads/provider-thread"] {
  var apiPath = URLComponents()
  apiPath.percentEncodedPath = endpoint
  ChatPath.setFormQuery([URLQueryItem(name: "folder", value: "Review + Tax & Ops")], on: &apiPath)
  precondition(apiPath.string == endpoint + "?folder=Review%20%2B%20Tax%20%26%20Ops")
  precondition(apiPath.queryItems?.first?.value == "Review + Tax & Ops")
}
if case .mailCompose(let target)? = ChatPath.connectedMailRoute(canonicalAccount + "/compose?reply=receipt&threadId=proof") {
  precondition(target.account == connectedAccount && target.replyMessageID == "receipt" && target.threadID == "proof")
} else {
  preconditionFailure("canonical compose should retain the account and reply context")
}
for path in ["/channels/inbox", "/channels/inbox/threads", "/channels/inbox/mail/gmail/gmail-1",
             canonicalAccount + "/legacy-thread", canonicalAccount + "/compose?agentCard=card",
             canonicalAccount + "?unsupported=1", canonicalAccount + "#reader"] {
  precondition(ChatPath.connectedMailRoute(path) == nil, path)
}

print("Channels preserves message jumps, research, alerts, info and tool addresses natively")
