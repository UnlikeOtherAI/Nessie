import NessieUI
import SwiftUI
import UniformTypeIdentifiers

/// The document that answers one requirement: one the business already has, or a new one.
struct OrgPhoneDocument: View {
  @ObservedObject var draft: OrgPhoneDraft
  let application: ChatValue
  let business: ChatValue
  let requirement: ChatValue
  let suggestion: [String: String]?
  let registeredCountry: String
  let done: () -> Void
  @State private var adding = false
  @State private var kind: String
  @State private var typed: [String: String] = [:]
  @State private var file: (data: Data, name: String, mime: String)?
  @State private var refused = false
  @State private var sent = false

  init(
    draft: OrgPhoneDraft, application: ChatValue, business: ChatValue, requirement: ChatValue,
    suggestion: [String: String]?, registeredCountry: String, done: @escaping () -> Void
  ) {
    self.draft = draft
    self.application = application
    self.business = business
    self.requirement = requirement
    self.suggestion = suggestion
    self.registeredCountry = registeredCountry
    self.done = done
    _kind = State(initialValue: requirement["documentTypes"].items.first?["value"].text ?? "")
  }

  private var types: [ChatValue] { requirement["documentTypes"].items }
  private var type: ChatValue? { types.first { $0["value"].text == kind } }
  private var fields: [ChatValue] { type?["fields"].items ?? [] }

  var body: some View {
    let chosen = OrgPhoneRequirements.chosen(requirement, business, draft.documentIDs)
    if let chosen, !adding {
      let reason = chosen["reason"].text
      NessieSection {
        NessieListRow(
          chosen["name"].text, subtitle: reason.isEmpty ? nil : reason,
          meta: OrgPhones.status(chosen["status"].text), leading: .icon(.file), subtitleLines: 6)
      }
      OrgButton(title: adminText("sms.replaceDocument")) {
        adding = true
        sent = false
      }
      OrgButton(title: adminText("sms.done"), primary: true, run: done)
    } else {
      existing(chosen)
      form(chosen)
    }
  }

  @ViewBuilder private func existing(_ chosen: ChatValue?) -> some View {
    let ready = business["documents"].items.filter {
      $0["status"].text == "ready" && $0.id != chosen?.id && OrgPhoneForm.accepts(requirement, $0)
    }
    if !ready.isEmpty {
      NessieSection(adminText("sms.selectDocument")) {
        ForEach(ready, id: \.id) { document in
          NessieListRow(document["name"].text, leading: .icon(.file)) {
            OrgPhoneRequirements.choose(document.id, for: requirement, business, draft)
            done()
          }
        }
      }
    }
  }

  @ViewBuilder private func form(_ chosen: ChatValue?) -> some View {
    if types.count > 1 {
      OrgSelect(
        label: adminText("sms.documentType"), value: kind,
        options: types.map { NessieOption($0["value"].text, OrgPhoneForm.documentType($0)) }
      ) {
        kind = $0
        typed = [:]
      }
    }
    OrgNote(adminText("sms.documentFileUnknown"))
    if let file {
      NessieAttachmentPill(name: file.name, onRemove: { self.file = nil }).nessiePageMargin()
    }
    OrgFileButton(
      title: adminText("sms.uploadFor", ["document": OrgPhoneForm.document(requirement)]),
      types: [.pdf, .jpeg, .png], limit: 5_000_000, busy: draft.saving, refused: { refused = true },
      chosen: { data, name, mime in
        refused = false
        file = (data, name, mime)
      })
    if refused { OrgNote(adminText("sms.liveInvalidDocument"), tone: .danger) }
    ForEach(fields, id: \.self) { field($0) }
    if sent, let error = draft.error { OrgNote(error, tone: .danger) }
    OrgButton(
      title: file == nil ? adminText("sms.saveDocument") : adminText("sms.uploadDocument"), primary: true,
      loading: draft.saving, disabled: !complete, run: save)
    if chosen != nil { OrgButton(title: adminText("sms.cancel"), disabled: draft.saving) { adding = false } }
  }

