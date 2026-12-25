import Foundation

/// Why something failed, in the person's language. A sentence this app raised itself is already translated;
/// the server's own is English and is never shown.
func inboxReason(_ error: Error, fallback: String = "tickets.retry") -> String {
  if let failure = error as? ChatFailure {
    if failure.status == nil { return failure.message }
    if failure.code == "ASSIGNEE_LANGUAGE_REQUIRED" { return inboxText("agentLine.languageRequired") }
  }
  return inboxText(fallback)
}

/// A translated conversation answers in the client's language: the words are translated as they go out,
/// and the person's own travel with them.
@MainActor
func inboxTranslatedReply(_ api: ChatAPI, detail: ChatValue, base: String, _ body: String,
  anchor: String) async throws -> (body: String, source: [String: String]?) {
  let translation = detail["translation"]
  guard translation["active"].yes, !body.isEmpty else { return (body, nil) }
  let policy = detail["clientLanguagePolicy"]
  var target = policy["preferredLanguage"].text
  if target.isEmpty { target = policy["languages"].items.first?.text ?? "" }
  if target.isEmpty {
    let detected = try await api.get(base + "/messages/" + inboxSegment(anchor) + "/translation", "POST",
      ["targetLanguage": translation["targetLanguage"].text])
    target = detected["sourceLanguage"].text
    if inboxLanguage(target) == inboxLanguage(translation["targetLanguage"].text) { return (body, nil) }
  }
  guard !target.isEmpty && target != "und" else { return (body, nil) }
  let result = try await api.get(base + "/reply-translation", "POST", ["body": body, "targetLanguage": target])
  guard inboxLanguage(result["sourceLanguage"].text) != inboxLanguage(target) else { return (body, nil) }
  return (result["body"].text, ["body": body, "sourceLanguage": result["sourceLanguage"].text,
    "targetLanguage": result["targetLanguage"].text])
}
