import NessieUI
import SwiftUI

/// One saved application for a number: its answers, its identity check and what the provider decided.
struct OrgPhoneApplication: View {
  let session: AdminSession
  let applicationID: String

  var body: some View {
    // Pulling down would put the form away; the directory is read again every ten seconds.
    OrgScreen(session: session, title: adminText("sms.application"), refreshes: false) {
      OrgPhoneAdmin(session: session) { desk in
        if let application = desk.application(applicationID),
          let business = desk.business(application["businessId"].text) {
          OrgSavedApplication(desk: desk, application: application, business: business)
        } else {
          NessieEmptyState(adminText("sms.notFound"), icon: .file)
        }
      }
    }
  }
}

private struct OrgSavedApplication: View {
  let desk: OrgPhoneDesk
  let application: ChatValue
  let business: ChatValue
  @StateObject private var action = OrgAction()
  @State private var step: String
  @State private var cancelling: ChatValue?

  init(desk: OrgPhoneDesk, application: ChatValue, business: ChatValue) {
    self.desk = desk
    self.application = application
    self.business = business
    let asked = desk.session.query["step"] ?? ""
    _step = State(initialValue: ["verification", "review"].contains(asked) ? asked : "requirements")
  }

  var body: some View {
    let cancelled = application["status"].text == "cancelled"
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      NessieSection(footer: cancelled ? nil : adminText("sms.help.wizard")) {
        NessieListRow(
          OrgPhones.country(application["country"].text) + " · " + OrgPhones.rental(application["numberType"].text),
          subtitle: business["name"].text.isEmpty ? adminText("sms.businessDetailsNeeded") : business["name"].text,
          meta: OrgPhones.status(application["status"].text), isEmphasized: true)
      }
      if cancelled {
        ended
      } else {
        NessieTabStrip(selection: Binding(get: { shown }, set: move), tabs: tabs)
        OrgPhoneSteps(desk: desk, application: application, business: business, step: shown, move: move)
          .id(application.id)
        if OrgPhones.isCancellable(application) {
          OrgProblem(action: action)
          OrgButton(title: adminText("sms.cancelApplication"), destructive: true, loading: action.busy) {
            cancelling = application
          }
        }
      }
    }
    .orgCancelApplication($cancelling, desk: desk, action: action)
  }

  private var steps: [String] {
    let checks = application["verification"]["state"].text != "not-required"
    return ["requirements"] + (checks ? ["verification"] : []) + ["review"]
      + (application["status"].text == "approved" ? ["chooseNumber"] : [])
  }

  private var shown: String { steps.contains(step) ? step : "requirements" }

  private var tabs: [NessieTab<String>] {
    steps.enumerated().map { index, step in NessieTab(step, "\(index + 1). " + OrgPhoneSteps.title(step)) }
  }

  private func move(_ next: String) {
    if next == "chooseNumber" {
      desk.session.open(OrgPhones.wizard(application, step: next))
    } else {
      step = next
    }
  }

  @ViewBuilder private var ended: some View {
    NessieSection {
      NessieListRow(
        adminText("sms.applicationCancelled"), subtitle: adminText("sms.cancelledExplanation"), subtitleLines: 4)
    }
    OrgPhoneSummary(application: application, business: business)
    OrgProblem(action: action)
    OrgButton(title: adminText("sms.startNewApplication"), primary: true, loading: action.busy) {
      var body: [String: Any] = ["country": application["country"].text]
      if business["name"].text.isEmpty { body["newBusiness"] = true } else { body["businessId"] = business.id }
      action.run(message: { OrgPhones.message(desk.session, $0) }) {
        let made = try await desk.act("applications", body)
        guard !made.id.isEmpty else { return }
        desk.session.open(
          OrgPhones.wizard(.object(["id": made["id"], "country": application["country"]]), step: "requirements"))
      }
    }
  }
}

/// The answers an application was sent with.
struct OrgPhoneSummary: View {
  let application: ChatValue
  let business: ChatValue

  var body: some View {
    let asked = OrgPhoneForm.asked(application, answers).filter { !$0["internal"].yes }
    let country = business["country"].text
    let registered = application["requirements"].items.contains { $0["key"].text == OrgPhoneForm.authority }
    let email = application["contactEmail"].text
    NessieSection(adminText("sms.submittedDetails")) {
      if registered, !country.isEmpty {
        NessieListRow(adminText("sms.registeredIn"), subtitle: OrgPhones.country(country))
      }
      ForEach(asked, id: \.self) { row($0) }
      if !email.isEmpty { NessieListRow(adminText("sms.applicationContactEmail"), subtitle: email) }
    }
  }

