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
print("Channels preserves message jumps, research, alerts, info and tool addresses natively")
