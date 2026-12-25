import NessieUI
import SwiftUI

/// Phone numbers in words: places, owners, prices and refusals.
enum OrgPhones {
  static let base = "/api/v1/comms/sms-administration/"
  /// An operation that is still moving, or waits for somebody to move it on.
  static let moving = ["pending", "dispatching", "uncertain"]

  static func country(_ code: String) -> String {
    chatLocale().localizedString(forRegionCode: code) ?? code
  }

  /// Every country by name.
  static func countries() -> [NessieOption<String>] {
    Locale.Region.isoRegions.filter { $0.subRegions.isEmpty && $0.identifier.count == 2 }
      .map { NessieOption($0.identifier, country($0.identifier)) }
      .sorted { $0.title.localizedCompare($1.title) == .orderedAscending }
  }

  static func status(_ status: String) -> String { adminText("sms.status.\(status)") }

  static func rental(_ type: String) -> String { adminText("sms.rentalType.\(type)") }

  private static func personOwner(_ number: ChatValue) -> String {
    let name = number["personalOwnerName"].text
    return name.isEmpty ? adminText("sms.memberUnavailable") : name
  }

  static func assistant(_ number: ChatValue) -> String {
    adminText("sms.voicePersonalAssistantNamed", ["name": personOwner(number)])
  }

  static func owner(_ number: ChatValue) -> String {
    number["personalOwnerSubject"].text.isEmpty
      ? adminText("sms.numberTeamOwner") : adminText("sms.numberPersonalOwner", ["name": personOwner(number)])
  }

  /// Who answers a number.
  static func destination(_ number: ChatValue) -> String {
    let personal = !number["personalOwnerSubject"].text.isEmpty
    guard number["smsCapable"].yes else {
      let agent = number["voiceAgentName"].text
      guard number["voiceAllowed"].yes, personal || !agent.isEmpty else { return adminText("sms.callsOff") }
      return agent.isEmpty ? assistant(number) : agent
    }
    let agent = number["agentName"].text
    if !agent.isEmpty { return agent }
    guard personal else { return adminText("sms.clientsInbox") }
    return number["automaticReplies"].yes ? assistant(number) : adminText("sms.numberChooseTextResponder")
  }

  static func isListed(_ number: ChatValue) -> Bool {
    let status = number["status"].text
    let operation = number["operation"]
    let ended = ["cancelled", "failed"].contains(operation["state"].text)
    return status != "released" && !(status == "unacquired" && operation["kind"].text == "acquire" && ended)
  }

  /// An application can be cancelled while no number holds it and nothing still runs on it.
  static func isCancellable(_ application: ChatValue) -> Bool {
    application["status"].text != "cancelled" && application["numberId"].text.isEmpty
      && !moving.contains(application["operation"]["state"].text)
  }

  static func isEditable(_ application: ChatValue) -> Bool {
    ["draft", "rejected"].contains(application["status"].text)
  }

  static func money(_ quote: ChatValue, times count: Int = 1) -> String {
    let amount = quote["amount"].text
    let whole = Decimal(string: amount, locale: Locale(identifier: "en_US_POSIX")).map { $0 * Decimal(count) }
    return OrgFormat.money(count == 1 ? amount : whole.map { "\($0)" } ?? amount, quote["currency"].text)
  }

  /// A refusal in Nessie's own words where it has them, with the server's code for a report.
  static func message(_ session: AdminSession, _ error: Error) -> String {
    let code = (error as? ChatFailure)?.code ?? ""
    guard !code.isEmpty else { return reason(session, error) }
    return reason(session, error) + "\n" + adminText("sms.errors.codeLabel", ["code": code])
  }

  static func reason(_ session: AdminSession, _ error: Error) -> String {
    let code = (error as? ChatFailure)?.code ?? ""
    let named = code.isEmpty ? nil : OrgWords.optional("sms.errors.\(code)", adminText("sms.errors.\(code)"))
    return named ?? session.errorMessage(error, fallback: adminText("sms.errors.generic"))
  }

  /// The wizard, opened where an application stands.
  static func wizard(_ application: ChatValue, step: String, operations: [String] = []) -> String {
    let held = operations.isEmpty ? "" : "&operation=" + orgQuery(operations.joined(separator: ","))
    return "/admin/phone-numbers/new?country=" + orgQuery(application["country"].text) + "&application="
      + orgQuery(application.id) + "&step=" + step + held
  }