  private var answers: [String: String] {
    if case .object(let held) = application["fields"] { return held.mapValues(\.text) }
    return [:]
  }

  @ViewBuilder private func row(_ requirement: ChatValue) -> some View {
    if requirement["type"].text == "document" {
      document(requirement)
    } else if let answer = answers[requirement["key"].text], !answer.isEmpty {
      NessieListRow(
        OrgPhoneForm.label(requirement),
        subtitle: OrgPhoneForm.options(requirement).first { $0.value == answer }?.title ?? answer, subtitleLines: 8)
    }
  }

  private func document(_ requirement: ChatValue) -> some View {
    let sent = Set(application["documentIds"].items.map(\.text))
    let held = business["documents"].items.first { sent.contains($0.id) && OrgPhoneForm.accepts(requirement, $0) }
    let type = requirement["documentTypes"].items.first { $0["value"] == held?["kind"] }
    let places = (type?["fields"].items ?? []).filter { $0["type"].text == "address" }.flatMap { field in
      held?["attributes"][field["key"].text].items.map(\.text) ?? []
    }
    let addresses = business["addresses"].items.filter { places.contains($0.id) }.map(OrgPhoneAddress.line)
    let label = OrgPhoneForm.document(requirement)
    let name = held?["name"].text ?? ""
    let detail = ((name == label || name.isEmpty ? [] : [name]) + addresses).joined(separator: "\n")
    return NessieListRow(label, subtitle: detail.isEmpty ? nil : detail, leading: .icon(.file), subtitleLines: 6)
  }
}

/// The steps of an application, in the wizard and on its own page.
struct OrgPhoneSteps: View {
  let desk: OrgPhoneDesk
  let application: ChatValue
  let business: ChatValue
  let step: String
  let move: (String) -> Void
  /// Only the wizard goes back a step and closes when it is done.
  var back: (() -> Void)?
  var done: (() -> Void)?
  @StateObject private var draft: OrgPhoneDraft
  @StateObject private var action = OrgAction()
  @State private var emailProblem: String?
  /// Kept while the same application is sent, so a second press repeats the request instead of making another.
  @State private var submission: (signature: String, key: String)?

  init(
    desk: OrgPhoneDesk, application: ChatValue, business: ChatValue, step: String, move: @escaping (String) -> Void,
    back: (() -> Void)? = nil, done: (() -> Void)? = nil
  ) {
    self.desk = desk
    self.application = application
    self.business = business
    self.step = step
    self.move = move
    self.back = back
    self.done = done
    _draft = StateObject(wrappedValue: OrgPhoneDraft(desk: desk, application: application))
  }

  static func title(_ step: String) -> String {
    switch step {
    case "requirements": return adminText("sms.requirements")
    case "verification": return adminText("sms.verificationTitle")
    case "review": return adminText("sms.review")
    default: return adminText("sms.chooseNumber")
    }
  }

  private var status: String { application["status"].text }
  private var editable: Bool { OrgPhones.isEditable(application) }
  private var approved: Bool { status == "approved" }
  private var checks: Bool { application["verification"]["state"].text != "not-required" }
  private var verified: Bool { !checks || application["verification"]["state"].text == "verified" }
  private var busy: Bool { action.busy || draft.saving }

