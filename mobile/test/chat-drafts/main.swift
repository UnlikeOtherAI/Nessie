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
let firstKey = first.beginConversation()
precondition(first.beginConversation() == firstKey)
precondition(store(team: "finance").read("agent") == nil)
precondition(store(team: "product").read("other-agent") == nil)

let reopened = ChatComposerDraft()
reopened.restore(from: store(team: "product"), destination: "agent")
precondition(reopened.text == first.text && reopened.beginConversation() == firstKey)
reopened.text += " for Friday"
precondition(reopened.beginConversation() != firstKey)
reopened.clear()
precondition(store(team: "product").read("agent") == nil)

// A draft saved before the conversation key was added can still be opened.
let older = Data(#"{"text":"old draft","alsoSend":false,"attachments":[],"agents":{},"people":{}}"#.utf8)
let decoded = try JSONDecoder().decode(ChatStoredDraft.self, from: older)
precondition(decoded.text == "old draft" && decoded.conversationKey == nil)
print("Agent conversation retries and scoped draft restoration passed")