  /// A text for a request body, or null when there is none.
  static func orNull(_ text: String) -> Any {
    if text.isEmpty { return NSNull() }
    return text
  }

  static func isNumber(_ text: String) -> Bool {
    text.range(of: "^\\+[1-9][0-9]{6,14}$", options: .regularExpression) != nil
  }

  /// Everybody in the selected team, page by page.
  @MainActor static func roster(_ session: AdminSession, status: String) async throws -> [ChatValue] {
    var people: [ChatValue] = []
    var cursors: Set<String> = []
    var cursor = ""
    for _ in 0..<50 {
      let next = cursor.isEmpty ? "" : "&cursor=" + orgQuery(cursor)
      let page = try await session.page("/api/v1/identity/team/members?status=\(status)&limit=100" + next)
      people += page["data"]["items"].items
      guard page["meta"]["hasMore"].yes else { return people }
      cursor = page["meta"]["nextCursor"].text
      guard !cursor.isEmpty, cursors.insert(cursor).inserted else { break }
    }
    throw ChatFailure(message: "")
  }

  static func name(_ person: ChatValue) -> String {
    let name = person["displayName"].text
    return name.isEmpty ? person["uoaSub"].text : name
  }
}

/// Mounts `content` only on a server that has the phone number provider, and says what is missing otherwise.
struct OrgPhonesConfigured<Content: View>: View {
  private static var settings: [String] {
    ["TWILIO_ACCOUNT_SID", "TWILIO_API_KEY_SID", "TWILIO_API_KEY_SECRET", "TWILIO_AUTH_TOKEN",
     "NESSIE_SMS_PUBLIC_ORIGIN"]
  }

  let session: AdminSession
  let team: Bool
  @ViewBuilder let content: () -> Content

  var body: some View {
    OrgLoaded(
      session: session, path: OrgPhones.base + "status", failure: adminText("sms.loadFailed")
    ) { answer, _ in
      if answer["data"]["configured"].yes {
        content()
      } else if team {
        NessieEmptyState(adminText("sms.notConfigured.team"), icon: .phone)
      } else if session.viewer.superAdmin {
        NessieEmptyState(
          adminText("sms.notConfigured.title"), message: adminText("sms.notConfigured.body"), icon: .phone)
        NessieSection(
          adminText("sms.notConfigured.settingsLabel"),
          footer: adminText("sms.notConfigured.guide", ["path": "docs/deployment/configuration.md"])
        ) {
          NessieListRow(adminText("sms.notConfigured.settingsLead"), titleLines: 4)
          ForEach(Self.settings, id: \.self) { NessieListRow($0) }
        }
      } else {
        NessieEmptyState(adminText("sms.notConfigured.client"), icon: .phone)
      }
    }
  }
}

struct OrgNumberRow: View {
  let number: ChatValue
  let destination: String
  let action: () -> Void

  var body: some View {
    let raw = number["number"].text
    let name = number["name"].text
    NessieListRow(
      name, subtitle: ((name == raw ? [] : [raw]) + [OrgPhones.owner(number), destination]).joined(separator: " · "),
      meta: OrgPhones.status(number["status"].text), leading: .icon(.phone), accessory: .chevron, subtitleLines: 3,
      action: action)
  }
}

/// The organisation's numbers, applications and businesses (or one team's numbers), read again after every
/// write and every ten seconds.
@MainActor final class OrgPhoneDesk: ObservableObject {
  @Published private(set) var directory: ChatValue?
  @Published private(set) var problem: String?
  let session: AdminSession
  private let path: String
  private var asked = 0
  private var shown = 0

  init(session: AdminSession, teamID: String? = nil) {
    self.session = session
    path = OrgPhones.base + (teamID.map { "teams/" + adminSegment($0) } ?? "directory")
  }

  var numbers: [ChatValue] { directory?["numbers"].items ?? [] }
  var applications: [ChatValue] { directory?["applications"].items ?? [] }
  var businesses: [ChatValue] { directory?["businesses"].items ?? [] }

  func application(_ id: String) -> ChatValue? { applications.first { $0.id == id } }
  func business(_ id: String) -> ChatValue? { businesses.first { $0.id == id } }
  func number(_ id: String) -> ChatValue? { numbers.first { $0.id == id } }

  func follow() async {
    while !Task.isCancelled {
      await read()
      try? await Task.sleep(for: .seconds(10))
    }
  }