  var body: some View {
    let operation = application["operation"]
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      if OrgPhones.moving.contains(operation["state"].text) {
        OrgNote(interrupted(operation["state"].text), tone: .warning)
        OrgPhoneOperation(desk: desk, operation: operation)
        closing
      } else if step == "requirements", editable {
        OrgPhoneRequirements(draft: draft, application: application, business: business, back: back) {
          move(checks ? "verification" : "review")
        }
      } else if step == "requirements" {
        NessieSection { NessieListRow(explanation, titleLines: 5) }
        OrgPhoneSummary(application: application, business: business)
        OrgButton(title: nextTitle, primary: true) { move(approved ? "chooseNumber" : "review") }
        backButton
      } else if step == "verification" {
        OrgPhoneVerification(desk: desk, application: application)
        OrgButton(
          title: back == nil ? adminText("sms.continue") : adminText("sms.next"), primary: true, disabled: !verified
        ) { move("review") }
        backButton
      } else {
        review
        if !operation.id.isEmpty { OrgPhoneOperation(desk: desk, operation: operation) }
      }
    }
    .task(id: step + status) { await follow() }
  }

  private var nextTitle: String {
    if back != nil { return adminText("sms.next") }
    return approved ? adminText("sms.chooseNumber") : adminText("sms.checkStatus")
  }

  private func interrupted(_ state: String) -> String {
    switch state {
    case "uncertain": return adminText("sms.applicationSubmissionUnconfirmed")
    case "pending": return adminText("sms.applicationSubmissionInterrupted")
    default: return adminText("sms.applicationSubmissionInProgress")
    }
  }

  private var explanation: String {
    if approved { return adminText("sms.approvalReady") }
    guard status == "expired" else { return adminText("sms.pendingExplanation") }
    return desk.session.viewer.superAdmin
      ? adminText("sms.approvalExpired") : adminText("sms.approvalExpiredClient")
  }

  @ViewBuilder private var backButton: some View {
    if let back { OrgButton(title: adminText("sms.back"), disabled: busy, run: back) }
  }

  @ViewBuilder private var closing: some View {
    backButton
    if let done { OrgButton(title: adminText("sms.done"), run: done) }
  }

  @ViewBuilder private var review: some View {
    let heading: String = {
      if status == "expired" { return OrgPhones.status(status) }
      if editable { return adminText("sms.reviewApplication") }
      return approved ? adminText("sms.status.approved") : adminText("sms.applicationSubmitted")
    }()
    let outcome = editable
      ? adminText("sms.reviewOutcome", ["country": OrgPhones.country(application["country"].text)]) : explanation
    NessieSection {
      NessieListRow(heading, subtitle: outcome, isEmphasized: true, subtitleLines: 6)
      if checks, status != "expired" {
        NessieListRow(
          adminText("sms.verificationTitle"), meta: OrgPhones.status(application["verification"]["state"].text))
      }
    }
    if editable {
      OrgPhoneSummary(application: application, business: business)
      OrgField(
        label: adminText("sms.applicationContactEmail"), text: contact, required: true,
        help: adminText("sms.applicationContactEmailHelp"), error: emailProblem, limit: 320
      )
      .keyboardType(.emailAddress)
    }
    timeline
    if let error = draft.error { OrgNote(error, tone: .danger) }
    OrgProblem(action: action)
    if editable {
      OrgPhoneDraftStatus(draft: draft)
      OrgButton(
        title: adminText("sms.liveSubmitApplication"), primary: true, loading: busy, disabled: !verified, run: submit)
      backButton
    } else {
      if approved {
        OrgButton(title: adminText("sms.chooseNumber"), primary: true) { move("chooseNumber") }
      } else {
        OrgButton(title: adminText("sms.checkStatus"), loading: action.busy) { refresh() }
      }
      closing
    }
  }

  @ViewBuilder private var timeline: some View {
    let events = application["history"].items
    if !events.isEmpty {
      NessieSection {
        ForEach(events, id: \.self) { event in
          NessieListRow(
            OrgPhones.status(event["status"].text),
            subtitle: [event["detail"].text, OrgFormat.moment(event["at"].text)].filter { !$0.isEmpty }
              .joined(separator: "\n"),
            subtitleLines: 8)
        }
      }
    }
  }

  private var contactEmail: String {
    draft.contactEmail ?? draft.fields["email"] ?? business["email"].text
  }

  private var contact: Binding<String> {
    Binding(
      get: { contactEmail },
      set: {
        guard $0 != contactEmail else { return }
        draft.set(contactEmail: $0)
        emailProblem = nil
      })
  }

  private func refresh() {
    action.run(message: { OrgPhones.message(desk.session, $0) }) {
      try await desk.act("applications/" + adminSegment(application.id) + "/refresh")
    }
  }

  /// While a submitted application is on screen, the provider is asked for its decision once a minute.
  @MainActor private func follow() async {
    guard step == "review" else { return }
    if approved, back != nil { return move("chooseNumber") }
    while ["pending", "reviewing", "provisional"].contains(status), !Task.isCancelled {
      try? await Task.sleep(for: .seconds(60))
      if Task.isCancelled { return }
      _ = try? await desk.act("applications/" + adminSegment(application.id) + "/refresh")
    }
  }

  private func submit() {
    let email = contactEmail.trimmingCharacters(in: .whitespaces)
    guard editable, verified, !busy else { return }
    if email.isEmpty {
      emailProblem = adminText("common.required")
      return
    }
    guard OrgPhoneDraft.isEmail(email) else {
      emailProblem = adminText("sms.contactEmailInvalid")
      return
    }
    draft.run { row in
      let revision = row["revision"].count
      let signature = "\(revision)|\(email)"
      let key = submission?.signature == signature ? submission?.key ?? "" : UUID().uuidString.lowercased()
      submission = (signature, key)
      try await desk.act(
        "applications/" + adminSegment(row.id) + "/submit",
        ["revision": revision, "contactEmail": email, "idempotencyKey": key])
    }
  }
}