  @ViewBuilder private func field(_ field: ChatValue) -> some View {
    let key = field["key"].text
    if field["type"].text == "address" {
      OrgPhoneAddress(
        desk: draft.desk, application: application, business: business, value: value(key),
        label: OrgPhoneForm.label(field), suggestion: suggestion, defaultCountry: registeredCountry
      ) { typed[key] = $0 }
    } else if !isAnswered(key) {
      OrgField(
        label: OrgPhoneForm.label(field), text: Binding(get: { value(key) }, set: { typed[key] = $0 }),
        required: field["required"].yes, help: OrgPhoneForm.hint(field))
    }
  }

  /// One answer, one input: what the application itself asks is not asked again here.
  private func isAnswered(_ key: String) -> Bool {
    application["requirements"].items.contains { $0["key"].text == key && $0["type"].text != "document" }
  }

  private func value(_ key: String) -> String {
    if isAnswered(key) { return draft.fields[key] ?? "" }
    return typed[key] ?? OrgPhoneForm.known(key, business, draft.desk, except: application.id) ?? ""
  }

  private var complete: Bool {
    type != nil
      && fields.allSatisfy {
        !$0["required"].yes || !value($0["key"].text).trimmingCharacters(in: .whitespaces).isEmpty
      }
  }

  private func save() {
    guard let type, complete else { return }
    var attributes: [String: Any] = [:]
    for field in fields {
      let answer = value(field["key"].text)
      if field["type"].text == "address" {
        attributes[field["key"].text] = [answer].filter { !$0.isEmpty }
      } else {
        attributes[field["key"].text] = answer
      }
    }
    var document: [String: Any] = [
      "name": file?.name ?? type["label"].text, "kind": kind, "attributes": attributes,
    ]
    if let file {
      document["contentType"] = file.mime
      document["contentBase64"] = file.data.base64EncodedString()
    }
    sent = true
    let written = document
    draft.run { row in
      let body = written.merging(["revision": row["revision"].count]) { $1 }
      let made = try await draft.desk.act("applications/" + adminSegment(row.id) + "/documents", body)
      guard !made.id.isEmpty else { return }
      let latest = draft.desk.business(business.id) ?? business
      OrgPhoneRequirements.choose(made.id, for: requirement, latest, draft)
      file = nil
      typed = [:]
      adding = false
      done()
    }
  }
}

/// A business address the provider accepts, chosen or added.
struct OrgPhoneAddress: View {
  private static let parts = ["customerName", "street", "city", "region", "postalCode"]
  private static let limits = ["customerName": 160, "street": 255, "city": 100, "region": 100, "postalCode": 32]

  let desk: OrgPhoneDesk
  let application: ChatValue
  let business: ChatValue
  let value: String
  /// `any`, or an address in (`local`) or outside (`foreign`) the number's country.
  var restriction = "any"
  var label: String?
  /// Takes the first fitting address without asking, rather than only a lone one.
  var takesFirst = false
  var suggestion: [String: String]?
  var defaultCountry = ""
  let choose: (String) -> Void
  @StateObject private var action = OrgAction()
  @State private var creating = false
  @State private var attempted = false
  @State private var typed: [String: String] = [:]
  @State private var key = UUID().uuidString.lowercased()
  /// The address sent under `key` while its outcome is not known. A retry repeats it.
  @State private var held: [String: String]?
  @State private var offered: [String: String]?

  static func line(_ row: ChatValue) -> String {
    [row["street"].text, row["city"].text, row["postalCode"].text, OrgPhones.country(row["country"].text)]
      .filter { !$0.isEmpty }.joined(separator: ", ")
  }

  private func fits(_ country: String) -> Bool {
    let own = application["country"].text
    return restriction == "local" ? country == own : restriction == "foreign" ? country != own : true
  }

  private var usable: [ChatValue] {
    business["addresses"].items.filter { $0["state"].text == "ready" && fits($0["country"].text) }
  }

  private var preferred: String? { usable.count == 1 || takesFirst ? usable.first?.id : nil }

