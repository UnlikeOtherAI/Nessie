import Foundation

let channel = "/channels/46b2934f-1352-4474-9c10-4342d986b151"
let thread = channel + "/threads/bab302ca-50cd-44a5-b135-0214a10d167e"
let reply = thread + "/replies/d18126f4-2451-47ca-8fa4-bd8351b1855b"
let jump = "?message=063d4b0c-2598-42ce-b9aa-01f4b1ce0221"

for path in ["/threads", "/unread-messages", channel, channel + "/info", thread, reply] {
  precondition(ChatDestination.owns(path), "Expected a native page for " + path)
}
for path in [thread + jump, reply + jump, thread + "#message", channel + "?tab=files",
             thread + "/info", channel + "/search", channel + "/threads/unknown", "/agents/new"] {
  precondition(!ChatDestination.owns(path), "Expected the web presenter for " + path)
}