/// Whether the answers are saved, and Retry when they were refused.
struct OrgPhoneDraftStatus: View {
  @ObservedObject var draft: OrgPhoneDraft

  var body: some View {
    Text(draft.status).nessieText(.footnote, .inkMuted).nessiePageMargin()
    if draft.error != nil {
      OrgButton(title: adminText("sms.retrySave"), disabled: draft.saving) { draft.run() }
    }
  }
}

/// The identity check a provider may ask for. It happens on the provider's own page.
private struct OrgPhoneVerification: View {
  let desk: OrgPhoneDesk
  let application: ChatValue
  @StateObject private var action = OrgAction()

  var body: some View {
    let check = application["verification"]
    let state = check["state"].text
    let url = check["url"].text
    let path = "applications/" + adminSegment(application.id)
    NessieSection(footer: adminText("sms.verificationExplanation")) {
      NessieListRow(
        adminText("sms.verifyIdentity"), meta: OrgPhones.status(state), leading: .icon(.shieldCheck),
        isEmphasized: true)
    }
    if let words = detail(state, check["detail"].text) { OrgNote(words) }
    if ["required", "waiting"].contains(state) {
      NessieSection {
        NessieListRow(adminText("sms.verification.prepare"), leading: .icon(.camera), titleLines: 4)
        NessieListRow(adminText("sms.verification.open"), leading: .icon(.externalLink), titleLines: 4)
        NessieListRow(adminText("sms.verification.complete"), leading: .icon(.shieldCheck), titleLines: 4)
        NessieListRow(adminText("sms.verification.return"), leading: .icon(.back), titleLines: 4)
      }
    }
    if state == "waiting", !url.isEmpty {
      OrgButton(title: adminText("sms.openThisDevice"), primary: true) { desk.session.openExternal(url) }
      if let expiry = OrgFormat.date(check["expiresAt"].text) {
        let time = expiry.formatted(Date.FormatStyle(date: .omitted, time: .shortened, locale: chatLocale()))
        OrgNote(adminText("sms.verification.expires", ["time": time]))
      }
      if let code = picture(check["qrImage"].text) {
        code.interpolation(.none).resizable().scaledToFit().frame(width: 200, height: 200)
          .accessibilityLabel(adminText("sms.verification.qrAlt"))
          .frame(maxWidth: .infinity)
      }
    }
    if ["required", "expired", "failed"].contains(state) {
      OrgButton(
        title: state == "required" ? adminText("sms.startVerification") : adminText("sms.restartVerification"),
        primary: true, loading: action.busy
      ) { run(path + "/verification", ["revision": application["revision"].count]) }
    }
    if ["waiting", "submitted"].contains(state) {
      OrgButton(title: adminText("sms.checkStatus"), loading: action.busy) { run(path + "/refresh", [:]) }
    }
    OrgProblem(action: action)
  }

  private func detail(_ state: String, _ said: String) -> String? {
    if state == "expired" { return adminText("sms.verification.expired") }
    if state == "unavailable" { return adminText("sms.verification.unavailable") }
    return said.isEmpty ? nil : said
  }

  private func picture(_ source: String) -> Image? {
    let prefix = "data:image/png;base64,"
    guard source.hasPrefix(prefix), let data = Data(base64Encoded: String(source.dropFirst(prefix.count))) else {
      return nil
    }
    return UIImage(data: data).map(Image.init(uiImage:))
  }

  private func run(_ path: String, _ body: [String: Any]) {
    action.run(message: { OrgPhones.message(desk.session, $0) }) { try await desk.act(path, body) }
  }
}
