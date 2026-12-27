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

// A switch needs guidance on first use, and must not save any unsubmitted edits later.
precondition(ChatValue.null.switchingChannelPolicy(to: true, firstGuidance: "  ") == nil)
let longGuidance = String(repeating: "🌎", count: 2001)
precondition(ChatValue.null.switchingChannelPolicy(to: true, firstGuidance: longGuidance) == nil)
let first = ChatValue.null.switchingChannelPolicy(to: true, firstGuidance: "  Pozor na termíny  ")
precondition(first?["instructions"].text == "Pozor na termíny")
precondition(first?["minimumProbability"] == .number(0.8))
precondition(first?["enabled"].yes == true)
let work = ChatValue.object([
  "agentId": .string("assistant"), "principalUserId": .string("taylor"), "instructions": .string("Review"),
])
let policy = ChatValue.object([
  "enabled": .flag(false), "minimumProbability": .number(0.815), "instructions": .string("Stored guidance"),
  "questions": .array([.object(["options": .array([.object(["followUp": work])])])]),
])
let switched = policy.switchingChannelPolicy(to: true, firstGuidance: "Draft edits")
precondition(switched?["enabled"].yes == true)
precondition(switched?.switchingChannelPolicy(to: false, firstGuidance: "Draft edits") == policy)
var option = DecisionOptionDraft(
  idText: "review", description: "Review a draft", followUpAgentID: "assistant",
  followUpInstructions: "  Review  ", followUpPrincipalID: "taylor"
)
option.description = "Updated"
precondition(option.followUp?["principalUserId"] == "taylor" && option.followUp?["instructions"] == "Review")
option.followUpAgentID = "sales"
precondition(option.followUp?["agentId"] == "sales" && option.followUp?["principalUserId"] == nil)
option.followUpAgentID = ""
precondition(option.followUp == nil)
