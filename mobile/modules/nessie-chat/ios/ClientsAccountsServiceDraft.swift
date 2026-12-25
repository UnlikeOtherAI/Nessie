import Foundation

/// The service form's working copy and the one way it becomes the writer's input, as the web's service-draft.ts.
struct AccountsServiceIssue: Equatable {
  let at: String
  let code: String
  var field: UUID?
  var value = ""

  var message: String { accountsText("services.issues." + at + "." + code, ["value": value]) }
}

struct AccountsServiceDraft {
  var name = ""
  var procedure = ""
  var fields = [AccountsServiceField()]
  var kind = "team_browser"
  var origins = ""
  var instance = ""
  var app = ""
  var connection = ChatValue.null
  var tools: [String] = []
  var account = ""
  var calendar = "primary"
  var operations = ["freebusy"]
  var effect = "read"
  var identity = "sender"
  var approval = "ask"
  /// Until a person chooses, the approval follows what the service does.
  var approvalChosen = false
  var daily = "5"
  var hourly = "20"

  /// The approval a new service starts with: only the channel's manager may let it run without asking.
  static func startingApproval(_ effect: String, canAuto: Bool) -> String {
    canAuto && effect != "act" ? "automatic" : "ask"
  }

  init(provider: String, canAuto: Bool) {
    // A website visitor is anonymous, so a website chat only ever offers services for anyone.
    identity = provider == "web" ? "none" : "sender"
    approval = Self.startingApproval("read", canAuto: canAuto)
  }

  init(record: ChatValue) {
    let capability = record["capability"]
    name = record["name"].text
    procedure = record["procedure"].text
    fields = record["fields"].items.map(AccountsServiceField.init)
    kind = capability["kind"].text
    origins = capability["origins"].items.map(\.text).joined(separator: "\n")
    instance = capability["instanceId"].text
    connection = record["connectorContext"]
    app = connection["instanceId"].text == instance ? connection["appKey"].text : ""
    tools = capability["toolNames"].items.map(\.text)
    account = capability["accountId"].text
    calendar = capability["calendarId"].text.isEmpty ? "primary" : capability["calendarId"].text
    if capability["operations"] != .null { operations = capability["operations"].items.map(\.text) }
    effect = record["effect"].text
    identity = record["identity"].text
    approval = record["approval"].text
    approvalChosen = true
    daily = String(record["limits"]["perCustomerPerDay"].count)
    hourly = String(record["limits"]["perEndpointPerHour"].count)
  }

  mutating func choose(effect next: String, canAuto: Bool) {
    effect = next
    if !approvalChosen { approval = Self.startingApproval(next, canAuto: canAuto) }
  }

  /// The writer's input, or every rule the draft breaks.
  func check(provider: String) -> (payload: [String: Any]?, issues: [AccountsServiceIssue]) {
    var issues: [AccountsServiceIssue] = []
    let name = trimmed(name), procedure = trimmed(procedure)
    if name.isEmpty { issues.append(.init(at: "name", code: "missing")) }
    else if name.unicodeScalars.count > 80 { issues.append(.init(at: "name", code: "tooLong")) }
    if procedure.isEmpty { issues.append(.init(at: "procedure", code: "missing")) }
    else if procedure.utf16.count > 4000 { issues.append(.init(at: "procedure", code: "tooLong")) }
    var formRefused = fields.count > 20
    let inputs = checkFields(&issues, formRefused: &formRefused)
    let capability = checkCapability(&issues)
    if provider == "web" && identity == "sender" { issues.append(.init(at: "identity", code: "webSender")) }
    let perDay = whole(daily, 1, 20), perHour = whole(hourly, 1, 100)
    if perDay == nil || perHour == nil { issues.append(.init(at: "limits", code: "range")) }
    // Limits the shared contract holds which the form draws no line for.
    if issues.isEmpty && formRefused { issues.append(.init(at: "form", code: "invalid")) }
    guard issues.isEmpty, let perDay, let perHour else { return (nil, issues) }
    return ([
      "name": name, "procedure": procedure, "fields": inputs, "capability": capability, "effect": effect,
      "identity": identity, "approval": approval,
      "limits": ["perCustomerPerDay": perDay, "perEndpointPerHour": perHour]], [])
  }

