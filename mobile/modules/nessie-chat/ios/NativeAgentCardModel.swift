import Foundation

/// What a person has typed or chosen on one card. Secrets live here and nowhere else.
struct NativeCardForm {
  var values: [String: ChatValue] = [:]
  var own: [String: String] = [:]
  var secrets: [String: String] = [:]
}

/// Reads a viewer-scoped agent card (`AgentCardPresenterSchema`) and builds the exact body a press sends
/// (`AgentCardRespondBodySchema`), the way the web card and the Android card do.
struct NativeAgentCardModel {
  static let defaultInputLimit = 500
  static let ownAnswerLimit = 500
  static let portraitKeys = ["portraitStyle", "gender", "hairColour", "skinColour", "details", "character"]

  let card: ChatValue

  var status: String { card["status"].text }
  var isOpen: Bool { status == "open" }
  var canRespond: Bool { isOpen && card["action"].text == "respond" }
  var blocks: [ChatValue] { card["blocks"].items }
  var actions: [ChatValue] { card["actions"].items }
  var isPortrait: Bool { card["portrait"] != .null }
  var isMail: Bool { card["service"]["key"].text == "mail" || card["mailCompose"] != .null }
  var login: ChatValue { card["browserLogin"] }
  var signInState: String { login["state"].text.isEmpty ? "waiting" : login["state"].text }

  /// A customer question and a password typed on a page in the agent's browser stay on the web presenter.
  var needsWeb: Bool {
    card["clientsQuestion"].yes
      || blocks.contains { $0["type"].text == "secret" && $0["delivery"].text == "page" }
  }

  /// The one Computers review a press can answer with.
  var isExecutorReview: Bool { actions.contains { $0["key"].text == "review" && $0["href"].text.isEmpty } }

  func matches(id: String, message: ChatValue) -> Bool {
    card["cardId"].text == id && card["messageId"].text == message.id
      && card["threadId"].text == message["threadId"].text
  }

  /// A cancelled mail draft leaves no card behind.
  var hidden: Bool { status == "cancelled" && card["service"]["key"].text == "mail" }

  // MARK: Values

  func block(_ key: String) -> ChatValue? { blocks.first { $0["key"].text == key && !key.isEmpty } }

  func value(_ field: ChatValue, _ form: NativeCardForm) -> ChatValue {
    let key = field["key"].text
    if status == "resolved" { return card["resolution"]["values"][key] }
    if let typed = form.values[key] { return typed }
    // A recipient list arrives as an array and is edited as text.
    let seeded = field["default"]
    if case .array(let items) = seeded { return .string(items.map(\.text).joined(separator: ", ")) }
    return seeded
  }

  func visible(_ field: ChatValue, _ form: NativeCardForm) -> Bool {
    let rule = field["showWhen"]
    guard field["type"].text == "input", rule != .null else { return true }
    let current = block(rule["field"].text).map { value($0, form) } ?? .null
    if current == .null, rule["equals"] == .flag(false) { return true }
    if case .string(let text) = current { return .string(text.trimmingCharacters(in: .whitespaces)) == rule["equals"] }
    return current == rule["equals"]
  }

  /// Optional recipients show only once they hold an address.
  func shown(_ field: ChatValue, _ form: NativeCardForm) -> Bool {
    guard visible(field, form) else { return false }
    guard card["service"]["key"].text == "mail", field["type"].text == "input",
      ["cc", "bcc"].contains(field["key"].text), field["required"] != .flag(true)
    else { return true }
    let current = value(field, form)
    return !current.text.trimmingCharacters(in: .whitespaces).isEmpty
  }

  func chosen(_ field: ChatValue, _ form: NativeCardForm) -> [String] {
    switch value(field, form) {
    case .array(let items): return items.map(\.text)
    case .string(let text): return text.isEmpty ? [] : [text]
    default: return []
    }
  }

  func ownAnswer(_ field: ChatValue, _ form: NativeCardForm) -> String {
    status == "resolved" ? card["resolution"]["ownAnswers"][field["key"].text].text
      : form.own[field["key"].text] ?? ""
  }

  func choose(_ field: ChatValue, option: String, _ form: NativeCardForm) -> NativeCardForm {
    var next = form
    let key = field["key"].text
    if field["mode"].text == "multiple" {
      let current = chosen(field, form)
      let order = field["options"].items.map { $0["value"].text }
      next.values[key] = .array(order.filter { $0 == option ? !current.contains($0) : current.contains($0) }
        .map(ChatValue.string))
    } else {
      next.values[key] = .string(option)
      next.own[key] = ""
    }
    return next
  }

