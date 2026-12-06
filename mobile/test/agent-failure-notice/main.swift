import Foundation

// Host check of ChatAgentFailureNotice.swift: a run's stored failure key reads as the notice, and prose
// that merely contains a key stays as written. Compile with ChatWire.swift.

func str(_ text: String) -> ChatValue { .string(text) }
func obj(_ fields: [String: ChatValue]) -> ChatValue { .object(fields) }
func expect(_ condition: Bool, _ message: String) {
  if !condition {
    FileHandle.standardError.write(Data(("FAIL: " + message + "\n").utf8))
    exit(1)
  }
}

// A stand-in for the Czech catalogue: one translated entry, every other key falls through as English.
let czech = ChatAgentFailureNotice.copy["local_pickup_deadline"]!
func localize(_ key: String) -> String {
  key == czech ? "Počítač tento požadavek nepřevzal před uplynutím lhůty." : key
}
func text(_ message: ChatValue) -> String? { ChatAgentFailureNotice.text(message, localize: localize) }

// The stored shape seen on the phone: the content is the bare key, the notice is in metadata.
let stored = obj([
  "role": str("assistant"), "content": str("local_pickup_deadline"),
  "metadata": obj(["agentFailureNotice": obj(["key": str("local_pickup_deadline")])]),
])
expect(text(stored) == "Počítač tento požadavek nepřevzal před uplynutím lhůty.", "stored notice is translated")

let english = obj([
  "role": str("assistant"), "content": str("local_generation_deadline"),
  "metadata": obj(["agentFailureNotice": obj(["key": str("local_generation_deadline")])]),
])
expect(text(english) == ChatAgentFailureNotice.copy["local_generation_deadline"], "untranslated notice reads in English")

// Prose that contains the literal is the message.
expect(text(obj(["role": str("assistant"), "content": str("local_pickup_deadline"), "metadata": obj([:])])) == nil,
  "assistant prose without a notice is unchanged")
expect(text(obj(["role": str("assistant"), "content": str("local_pickup_deadline")])) == nil,
  "assistant prose without metadata is unchanged")
expect(text(obj([
  "role": str("user"), "content": str("local_pickup_deadline"),
  "metadata": obj(["agentFailureNotice": obj(["key": str("local_pickup_deadline")])]),
])) == nil, "a person's message never opts in")
expect(text(obj([
  "role": str("assistant"), "content": str("local_pickup_deadline"),
  "metadata": obj(["authorship": str("person"),
    "agentFailureNotice": obj(["key": str("local_pickup_deadline")])]),
])) == nil, "person-authored delegated text never opts in")

// A notice this build does not know reads as the unexpected-error copy, like the web schema.
expect(text(obj([
  "role": str("assistant"), "content": str("future_key"),
  "metadata": obj(["agentFailureNotice": obj(["key": str("future_key")])]),
])) == ChatAgentFailureNotice.copy["unknown"], "unknown key reads as unknown")
expect(text(obj([
  "role": str("assistant"), "content": str(""), "metadata": obj(["agentFailureNotice": .null]),
])) == ChatAgentFailureNotice.copy["unknown"], "malformed notice reads as unknown")

let malformedFields: [(String, ChatValue)] = [
  ("provider", .number(42)), ("model", .null), ("minutes", .number(1.5)), ("minutes", .number(0)),
]
for (field, value) in malformedFields {
  expect(text(obj([
    "role": str("assistant"), "content": str("provider_rejected"),
    "metadata": obj(["agentFailureNotice": obj(["key": str("provider_rejected"), field: value])]),
  ])) == ChatAgentFailureNotice.copy["unknown"], "invalid optional \(field) uses the unexpected-error copy")
}

// Arguments land in their positions.
expect(text(obj([
  "role": str("assistant"), "content": str("local_cli_unsupported"),
  "metadata": obj(["agentFailureNotice": obj([
    "key": str("local_cli_unsupported"), "subject": str("Codex"), "computer": str("Maxis"),
  ])]),
])) == "Codex on Maxis is missing a setting Nessie needs. Update Codex there, then try again.", "repeated subject")
expect(text(obj([
  "role": str("assistant"), "content": str("provider_rejected"),
  "metadata": obj(["agentFailureNotice": obj([
    "key": str("provider_rejected"), "provider": str("openai"), "model": str("gpt-5"),
  ])]),
])) == "The model provider (openai) rejected this request for the configured model `gpt-5`. Ask a team owner or admin to check the model configuration.", "provider details")
expect(text(obj([
  "role": str("assistant"), "content": str("provider_rejected"),
  "metadata": obj(["agentFailureNotice": obj(["key": str("provider_rejected")])]),
])) == "The model provider rejected this request for the configured model. Ask a team owner or admin to check the model configuration.", "absent provider details")

print("agent failure notice checks passed")