  private func checkFields(_ issues: inout [AccountsServiceIssue], formRefused: inout Bool) -> [[String: Any]] {
    var seen: Set<String> = []
    return fields.map { field in
      let name = trimmed(field.name)
      let folded = name.precomposedStringWithCanonicalMapping.lowercased()
      if name.isEmpty { issues.append(.init(at: "fields", code: "nameMissing", field: field.id)) }
      else if seen.contains(folded) { issues.append(.init(at: "fields", code: "nameTwice", field: field.id)) }
      seen.insert(folded)
      if name.unicodeScalars.count > 60 { formRefused = true }
      var payload: [String: Any] = ["name": name, "type": field.type, "required": field.required]
      if field.type == "enum" {
        let options = lines(field.options)
        if options.isEmpty { issues.append(.init(at: "fields", code: "optionsMissing", field: field.id)) }
        let unique = Set(options.map { $0.precomposedStringWithCanonicalMapping.lowercased() })
        let long = options.contains { $0.unicodeScalars.count > 100 }
        if options.count > 20 || unique.count != options.count || long { formRefused = true }
        payload["options"] = options
      } else if field.type == "text" {
        let length = whole(field.length, 1, 200)
        if length == nil { issues.append(.init(at: "fields", code: "maxLength", field: field.id)) }
        payload["maxLength"] = length ?? 1
      }
      return payload
    }
  }

  private func checkCapability(_ issues: inout [AccountsServiceIssue]) -> [String: Any] {
    func refuse(_ code: String, _ value: String = "") {
      issues.append(.init(at: "capability", code: code, value: value))
    }
    switch kind {
    case "connector":
      if instance.isEmpty { refuse("connectorMissing") } else if tools.isEmpty { refuse("toolsMissing") }
      return ["kind": kind, "instanceId": instance, "toolNames": tools]
    case "calendar":
      if account.isEmpty { refuse("calendarMissing") } else if operations.isEmpty { refuse("operationsMissing") }
      let calendar = trimmed(calendar)
      return ["kind": kind, "accountId": account, "calendarId": calendar.isEmpty ? "primary" : calendar,
        "operations": operations]
    default:
      let typed = lines(origins)
      let exact = typed.map(Self.exactOrigin)
      let found = exact.compactMap { $0 }
      if typed.isEmpty { refuse("originsMissing") }
      else if let bad = zip(typed, exact).first(where: { $0.1 == nil }) { refuse("originInvalid", bad.0) }
      else if Set(found).count != found.count { refuse("originTwice") }
      else if found.count > 10 { refuse("originsTooMany") }
      return ["kind": "team_browser", "origins": found]
    }
  }

  /// The origin a line names when it is exactly an `https://` origin, in its canonical form.
  static func exactOrigin(_ value: String) -> String? {
    let text = value.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !text.contains("?"), !text.contains("#"), let url = URLComponents(string: text),
      url.scheme?.lowercased() == "https", url.user == nil, url.password == nil,
      url.path.isEmpty || url.path == "/", let host = url.host?.lowercased(), !host.isEmpty, !host.contains("*")
    else { return nil }
    let port = url.port.flatMap { $0 == 443 ? nil : ":" + String($0) } ?? ""
    return "https://" + host + port
  }

  private func trimmed(_ value: String) -> String { value.trimmingCharacters(in: .whitespacesAndNewlines) }
  private func lines(_ value: String) -> [String] {
    value.components(separatedBy: "\n").map(trimmed).filter { !$0.isEmpty }
  }
  private func whole(_ value: String, _ low: Int, _ high: Int) -> Int? {
    Int(trimmed(value)).flatMap { (low...high).contains($0) ? $0 : nil }
  }
}

/// The writer's refusals a person can act on, in words; anything else is the generic line.
let accountsServiceRefusals = [
  "NAME_TAKEN": "services.refusals.nameTaken", "OPEN_REQUESTS": "services.refusals.openRequests",
  "AUTOMATIC_NEEDS_MANAGER": "services.refusals.notManager", "NO_TEAM_BROWSER": "services.refusals.noBrowser",
  "CAPABILITY_UNAVAILABLE": "services.refusals.capabilityUnavailable",
  "SENDER_ON_WEBSITE": "services.refusals.senderOnWebsite",
  "SERVICES_UNAVAILABLE": "services.refusals.unavailable", "SERVICE_LIMIT": "services.refusals.tooMany"]

func accountsServiceRefusal(_ error: Error) -> String {
  accountsRefusal(error, accountsServiceRefusals, fallback: "services.changeError")
}
