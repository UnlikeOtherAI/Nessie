import NessieUI
import SwiftUI

/// Answers typed into an application and not yet taken by the server.
struct OrgPhoneEdits: ResearchDraftContent, Equatable {
  var fields: [String: String] = [:]
  var documentIDs: [String]?
  var contactEmail: String?
  var registeredCountry: String?

  var words: [String] { Array(fields.values) }
  var isEmpty: Bool { self == OrgPhoneEdits() }
}

/// One application's answers: kept on the phone as they are typed, saved shortly after, and written one
/// request at a time so that each carries the revision the one before it made.
@MainActor final class OrgPhoneDraft: ObservableObject {
  @Published private(set) var edits: OrgPhoneEdits
  @Published private(set) var error: String?
  @Published private var running = 0
  let desk: OrgPhoneDesk
  private let opened: ChatValue
  private let store: ResearchDraftStore<OrgPhoneEdits>
  private var lane: Task<Void, Never>?
  private var timer: Task<Void, Never>?
  /// Edits the server refused. They are sent again only once they change, or when asked to.
  private var rejected: OrgPhoneEdits?

  init(desk: OrgPhoneDesk, application: ChatValue) {
    self.desk = desk
    opened = application
    store = ResearchDraftStore(api: desk.session.api, name: "sms-application/" + application.id)
    edits = store.read() ?? OrgPhoneEdits()
  }

  /// The application as the server last answered it.
  var application: ChatValue { desk.application(opened.id) ?? opened }
  var saving: Bool { running > 0 }

  var fields: [String: String] {
    var answers: [String: String] = [:]
    if case .object(let held) = application["fields"] { answers = held.mapValues(\.text) }
    return answers.merging(edits.fields) { _, typed in typed }
  }

  var documentIDs: [String] { edits.documentIDs ?? application["documentIds"].items.map(\.text) }
  /// The address typed or saved; nil when nobody gave one yet.
  var contactEmail: String? {
    let held = application["contactEmail"].text
    return edits.contactEmail ?? (held.isEmpty ? nil : held)
  }

  var status: String {
    if saving { return adminText("sms.saving") }
    return edits.isEmpty && error == nil ? adminText("sms.draftSaved") : adminText("sms.draftOnDevice")
  }

  func answer(_ key: String) -> Binding<String> {
    Binding(get: { self.fields[key] ?? "" }, set: { self.set(key, $0) })
  }

  func set(_ key: String, _ value: String) {
    if fields[key] != value { update { $0.fields[key] = String(value.prefix(2000)) } }
  }

  func set(documentIDs: [String]) { update { $0.documentIDs = documentIDs } }
  func set(contactEmail: String) { update { $0.contactEmail = String(contactEmail.prefix(320)) } }
  func set(registeredCountry: String) { update { $0.registeredCountry = registeredCountry } }

  private func update(_ change: (inout OrgPhoneEdits) -> Void) {
    change(&edits)
    store.save(edits)
    schedule()
  }

  /// Saves once typing rests.
  func schedule() {
    timer?.cancel()
    guard OrgPhones.isEditable(application), !edits.isEmpty, edits != rejected else { return }
    timer = Task {
      try? await Task.sleep(for: .milliseconds(800))
      if !Task.isCancelled, !saving { run() }
    }
  }

  /// Saves what is typed, then runs `operation` with the application that save made.
  func run(_ operation: @escaping @MainActor (ChatValue) async throws -> Void = { _ in }) {
    let before = lane
    running += 1
    lane = Task {
      await before?.value
      do {
        try await save()
        try await operation(application)
        error = nil
      } catch {
        rejected = edits
        self.error = OrgPhones.message(desk.session, error)
      }
      running -= 1
      if running == 0 { schedule() }
    }
  }

  static func isEmail(_ text: String) -> Bool {
    text.range(of: "^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$", options: .regularExpression) != nil
  }

  private func save() async throws {
    let sent = edits
    let row = application
    guard OrgPhones.isEditable(row), !OrgPhones.moving.contains(row["operation"]["state"].text), !sent.isEmpty
    else { return }
    let typed = sent.contactEmail?.trimmingCharacters(in: .whitespaces)
    let email = typed.flatMap { Self.isEmail($0) ? $0 : nil }
    if sent.fields.isEmpty, sent.documentIDs == nil, email == nil, sent.registeredCountry == nil {
      // Half an address: nothing here can be saved yet.
      rejected = sent
      return
    }
    var body: [String: Any] = [
      "fields": fields, "documentIds": documentIDs, "revision": row["revision"].count,
    ]
    if let email { body["contactEmail"] = email }
    if let country = sent.registeredCountry, !country.isEmpty { body["registeredCountry"] = country }
    try await desk.act("applications/" + adminSegment(row.id) + "/draft", body)
    // What was typed meanwhile stays; only what the server took is settled.
    edits.fields = edits.fields.filter { sent.fields[$0.key] != $0.value }
    if edits.documentIDs == sent.documentIDs { edits.documentIDs = nil }
    if email != nil, edits.contactEmail == sent.contactEmail { edits.contactEmail = nil }
    if edits.registeredCountry == sent.registeredCountry { edits.registeredCountry = nil }
    store.save(edits)
    rejected = nil
  }
}

