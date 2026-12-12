import Foundation

let channel = "/channels/46b2934f-1352-4474-9c10-4342d986b151"
let thread = channel + "/threads/bab302ca-50cd-44a5-b135-0214a10d167e"
let reply = thread + "/replies/d18126f4-2451-47ca-8fa4-bd8351b1855b"
let message = "063d4b0c-2598-42ce-b9aa-01f4b1ce0221"
let jump = "?message=" + message

for path in ["/threads", "/unread-messages", "/unread-messages?channelId=46b2934f-1352-4474-9c10-4342d986b151",
             "/alerts", channel, channel + "/files", channel + "/info", channel + "/info/members",
             channel + "/info/members/add", channel + "/search", channel + "/tools/conversations",
             channel + "?tab=files", channel + "?research=" + message, thread, thread + "/info", reply] {
  precondition(ChatPath.canOpenFromChannels(path), "Expected a native page for " + path)
}
for path in [channel, thread, reply] {
  let address = path + jump
  precondition(ChatPath.canOpenFromChannels(address), "Expected a native message jump for " + address)
  precondition(ChatPath.parts(address) == ChatPath.parts(path), "The message query changed the conversation path")
  precondition(ChatPath.message(address) == message, "The message target was lost")
}
for path in [thread + "#message", thread + "?message=unknown",
             channel + "/tools/browser", channel + "/threads/unknown", "/agents/new"] {
  precondition(!ChatPath.canOpenFromChannels(path), "Expected the web presenter for " + path)
}
