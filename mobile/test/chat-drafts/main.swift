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

// After a relaunch or run transition, keep the first dispatch with the retry key.
let queued = DevMessageDispatch(mode: .queue, targetRunId: nil, provider: "codex", model: "one")
let nextRun = DevMessageDispatch(mode: .steer, targetRunId: "new", provider: "codex", model: "two")
let followUp = ChatComposerDraft()
followUp.restore(from: store(team: "product"), destination: "dev/thread")
followUp.text = "Check the build"
let queuedKey = try followUp.beginSubmission(dispatch: queued)
let restoredFollowUp = ChatComposerDraft()
restoredFollowUp.restore(from: store(team: "product"), destination: "dev/thread")
let retryKey = try restoredFollowUp.beginSubmission(dispatch: nextRun)
precondition(retryKey == queuedKey && restoredFollowUp.devDispatch == queued)
restoredFollowUp.text += " again"
precondition(restoredFollowUp.devDispatch == nil)
let changedKey = try restoredFollowUp.beginSubmission(dispatch: nextRun)
precondition(changedKey != queuedKey && restoredFollowUp.devDispatch == nextRun)
restoredFollowUp.clear()
precondition(restoredFollowUp.devDispatch == nil)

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
// Two people on one device, in folders of this check's own: `forget` empties the temporary folder too.
let device = directory.appendingPathComponent("device", isDirectory: true)
let passing = directory.appendingPathComponent("passing", isDirectory: true)
for place in [device, passing] {
  try FileManager.default.createDirectory(at: place, withIntermediateDirectories: true)
}
PersonStore.places = PersonStore.Places(support: device, passing: passing)
func own(_ user: String) -> ChatDraftStore {
  ChatDraftStore(scope: ChatDraftScope(
    endpoint: endpoint, generation: "session", user: user, organization: "org", team: "product"))
}
let words = ChatStoredDraft(text: "Not sent yet")
let defaults = UserDefaults.standard
let mine = PersonStore.key("check", user: "person-sam", earlier: "check.earlier")
let theirs = PersonStore.key("check", user: "person-kim")
for key in [mine, theirs] { defaults.set("kept", forKey: key) }
defer { for key in [mine, theirs] { defaults.removeObject(forKey: key) } }
precondition(own("person-sam").write("room", words) && own("person-kim").write("room", words))
// An attachment that was opened, and a file an earlier version kept without a name on it.
try Data().write(to: passing.appendingPathComponent("opened.pdf"))
let unnamed = device.appendingPathComponent("NessieChatDrafts", isDirectory: true)
try FileManager.default.createDirectory(at: unnamed, withIntermediateDirectories: true)

try PersonStore.forget("person-sam")
precondition(own("person-sam").read("room") == nil && own("person-kim").read("room") == words)
precondition(defaults.object(forKey: mine) == nil && defaults.string(forKey: theirs) == "kept")
let opened = try FileManager.default.contentsOfDirectory(atPath: passing.path)
precondition(opened.isEmpty)
precondition(!FileManager.default.fileExists(atPath: unnamed.path))
// A screen that closes after its person has left keeps nothing, until they are here again.
precondition(!own("person-sam").write("room", words))
PersonStore.arrived("person-sam")
precondition(own("person-sam").write("room", words))

print("Agent conversation retries and scoped draft restoration passed")