/// What a provider asks for, in Nessie's words where it has them.
enum OrgPhoneForm {
  private static let noHint: Set<String> = [
    "business_name", "business_id", "business_registration_number", "business_website", "first_name", "last_name",
    "email", "address_sids", "business_registration_identifier", "comments",
  ]
  private static let documents: Set<String> = [
    "address", "business_address", "government_issued_document", "passport", "utility_bill", "power_of_attorney",
    "business_registration",
  ]
  private static let legalForms: [String: [String]] = [
    "company": ["COMPANY", "LIMITED_COMPANY", "PRIVATE_COMPANY", "CORPORATION", "LIMITED_LIABILITY_CORPORATION"],
    "partnership": ["PARTNERSHIP", "LIMITED_PARTNERSHIP"],
    "sole_trader": ["SOLE_TRADER", "SOLE_PROPRIETOR", "SOLE_PROPRIETORSHIP"],
  ]
  /// Answered through the country the business is registered in.
  static let authority = "business_registration_identifier"
  static let note = "comments"
  static let registrations = ["business_registration_number", "business_id"]

  /// `business_registration_number` as "Business registration number".
  private static func machine(_ key: String) -> String {
    let words = key.replacingOccurrences(of: "_", with: " ").replacingOccurrences(of: "-", with: " ").lowercased()
    return words.prefix(1).uppercased() + words.dropFirst()
  }

  static func label(_ field: ChatValue) -> String {
    let key = field["key"].text
    return OrgWords.optional("sms.requirementLabels.\(key)", adminText("sms.requirementLabels.\(key)")) ?? machine(key)
  }

  static func hint(_ field: ChatValue) -> String? {
    let key = field["key"].text
    if key == "phone_number" { return adminText("sms.representativePhoneHelp") }
    let hint = field["hint"].text
    return hint.isEmpty || noHint.contains(key) ? nil : hint
  }

  static func options(_ field: ChatValue) -> [NessieOption<String>] {
    field["options"].items.map { option in
      let value = option["value"].text
      let named = OrgWords.optional("sms.requirementOptions.\(value)", adminText("sms.requirementOptions.\(value)"))
      return NessieOption(value, named ?? machine(value))
    }
  }

  static func documentType(_ type: ChatValue) -> String {
    let value = type["value"].text
    return documents.contains(value) ? adminText("sms.documentTypes.\(value)") : type["label"].text
  }

  /// A document is named for what proves it: "Government-issued ID or Passport".
  static func document(_ requirement: ChatValue) -> String {
    let names = requirement["documentTypes"].items.map(documentType)
    return names.isEmpty ? requirement["label"].text : names.formatted(.list(type: .or).locale(chatLocale()))
  }

  static func accepts(_ requirement: ChatValue, _ document: ChatValue) -> Bool {
    requirement["documentTypes"].items.contains { $0["value"] == document["kind"] }
  }

  /// The questions that apply to the answers so far.
  static func asked(_ application: ChatValue, _ fields: [String: String]) -> [ChatValue] {
    application["requirements"].items.filter { row in
      let when = row["when"]
      return when == .null || fields[when["key"].text] == when["equals"].text
    }
  }

  /// What this business already said for a question: its latest answer elsewhere, else its saved details.
  @MainActor static func known(
    _ key: String, _ business: ChatValue, _ desk: OrgPhoneDesk, except id: String
  ) -> String? {
    let earlier = desk.applications.filter { $0["businessId"].text == business.id && $0.id != id }
      .sorted { $0["updatedAt"].text > $1["updatedAt"].text }.map { $0["fields"][key].text }
    let facts = [
      "business_name": "name", "business_registration_number": "registration", "business_id": "registration",
      "business_website": "website", "email": "email",
    ]
    let own = facts[key].map { business[$0].text } ?? ""
    return (earlier + [own]).map { $0.trimmingCharacters(in: .whitespaces) }.first { !$0.isEmpty }
  }

  /// The answer to a legal-form question that the register's own legal form decides.
  static func legalForm(_ requirement: ChatValue, _ form: String) -> String? {
    guard requirement["type"].text == "select",
      ["business_type", "business_entity_type"].contains(requirement["key"].text)
    else { return nil }
    let offered = requirement["options"].items.map { $0["value"].text }
    return legalForms[form]?.first { offered.contains($0) }
  }
}
