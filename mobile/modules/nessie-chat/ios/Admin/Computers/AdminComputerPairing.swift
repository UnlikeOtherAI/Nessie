import NessieUI
import SwiftUI

private enum AdminComputerPairingStep {
  case installed, code, enter, testing, connected, share
}

/// What the server said about one code, and the computer it became. Held only while the sheet is open.
private struct AdminComputerFound {
  let code: String
  let preview: ChatValue
  var executorID = ""
  var pairingID = ""
}

/// Adding a computer: get a code on it, type it here, watch it connect and say who may use it.
struct AdminComputerPairing: View {
  let session: AdminSession
  let finish: () -> Void
  @State private var step: AdminComputerPairingStep
  @State private var code: String
  @State private var found: AdminComputerFound?
  @State private var refusal = ""
  @State private var busy = false
  @State private var setup = false
  @State private var slow = false
  @State private var waited = 0
  @State private var cancelled = false
  @State private var access = ChatValue.null
  @State private var copied = false

  init(session: AdminSession, code: String, finish: @escaping () -> Void) {
    self.session = session
    self.finish = finish
    let digits = code.filter(\.isNumber)
    _code = State(initialValue: digits.count == 8 ? digits : "")
    _step = State(initialValue: digits.count == 8 ? .enter : .installed)
  }

