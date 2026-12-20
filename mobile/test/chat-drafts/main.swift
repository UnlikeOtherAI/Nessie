import Foundation

// Exercise the file used by the agent conversation starter across two app sessions.
let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
defer { try? FileManager.default.removeItem(at: directory) }
let endpoint = URL(fileURLWithPath: "/fixture")
func store(team: String) -> ChatDraftStore {
  let scope = ChatDraftScope(endpoint: endpoint, generation: "session", user: "sam", organization: "org", team: team)
  return ChatDraftStore(scope: scope, directory: directory)
}
let first = ChatComposerDraft()
first.restore(from: store(team: "product"), destination: "agent")
first.text = "Review the agenda"
let firstKey = try first.beginSubmission()
let retried = try first.beginSubmission()
precondition(retried == firstKey)
precondition(store(team: "finance").read("agent") == nil)
precondition(store(team: "product").read("other-agent") == nil)

let reopened = ChatComposerDraft()
reopened.restore(from: store(team: "product"), destination: "agent")
let restored = try reopened.beginSubmission()
precondition(reopened.text == first.text && restored == firstKey)
reopened.text += " for Friday"
let edited = try reopened.beginSubmission()
precondition(edited != firstKey)
reopened.clear()
precondition(store(team: "product").read("agent") == nil)

// An existing file in place of the store folder simulates an unwritable disk.
let blocked = directory.appendingPathComponent("blocked")
try Data().write(to: blocked)
let note = ChatComposerDraft()
let scope = ChatDraftScope(endpoint: endpoint, generation: "session", user: "sam", organization: "org", team: "product")
let noteStore = ChatDraftStore(scope: scope, directory: blocked)
note.restore(from: noteStore, destination: "note")
note.text = "Call on Friday"
for _ in 0..<2 {
  do {
    _ = try note.beginSubmission()
    preconditionFailure("Must not post before the key reaches disk")
  } catch is CocoaError {}
}
let retained = note.conversationKey
try FileManager.default.removeItem(at: blocked)
let recovered = try note.beginSubmission()
precondition(retained == recovered && noteStore.read("note")?.conversationKey == recovered)

// A draft saved before the conversation key was added can still be opened.
let older = Data(#"{"text":"old draft","alsoSend":false,"attachments":[],"agents":{},"people":{}}"#.utf8)
let decoded = try JSONDecoder().decode(ChatStoredDraft.self, from: older)
precondition(decoded.text == "old draft" && decoded.conversationKey == nil)
print("Agent conversation retries and scoped draft restoration passed")
