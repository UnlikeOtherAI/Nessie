import Foundation

let channel = "A9B09A87-13AB-423D-9F87-94F97D68FA2F"
let thread = "614B10BE-27B1-4820-89C1-4DB11414E992"
let message = "25EA1E97-E08C-43AC-80A8-F2C24151D0EA"
let room = "/channels/" + channel
let conversation = room + "/threads/" + thread
let replies = conversation + "/replies/" + message
for path in [room, conversation, replies, replies + "?message=" + message, room + "/files", room + "/info",
             room + "/search", "/threads", "/unread-messages"] {
  precondition(ChatPath.canOpenFromChannels(path), path)
}
for path in [room + "?research=" + thread, room + "?tab=files", room + "#review", conversation + "?compose=research",
             replies + "?message=invalid", replies + "?message=" + message + "&research=" + thread,
             room + "/threads/invalid", room + "/threads/" + thread + "/unknown", "/channels/new",
             "/admin/computers?accessChange=" + channel + "#confirmationToken=test", "//elsewhere.example/channels/" + channel] {
  precondition(!ChatPath.canOpenFromChannels(path), path)
}
precondition(ChatPath.message(replies + "?message=" + message) == message)
print("Channels preserves message jumps and forwards complete research, tab and external-screen addresses")
