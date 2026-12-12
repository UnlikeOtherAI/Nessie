import Foundation

let alex = "D52072F8-4147-4EBD-989E-49F1B5CA0501"
let other = "52B740F5-8EBF-410B-B0B4-CC4620DDC104"
let matej = "C1B3C59B-D43E-4A26-ACF5-EBF31F82F2A0"

func person(_ id: String, _ name: String, deactivated: Bool = false) -> ChatValue {
  .object(["displayName": .string(name), "id": .string(id),
    "deactivatedAt": deactivated ? .string("2026-11-26") : .null])
}

let entries = [person(alex, "Alex Example"), person(matej, "Matěj Machač")]
let unique = ChatMentions(people: entries + [person(other, "Alex Example", deactivated: true)])
let duplicate = ChatMentions(people: entries + [person(other, "ALEX EXAMPLE")])

func message(_ users: [String], editedAt: ChatValue = .null) -> ChatValue {
  .object(["metadata": .object(["mentions": .object(["userIds": .array(users.map(ChatValue.string))])]),
    "editedAt": editedAt])
}

func targets(_ text: String, directory: ChatMentions, message: ChatValue = .null) -> [String] {
  let result = directory.markedUp(ChatMentions.markdown(text), message: message)
  return result.runs.compactMap { run in
    guard let link = run.link, link.scheme == ChatMentions.scheme else { return nil }
    return link.lastPathComponent
  }
}

let czech = "@MATĚJ Machač".decomposedStringWithCanonicalMapping
precondition(targets("👋 “\(czech)” and (@Alex Example)", directory: unique) == [matej, alex])
precondition(targets("@Alex Example", directory: duplicate) == [])
precondition(targets("@Alex Example", directory: duplicate, message: message([other])) == [other])
precondition(targets("@Alex Example", directory: duplicate, message: message([alex, other])) == [])
let edited = message([other], editedAt: .string("today"))
precondition(targets("@Alex Example", directory: duplicate, message: edited) == [])
precondition(targets("@Alex Example", directory: unique, message: message([other])) == [])
let protected = [
  "person@Matěj.invalid and https://example.test/u/@Alex Example",
  "`@Alex Example` and [**@Matěj Machač**](https://example.test)",
  "~~~text", "@Matěj Machač", "~~~",
  "```swift", "@Alex Example", "```",
  "[@Alex Example](nessie-chat-mention://person/" + alex + ")"
]
precondition(targets(protected.joined(separator: "\n"), directory: unique) == [])
precondition(targets((protected + ["**@Matěj Machač**"]).joined(separator: "\n"), directory: unique) == [matej])
print("iOS mention matching, ambiguity, Markdown protection and internal URL provenance passed")
