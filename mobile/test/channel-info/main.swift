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

let original = ChannelInfoDraft(room)
var draft = original
draft.topic = "  New plan  "
let renamed = ChatValue.object([
  "label": .string("ux"), "topic": .string("Plans"), "description": .string("From another member"),
])
draft.accept(renamed, replacing: original)
precondition(draft.label == "ux" && draft.description == "From another member")
precondition(draft.topic == "  New plan  ")
let patch = draft.changes(from: renamed, normalizedLabel: "ux")
precondition(patch.count == 1 && patch["topic"] as? String == "New plan")

let submitted = draft
draft.topic = "Edited during save"
let saved = ChatValue.object(["label": .string("ux"), "topic": .string("New plan")])
draft.accept(saved, replacing: submitted)
precondition(draft.topic == "Edited during save" && draft.description.isEmpty)
draft.topic = " "
precondition(draft.changes(from: saved, normalizedLabel: "ux")["topic"] is NSNull)
draft = submitted
draft.accept(saved, replacing: submitted)
precondition(draft == ChannelInfoDraft(saved))
precondition(draft.changes(from: saved, normalizedLabel: "ux").isEmpty)
