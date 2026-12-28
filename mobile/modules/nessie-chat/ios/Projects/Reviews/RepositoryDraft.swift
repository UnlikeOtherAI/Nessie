import Foundation

/// A repository as somebody gives it, and the rules the web's `repository-form.ts` applies to it.
struct RepositoryDraft: Equatable {
  var host = "github" {
    didSet { if host != oldValue { allowed = false } }
  }
  var address = "" {
    didSet { if address != oldValue { allowed = false } }
  }
  var branch = "main"
  var token = ""
  /// Whoever names a repository says that it may be reviewed.
  var allowed = false
  /// The repository reviewed so far; `.null` before the first.
  let current: ChatValue
  /// A security project's code is never public; an ordinary project's may be.
  let security: Bool

  init(current: ChatValue = .null, security: Bool) {
    self.current = current
    self.security = security
    guard current != .null else { return }
    host = current["host"].text
    address = current["label"].text
    branch = current["branch"].text
  }

  private static func trimmed(_ text: String) -> String {
    text.trimmingCharacters(in: .whitespacesAndNewlines)
  }

  var repository: String { Self.trimmed(address) }

  /// It is not the repository that was reviewed so far, so permission is asked for.
  var another: Bool {
    current == .null || current["label"].text != repository || current["host"].text != host
  }

  /// A token is stored for this repository, so the field may stay empty.
  var tokenKept: Bool { current["hasToken"].yes && !another }
  var tokenNeeded: Bool { security && !tokenKept }

  private func matches(_ pattern: String) -> Bool {
    repository.range(of: pattern, options: [.regularExpression, .caseInsensitive]) != nil
  }

  /// An address to fetch from, or the `owner/name` GitHub and GitLab use. A token inside an address would be
  /// shown wherever the address is, so it belongs in its own field.
  private var isAddress: Bool {
    if matches("^https?://[^/]*@") { return false }
    return matches(#"^(https?://|ssh://|git@)\S+"#) || (host != "git" && matches(#"^[\w.-]+(/[\w.-]+)+$"#))
  }

  /// The fields are filled; permission is asked for separately.
  var filled: Bool {
    isAddress && !Self.trimmed(branch).isEmpty && (!tokenNeeded || !Self.trimmed(token).isEmpty)
  }

  var ready: Bool { filled && (!another || allowed) }

  /// As a request body takes it.
  var input: [String: Any] {
    var body: [String: Any] = ["branch": Self.trimmed(branch), "host": host, "repository": repository]
    let given = Self.trimmed(token)
    if !given.isEmpty { body["token"] = given }
    return body
  }
}