  func read() async {
    asked += 1
    let turn = asked
    do {
      let value = try await session.get(path)
      // An answer asked for before a write must not undo what the write's own read showed.
      guard turn > shown else { return }
      shown = turn
      directory = value
      problem = nil
    } catch {
      if !Task.isCancelled { problem = adminText("sms.loadFailed") }
    }
  }

  @discardableResult
  func act(_ tail: String, _ body: [String: Any] = [:]) async throws -> ChatValue {
    do {
      let answer = try await session.post(OrgPhones.base + tail, body)
      await read()
      return answer
    } catch {
      await read()
      throw error
    }
  }
}

/// Mounts `content` once the directory has been read, and keeps it current.
struct OrgPhoneDirectory<Content: View>: View {
  @StateObject private var desk: OrgPhoneDesk
  private let content: (OrgPhoneDesk) -> Content

  init(session: AdminSession, teamID: String? = nil, @ViewBuilder content: @escaping (OrgPhoneDesk) -> Content) {
    _desk = StateObject(wrappedValue: OrgPhoneDesk(session: session, teamID: teamID))
    self.content = content
  }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      if let problem = desk.problem {
        NessieErrorState(problem, layout: .inline) { Task { await desk.read() } }
      }
      if desk.directory != nil {
        content(desk)
      } else if desk.problem == nil {
        NessieSpinner().frame(maxWidth: .infinity)
      }
    }
    .task { await desk.follow() }
  }
}

/// The organisation's directory, for whoever administers it on a server that has the provider.
struct OrgPhoneAdmin<Content: View>: View {
  let session: AdminSession
  @ViewBuilder let content: (OrgPhoneDesk) -> Content

  var body: some View {
    if session.viewer.isOwnerOrAdmin {
      OrgPhonesConfigured(session: session, team: false) {
        OrgPhoneDirectory(session: session, content: content)
      }
    } else {
      NessieEmptyState(adminText("sms.adminRequired"), icon: .lock)
    }
  }
}

/// Something the provider was asked to do that has not settled, and how to move it on.
struct OrgPhoneOperation: View {
  let desk: OrgPhoneDesk
  let operation: ChatValue
  /// The number it is about, when its payment can be continued.
  var number: ChatValue?
  @StateObject private var action = OrgAction()

  private var kind: String { operation["kind"].text }
  private var state: String { operation["state"].text }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      if kind == "acquire", ["awaiting_payment", "payment_cancellation_pending", "cancelled"].contains(state) {
        if let number {
          OrgButton(title: OrgWords.adminPlural("sms.payment.title", 1), primary: true) {
            desk.session.open(
              OrgPhones.wizard(
                .object(["id": number["applicationId"], "country": number["country"]]), step: "chooseNumber",
                operations: [operation.id]))
          }
        }
      } else if state == "failed" || waiting {
        OrgNote(message, tone: state == "failed" ? .danger : .warning)
        OrgButton(
          title: adminText("sms.checkStatus"), loading: action.running == "reconcile", disabled: action.busy
        ) { run("reconcile") }
        if kind == "routing" || (kind == "submission" && ["pending", "failed"].contains(state)) {
          OrgButton(
            title: kind == "submission" ? adminText("sms.continue") : adminText("sms.continueSetup"), primary: true,
            loading: action.running == "resume", disabled: action.busy
          ) { run("resume") }
        }
        OrgProblem(action: action)
      }
    }
  }

  private var waiting: Bool {
    ["reserved", "acquisition_billing_pending", "released_billing_pending"].contains(state)
      || OrgPhones.moving.contains(state)
  }

  private var message: String {
    if state == "released_billing_pending" { return adminText("sms.payment.states.ending") }
    if state == "acquisition_billing_pending" { return adminText("sms.payment.states.refund_required") }
    if kind == "routing" { return adminText("sms.operationRoutingRecovery") }
    if state == "failed" { return adminText("sms.operationFailed") }
    if state != "pending" { return adminText("sms.operationPending") }
    return kind == "submission" ? adminText("sms.operationSubmissionReady") : adminText("sms.operationReady")
  }

  private func run(_ step: String) {
    action.run(step, message: { OrgPhones.message(desk.session, $0) }) {
      try await desk.act("operations/" + adminSegment(operation.id) + "/" + step)
    }
  }
}
