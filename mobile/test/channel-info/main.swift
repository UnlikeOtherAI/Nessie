import Foundation

let room = ChatValue.object([
  "id": .string("design"), "muted": .flag(false), "topic": .string("Plans"), "label": .string("design"),
])
let mute = ChatValue.object(["muted": .flag(true)])
let unmute = ChatValue.object(["muted": .flag(false)])
let updated = room.applyingMute(mute, for: "design")
precondition(updated?["muted"].yes == true)
precondition(updated?["topic"].text == "Plans")
precondition(updated?.applyingMute(unmute, for: "design") == room)
precondition(room.applyingMute(mute, for: "sales") == nil)
precondition(room.applyingMute(.null, for: "design") == nil)