  var body: some View {
    let moving = business["addresses"].items.filter {
      !$0["operationId"].text.isEmpty && ["dispatching", "uncertain"].contains($0["state"].text)
    }
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      NessieSection(footer: rule) {
        OrgPickRow(
          label: label ?? adminText("sms.numberAddress"), value: value, empty: adminText("sms.selectAddress"),
          options: usable.map { NessieOption($0.id, Self.line($0)) }, choose: choose)
      }
      if creating {
        form
      } else {
        OrgButton(title: adminText("sms.addBusinessAddress")) {
          attempted = false
          if typed.isEmpty { typed = start }
          creating = true
        }
      }
      OrgProblem(action: action)
      ForEach(moving, id: \.id) { row in
        OrgPhoneOperation(
          desk: desk, operation: .object(["id": row["operationId"], "state": row["state"], "kind": .string("address")]))
      }
    }
    .onAppear { offer() }
    .onChange(of: suggestion) { offer() }
    .onChange(of: preferred) { offer() }
  }

  private var rule: String {
    switch restriction {
    case "local": return adminText("sms.addressRequirement.local")
    case "foreign": return adminText("sms.addressRequirement.foreign")
    default: return adminText("sms.addressRequirement.any")
    }
  }

  /// A fitting address is used without asking. Otherwise the registered office, when known, starts a new one.
  private func offer() {
    guard value.isEmpty else { return }
    if let preferred { return choose(preferred) }
    guard let suggestion, offered != suggestion, held == nil, fits(suggestion["country"] ?? "") else { return }
    offered = suggestion
    typed = suggestion
    creating = true
  }

  private var start: [String: String] {
    let ready = business["addresses"].items.first { $0["state"].text == "ready" }?["country"].text ?? ""
    let countries = [fits(defaultCountry) ? defaultCountry : "", business["country"].text, ready]
    return [
      "customerName": business["name"].text, "street": business["address"].text, "city": business["city"].text,
      "region": "", "postalCode": business["postalCode"].text,
      "country": countries.first { !$0.isEmpty } ?? application["country"].text,
    ]
  }

  private func field(_ key: String) -> String {
    (typed[key] ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
  }

  @ViewBuilder private var form: some View {
    ForEach(Self.parts, id: \.self) { key in
      OrgField(
        label: adminText("sms.addressFields.\(key)"),
        text: Binding(get: { typed[key] ?? "" }, set: { typed[key] = $0 }), required: true,
        error: attempted && field(key).isEmpty ? adminText("common.required") : nil, limit: Self.limits[key])
    }
    NessieSection {
      OrgPickRow(
        label: adminText("sms.addressFields.country"), value: field("country"),
        empty: adminText("sms.selectCountry"), options: OrgPhones.countries()
      ) { typed["country"] = $0 }
    }
    if attempted, !fits(field("country")) { OrgNote(rule, tone: .danger) }
    OrgButton(title: adminText("sms.saveAddress"), loading: action.busy, run: save)
    OrgButton(title: adminText("sms.cancelAddress"), disabled: action.busy) {
      attempted = false
      creating = false
    }
  }

  private func save() {
    attempted = true
    let country = field("country")
    guard country.count == 2, fits(country), Self.parts.allSatisfy({ !field($0).isEmpty }) else { return }
    let address = held ?? typed
    held = address
    var body: [String: Any] = address
    body["idempotencyKey"] = key
    action.run(message: { failed($0) }) {
      let made = try await desk.act("applications/" + adminSegment(application.id) + "/addresses", body)
      let state = made["state"].text
      guard ["ready", "failed"].contains(state) else { return }
      settle()
      guard state == "ready", !made.id.isEmpty else {
        throw ChatFailure(message: adminText("sms.operationFailed"))
      }
      choose(made.id)
      if typed == address {
        typed = [:]
        creating = false
      }
    }
  }

  /// The next save is a new request rather than a repeat.
  private func settle() {
    held = nil
    key = UUID().uuidString.lowercased()
  }

  private func failed(_ error: Error) -> String {
    if ["ADDRESS_REFUSED", "VALIDATION_ERROR"].contains((error as? ChatFailure)?.code ?? "") { settle() }
    return OrgPhones.message(desk.session, error)
  }
}