  private var machine: String { found?.preview["machineName"].text ?? "" }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      switch step {
      case .installed: installed
      case .code: getCode
      case .enter: enter.disabled(busy)
      case .testing: testing
      case .connected: connected
      case .share:
        AdminComputerShareStep(
          session: session, executorID: found?.executorID ?? "", machine: machine, done: open)
      }
    }
  }

  /// `tab` nil leaves the person where they are.
  private func open(_ tab: String) {
    let id = found?.executorID ?? ""
    finish()
    guard !id.isEmpty else { return }
    session.open("/admin/computers/" + adminSegment(id) + tab)
  }

  private func heading(_ title: String, _ text: String? = nil) -> some View {
    NessiePageHeader(title, subtitle: text)
  }

  @ViewBuilder private var installed: some View {
    heading(adminText("computersHome.add.installed.title"), adminText("computersHome.add.installed.text"))
    AdminComputerButton(title: adminText("computersHome.add.installed.yes")) { step = .code }
    AdminComputerButton(title: adminText("computersHome.add.installed.notYet"), variant: .secondary) {
      setup = true
    }
    if setup { AdminComputerSetup(session: session) }
  }

  private var customServer: Bool {
    guard let host = session.api.endpoint.host?.lowercased() else { return false }
    return host != "nessie.works" && !host.hasSuffix(".nessie.works")
  }

  private var serverAddress: String {
    var parts = URLComponents(url: session.api.endpoint, resolvingAgainstBaseURL: false)
    parts?.path = ""
    parts?.query = nil
    return parts?.string ?? session.api.endpoint.absoluteString
  }

  private var codeSteps: String {
    var lines = [
      adminText("computersHome.add.code.text"),
      adminText("computersHome.add.code.steps.open"),
      adminText("computersHome.add.code.steps.addTeam")
    ]
    if customServer {
      lines.append(
        adminText("computersHome.add.code.steps.address").replacingOccurrences(of: "<addr/>", with: serverAddress))
    }
    lines.append(adminText("computersHome.add.code.steps.copy"))
    lines.append(adminText("computersHome.add.code.cli"))
    return adminComputerPlain(lines.joined(separator: "\n"))
  }

  @ViewBuilder private var getCode: some View {
    heading(adminText("computersHome.add.code.title"))
    AdminComputerNote(codeSteps)
    if customServer {
      NessieCodeBlock(serverAddress).nessiePageMargin()
      AdminComputerButton(
        title: copied
          ? adminText("computersHome.copied")
          : adminText("computersHome.copyAddress", ["address": serverAddress]),
        variant: .secondary
      ) {
        UIPasteboard.general.string = serverAddress
        copied = true
      }
    }
    AdminComputerButton(title: adminText("computersHome.add.code.next")) { step = .enter }
    AdminComputerButton(title: adminText("computersHome.back"), variant: .plain) { step = .installed }
  }

  @ViewBuilder private var enter: some View {
    if !refusal.isEmpty {
      NessieNotice(adminText("computersHome.add.refusal.\(refusal)"), tone: .danger).nessiePageMargin()
    }
    if let found {
      heading(
        adminText("computersHome.add.confirm.title"),
        adminText("computersHome.add.confirm.text", ["team": session.viewer.teamName]))
      NessieSection {
        NessieListRow(
          found.preview["machineName"].text,
          subtitle: AdminComputerWords.os(found.preview["platformFacts"]["platform"]["os"].text))
      }
      NessieNotice(adminText("computersHome.add.confirm.notYours"), tone: .warning).nessiePageMargin()
      AdminComputerButton(
        title: busy
          ? adminText("computersHome.add.confirm.connecting") : adminText("computersHome.add.confirm.connect"),
        busy: busy
      ) { Task { await claim() } }
      AdminComputerButton(title: adminText("computersHome.add.confirm.otherCode"), variant: .plain) {
        self.found = nil
        code = ""
        refusal = ""
      }
    } else {
      heading(adminText("computersHome.add.enter.title"), adminText("computersHome.add.enter.text"))
      NessieFormField(adminText("computersHome.add.enter.label")) {
        NessieTextField(
          adminText("computersHome.add.enter.label"),
          text: Binding(get: { code }, set: { value in
            code = String(value.prefix(9))
            refusal = ""
          }))
          .keyboardType(.numberPad)
      }
      .nessiePageMargin()
      AdminComputerButton(
        title: busy
          ? adminText("computersHome.add.enter.checking") : adminText("computersHome.add.enter.next"),
        busy: busy
      ) { Task { await preview() } }
      AdminComputerButton(title: adminText("computersHome.back"), variant: .plain) { step = .code }
    }
  }

  private func refuse(_ error: Error) {
    let status = (error as? ChatFailure)?.status ?? 0
    if status == 429 {
      refusal = "tooMany"
    } else if status == 0 || status >= 500 {
      refusal = "unavailable"
    } else {
      refusal = "invalid"
    }
  }

  @MainActor private func preview() async {
    let digits = code.filter { !$0.isWhitespace }
    guard digits.count == 8, digits.allSatisfy(\.isNumber) else {
      refusal = "invalid"
      return
    }
    guard !busy else { return }
    busy = true
    refusal = ""
    defer { busy = false }
    do {
      let reply = try await session.post("/api/executor-pairing/preview", ["code": digits])
      if let expires = DevTime.date(reply["expiresAt"].text), expires <= Date() {
        refusal = "invalid"
        return
      }
      found = AdminComputerFound(code: digits, preview: reply)
    } catch {
      refuse(error)
    }
  }

  @MainActor private func claim() async {
    guard var target = found, !busy else { return }
    busy = true
    refusal = ""
    defer { busy = false }
    do {
      let options = try await session.get("/api/executor-pairing/options")
      let teams = options["teams"].items
      guard teams.count == 1, let team = teams.first else {
        refusal = "noTeam"
        return
      }
      let label = machine.trimmingCharacters(in: .whitespacesAndNewlines)
      let reply = try await session.post("/api/executor-pairing/claim", [
        "code": target.code, "fingerprint": target.preview["fingerprint"].text,
        "label": String(label.prefix(120)), "teamId": team.id,
        "scope": ["kind": "private", "organizationId": options["organization"].id]
      ])
      target.executorID = reply["executorId"].text
      target.pairingID = reply["pairingId"].text
      found = target
      code = ""
      slow = false
      waited = 0
      step = .testing
    } catch {
      refuse(error)
    }
  }

  @ViewBuilder private var testing: some View {
    let values = ["machine": machine]
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      if cancelled {
        heading(
          adminText("computersHome.add.testing.cancelled.title", values),
          adminText("computersHome.add.testing.cancelled.text", values))
        AdminComputerButton(title: adminText("computersHome.add.testing.cancelled.again")) {
          found = nil
          cancelled = false
          step = .code
        }
      } else if slow {
        heading(
          adminText("computersHome.add.testing.slow.title", values),
          [
            adminText("computersHome.add.testing.slow.text", values),
            adminText("computersHome.add.testing.slow.stillOpen", values),
            adminText("computersHome.add.testing.slow.awake", values)
          ].joined(separator: "\n"))
        AdminComputerButton(title: adminText("computersHome.add.testing.slow.wait")) {
          slow = false
          waited = 0
        }
        AdminComputerButton(
          title: adminText("computersHome.add.testing.slow.openComputer", values), variant: .secondary
        ) { open("") }
      } else {
        heading(
          adminText("computersHome.add.testing.title", values), adminText("computersHome.add.testing.text"))
        NessieSpinner(adminText("computersHome.add.testing.waiting", values))
      }
    }
    .task { await watch() }
  }

  /// Every three seconds until the computer is online or somebody stopped the pairing on it.
  @MainActor private func watch() async {
    while !Task.isCancelled, step == .testing, let target = found {
      let outcome = try? await session.get(
        "/api/executor-pairing/" + adminSegment(target.pairingID) + "/outcome")
      let status = outcome?["status"].text ?? ""
      var executorID = target.executorID
      if status == "reused" { executorID = outcome?["retainedExecutorId"].text ?? executorID }
      if status == "cancelled" {
        cancelled = true
        return
      }
      let record = try? await session.get(adminComputerPath(executorID))
      if record?["status"].text == "revoked", status == "reused" {
        cancelled = true
        return
      }
      if record?["status"].text == "online" {
        access = (try? await session.get(adminComputerPath(executorID, "/access"))) ?? .null
        found?.executorID = executorID
        step = .connected
        return
      }
      do { try await Task.sleep(for: .seconds(3)) } catch { return }
      waited += 3
      if waited >= 60 { slow = true }
    }
  }

  @ViewBuilder private var connected: some View {
    let os = AdminComputerWords.os(found?.preview["platformFacts"]["platform"]["os"].text ?? "")
    let latest = access["descriptorRevisions"].items
      .filter { $0["reviewStatus"].text == "active" }
      .max { $0["revision"].count < $1["revision"].count }
    heading(
      adminText("computersHome.add.connected.title"),
      adminText("computersHome.add.connected.text", ["machine": machine, "os": os]))
    if let latest {
      NessieSection {
        shares(
          adminText("computersHome.add.connected.folders"), latest["workspaceFolders"].items.map(\.text))
        shares(
          adminText("computersHome.add.connected.programs"), latest["commandAllowlist"].items.map(\.text))
      }
    }
    NessieNotice(adminText("computersHome.add.connected.change", ["machine": machine])).nessiePageMargin()
    AdminComputerButton(title: adminText("computersHome.add.connected.continue")) { step = .share }
  }

  private func shares(_ title: String, _ values: [String]) -> some View {
    NessieListRow(
      title,
      subtitle: values.isEmpty ? adminText("computersHome.add.connected.none") : values.joined(separator: " · "),
      subtitleLines: 10)
  }
}
