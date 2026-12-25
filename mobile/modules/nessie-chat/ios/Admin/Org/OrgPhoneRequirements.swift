import NessieUI
import SwiftUI

/// What the provider asks about the business. Answers save by themselves; Next has them checked.
struct OrgPhoneRequirements: View {
  @ObservedObject var draft: OrgPhoneDraft
  let application: ChatValue
  let business: ChatValue
  var back: (() -> Void)?
  let saved: () -> Void
  @State private var editing: String?
  @State private var noting = false
  /// What the official business register says about the number typed.
  @State private var match: ChatValue?
  @State private var checking = false
  /// The registration whose legal name is already in the form, given by the person or by the register.
  @State private var applied: String?
  @State private var opened = false

  private var desk: OrgPhoneDesk { draft.desk }

  var body: some View {
    let shown = questions
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      if let error = draft.error { OrgNote(error, tone: .danger) }
      ForEach(general(shown), id: \.self) { OrgNote($0["message"].text, tone: .danger) }
      ForEach(shown, id: \.self) { question($0) }
      OrgPhoneDraftStatus(draft: draft)
      OrgButton(
        title: back == nil ? adminText("sms.continue") : adminText("sms.next"), primary: true, loading: draft.saving,
        run: save)
      if let back { OrgButton(title: adminText("sms.back"), disabled: draft.saving, run: back) }
    }
    .task { await open(shown) }
    .task(id: registration) { await lookUp() }
    .nessieSheet(
      shown.first { $0["key"].text == editing }.map(OrgPhoneForm.document) ?? "", isPresented: .orgPresent($editing),
      size: .large
    ) {
      if let requirement = shown.first(where: { $0["key"].text == editing }) {
        OrgPhoneDocument(
          draft: draft, application: application, business: business, requirement: requirement,
          suggestion: suggestion, registeredCountry: registeredCountry
        ) { editing = nil }
      }
    }
  }

  /// Findings about no question on screen.
  private func general(_ shown: [ChatValue]) -> [ChatValue] {
    let keys = Set(shown.map { $0["key"].text })
    return application["issues"].items.filter { !keys.contains($0["key"].text) }
  }

  private var questions: [ChatValue] {
    OrgPhoneForm.asked(application, draft.fields).filter {
      !$0["internal"].yes || $0["key"].text == OrgPhoneForm.authority
    }
  }

  private var registeredCountry: String { draft.edits.registeredCountry ?? business["country"].text }

  private var registration: String {
    let key = questions.map { $0["key"].text }.first(where: OrgPhoneForm.registrations.contains) ?? ""
    return registeredCountry + " " + (draft.fields[key] ?? "").trimmingCharacters(in: .whitespaces)
  }

  /// The registered office, offered when an address has to be added.
  private var suggestion: [String: String]? {
    guard let match, case .object(let address) = match["address"] else { return nil }
    return address.mapValues(\.text).merging(["customerName": match["legalName"].text]) { $1 }
  }

  @ViewBuilder private func question(_ row: ChatValue) -> some View {
    let key = row["key"].text
    if key == OrgPhoneForm.authority {
      NessieSection {
        OrgPickRow(
          label: adminText("sms.registeredIn"), value: registeredCountry, empty: adminText("sms.selectCountry"),
          options: OrgPhones.countries()
        ) { draft.set(registeredCountry: $0) }
      }
      problem(key)
    } else if row["type"].text == "document" {
      evidence(row)
      problem(key)
    } else if row["type"].text == "select" {
      OrgSelect(
        label: OrgPhoneForm.label(row), value: draft.fields[key] ?? "", options: OrgPhoneForm.options(row),
        help: OrgPhoneForm.hint(row)
      ) { draft.set(key, $0) }
      problem(key)
    } else if key == OrgPhoneForm.note {
      note(key)
    } else {
      OrgField(
        label: OrgPhoneForm.label(row), text: draft.answer(key), required: row["required"].yes, help: help(row),
        error: issue(key), limit: 2000
      )
      .keyboardType(row["type"].text == "email" ? .emailAddress : .default)
    }
  }

  private func issue(_ key: String) -> String? {
    application["issues"].items.first { $0["key"].text == key }?["message"].text
  }

  @ViewBuilder private func problem(_ key: String) -> some View {
    if let issue = issue(key) { OrgNote(issue, tone: .danger) }
  }

  private func help(_ row: ChatValue) -> String? {
    var lines = [OrgPhoneForm.hint(row)].compactMap { $0 }
    if OrgPhoneForm.registrations.contains(row["key"].text) {
      if checking {
        lines.append(adminText("sms.registerChecking"))
      } else if match != nil {
        lines.append(adminText("sms.registerFound"))
      }
    }
    return lines.isEmpty ? nil : lines.joined(separator: "\n")
  }

  @ViewBuilder private func note(_ key: String) -> some View {
    if noting || !(draft.fields[key] ?? "").isEmpty {
      NessieFormField(adminText("sms.noteForReview"), help: adminText("sms.noteForReviewHelp"), error: issue(key)) {
        NessieTextArea(adminText("sms.noteForReview"), text: draft.answer(key))
      }
      .nessiePageMargin()
    } else {
      OrgButton(title: adminText("sms.addNote")) { noting = true }
    }
  }

  private func evidence(_ row: ChatValue) -> some View {
    let chosen = Self.chosen(row, business, draft.documentIDs)
    let hint = row["hint"].text
    return NessieSection(footer: hint.isEmpty ? nil : hint) {
      NessieListRow(
        OrgPhoneForm.document(row), subtitle: chosen?["name"].text,
        meta: chosen.map { OrgPhones.status($0["status"].text) }, leading: .icon(.file), accessory: .chevron
      ) { editing = row["key"].text }
    }
  }

  /// The document of the business that answers a requirement in this application.
  static func chosen(_ requirement: ChatValue, _ business: ChatValue, _ sent: [String]) -> ChatValue? {
    let accepted = business["documents"].items.filter { OrgPhoneForm.accepts(requirement, $0) }
    return sent.lazy.compactMap { id in accepted.first { $0.id == id } }.first
  }

  /// Puts one document in the place of whatever answered the requirement before.
  static func choose(_ id: String, for requirement: ChatValue, _ business: ChatValue, _ draft: OrgPhoneDraft) {
    let accepted = Set(business["documents"].items.filter { OrgPhoneForm.accepts(requirement, $0) }.map(\.id))
    draft.set(documentIDs: draft.documentIDs.filter { $0 != id && !accepted.contains($0) } + [id])
  }

  private func save() {
    let country = registeredCountry
    draft.run { row in
      var fields: [String: String] = [:]
      if case .object(let held) = row["fields"] { fields = held.mapValues(\.text) }
      var body: [String: Any] = [
        "fields": fields, "documentIds": row["documentIds"].items.map(\.text), "revision": row["revision"].count,
      ]
      if !country.isEmpty { body["registeredCountry"] = country }
      try await desk.act("applications/" + adminSegment(row.id) + "/save", body)
      saved()
    }
  }

  /// Once per opened form: offers what this business already said, and reads the provider's own findings.
  @MainActor private func open(_ shown: [ChatValue]) async {
    guard !opened else { return }
    opened = true
    if !(draft.fields["business_name"] ?? "").trimmingCharacters(in: .whitespaces).isEmpty { applied = registration }
    for row in shown {
      let key = row["key"].text
      if row["type"].text == "document" {
        let ready = business["documents"].items.first {
          $0["status"].text == "ready" && OrgPhoneForm.accepts(row, $0)
        }
        if let ready, Self.chosen(row, business, draft.documentIDs) == nil {
          Self.choose(ready.id, for: row, business, draft)
        }
      } else if !row["internal"].yes, (draft.fields[key] ?? "").trimmingCharacters(in: .whitespaces).isEmpty,
        let known = OrgPhoneForm.known(key, business, desk, except: application.id) {
        draft.set(key, known)
      }
    }
    if application["status"].text == "draft", !application["issues"].items.isEmpty {
      draft.run { row in _ = try? await desk.act("applications/" + adminSegment(row.id) + "/refresh") }
    }
    draft.schedule()
  }

  /// Checks the registration number quietly. A match fills the legal name and form, which stay editable.
  @MainActor private func lookUp() async {
    let asked = registration
    let number = String(asked.drop { $0 != " " }.dropFirst())
    match = nil
    checking = false
    guard registeredCountry.count == 2, (2...32).contains(number.count) else { return }
    try? await Task.sleep(for: .milliseconds(600))
    guard !Task.isCancelled else { return }
    checking = true
    let path = OrgPhones.base + "registers/" + adminSegment(registeredCountry) + "/" + orgQuery(number)
    let answer = try? await desk.session.get(path)
    guard !Task.isCancelled else { return }
    checking = false
    guard let found = answer?["match"], found != .null else { return }
    match = found
    guard applied != asked else { return }
    applied = asked
    for row in questions {
      if row["key"].text == "business_name" {
        draft.set("business_name", found["legalName"].text)
      } else if let form = OrgPhoneForm.legalForm(row, found["legalForm"].text) {
        draft.set(row["key"].text, form)
      }
    }
  }
}