  func typed(_ field: ChatValue, text: String, _ form: NativeCardForm) -> NativeCardForm {
    var next = form
    let key = field["key"].text
    next.own[key] = text
    if field["mode"].text == "single", !text.isEmpty { next.values.removeValue(forKey: key) }
    return next
  }

  /// The card's only field is one single choice, so its options answer it through the submitting action.
  var quickAction: ChatValue? {
    let fields = blocks.filter { ["choice", "input", "secret"].contains($0["type"].text) }
    guard isOpen, fields.count == 1, fields[0]["type"].text == "choice", fields[0]["mode"].text == "single"
    else { return nil }
    return actions.first { $0["submits"].yes && $0["href"].text.isEmpty }
  }

  // MARK: Press

  struct Press {
    var body: [String: Any]?
    var issues: [String: String] = [:]
  }

  private static let dateFormat: DateFormatter = {
    let formatter = DateFormatter()
    formatter.locale = Locale(identifier: "en_US_POSIX")
    formatter.timeZone = TimeZone(identifier: "UTC")
    formatter.dateFormat = "yyyy-MM-dd"
    formatter.isLenient = false
    return formatter
  }()

  /// `nil` when the typed answer does not fit the field.
  private func answer(_ field: ChatValue, _ raw: ChatValue) -> ChatValue? {
    switch field["input"].text {
    case "number":
      if case .number = raw { return raw }
      let text = raw.text.trimmingCharacters(in: .whitespaces)
      guard text.range(of: #"^[+-]?(?:\d+[.,]?\d*|[.,]\d+)$"#, options: .regularExpression) != nil,
        let number = Double(text.replacingOccurrences(of: ",", with: ".")), number.isFinite
      else { return nil }
      return .number(number)
    case "date":
      let text = raw.text
      guard text.range(of: #"^\d{4}-\d{2}-\d{2}$"#, options: .regularExpression) != nil,
        let date = Self.dateFormat.date(from: text), Self.dateFormat.string(from: date) == text
      else { return nil }
      return raw
    case "checkbox":
      if case .flag = raw { return raw }
      return nil
    case "select":
      return field["options"].items.contains { $0["value"] == raw } ? raw : nil
    default:
      let configuredLimit = field["maxLength"].count
      let limit = configuredLimit > 0 ? configuredLimit : Self.defaultInputLimit
      if case .string(let text) = raw, text.utf16.count <= limit { return raw }
      return nil
    }
  }

  func press(_ action: ChatValue, _ form: NativeCardForm) -> Press {
    var body: [String: Any] = ["actionKey": action["key"].text]
    let submits = action["submits"].yes
    let collects = action["collectsValues"].yes
    guard submits || collects else { return Press(body: body) }
    var values: [String: Any] = [:]
    var own: [String: String] = [:]
    var secrets: [String: String] = [:]
    var issues: [String: String] = [:]
    for field in blocks where visible(field, form) {
      let key = field["key"].text
      switch field["type"].text {
      case "input":
        let raw = value(field, form)
        let empty = raw == .null || raw == .string("")
        if empty {
          if submits, field["required"].yes { issues[key] = "required" }
        } else if let parsed = answer(field, raw) {
          values[key] = parsed.wire
        } else {
          issues[key] = "invalid"
        }
      case "secret":
        let secret = form.secrets[key]?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        if submits { if secret.isEmpty { issues[key] = "required" } else { secrets[key] = form.secrets[key] } }
      case "choice":
        let picked = chosen(field, form)
        let words = (form.own[key] ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        if !picked.isEmpty { values[key] = field["mode"].text == "single" ? picked[0] : picked }
        if !words.isEmpty, field["allowOwnAnswer"] != .flag(false) { own[key] = words }
        if submits, picked.isEmpty, own[key] == nil { issues[key] = "required" }
      default: break
      }
    }
    if isPortrait {
      for key in Self.portraitKeys {
        let text = form.values[key]?.text.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        if !text.isEmpty { values[key] = text }
      }
      values = portraitActive(values)
      if submits, values["portraitStyle"] == nil { issues["portraitStyle"] = "required" }
    }
    guard issues.isEmpty else { return Press(body: nil, issues: issues) }
    body["values"] = values
    body["ownAnswers"] = own
    if submits, !secrets.isEmpty { body["secrets"] = secrets }
    return Press(body: body)
  }

  /// Only what the chosen portrait style asks for is sent.
  private func portraitActive(_ values: [String: Any]) -> [String: Any] {
    let style = values["portraitStyle"] as? String
    let keys = style == "photo" || style == "illustrated"
      ? ["portraitStyle", "gender", "hairColour", "skinColour", "details"]
      : style == "character" ? ["portraitStyle", "character"] : ["portraitStyle"]
    return values.filter { keys.contains($0.key) }
  }
}
