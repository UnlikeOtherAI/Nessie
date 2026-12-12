import Foundation

let channel = "A9B09A87-13AB-423D-9F87-94F97D68FA2F"
let thread = "614B10BE-27B1-4820-89C1-4DB11414E992"
let message = "25EA1E97-E08C-43AC-80A8-F2C24151D0EA"
let room = "/channels/" + channel
let conversation = room + "/threads/" + thread
let replies = conversation + "/replies/" + message
for path in [room, conversation, replies, replies + "?message=" + message, conversation + "?messageId=" + message,
             room + "/files", room + "/info", room + "/info?section=webhooks", room + "/info/members",
             room + "/info/members/add", conversation + "/info", conversation + "/info/members",
             room + "/search", room + "/tools/conversations", room + "?research=" + thread, room + "?tab=files",
             "/threads", "/threads?research=new", "/unread-messages", "/unread-messages?channelId=" + channel,
             "/alerts", "/alerts?unread=true&page=1"] {
  precondition(ChatPath.canOpenFromChannels(path), path)
}
for path in [room + "#review", conversation + "?compose=research",
             replies + "?message=invalid", replies + "?tab=files",
             room + "/threads/invalid", room + "/threads/" + thread + "/unknown", "/channels/new",
             room + "/tools/browser",
             "/admin/computers?accessChange=" + channel + "#confirmationToken=test", "//elsewhere.example/channels/" + channel] {
  precondition(!ChatPath.canOpenFromChannels(path), path)
}
precondition(ChatPath.message(replies + "?message=" + message) == message)
precondition(ChatPath.message(conversation + "?messageId=" + message) == message)
precondition(ChatPath.tab(room + "?tab=files") == "files")
precondition(ChatPath.infoSection(room + "/info?section=webhooks") == "webhooks")
precondition(ChatPath.research(room + "?research=" + thread) == thread)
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
precondition(!ChatPath.canOpenFromChannels("/channels/inbox/unread?channelId=" + inboxChannelID))
precondition(!ChatPath.canOpenFromChannels("/channels/inbox/mail/gmail/" + inboxAccountID + "/compose?agentCard=" + inboxCardMessageID))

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
