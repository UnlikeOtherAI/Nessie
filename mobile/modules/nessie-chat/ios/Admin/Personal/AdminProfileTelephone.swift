import NessieUI
import SwiftUI

private let adminTelephonePath = "/api/v1/comms/voice/telephone/profile"

/// The person's own telephone number, its verification, and the calls made to and from it.
struct AdminProfileTelephone: View {
  let session: AdminSession
  @ObservedObject var parent: AdminPersonalRunner
  @StateObject var runner = AdminPersonalRunner()
  @State var number = ""
  @State var editing = false
  @State var code = ""
  @State var challenge = ""
  @State var removing = false

  init(session: AdminSession, runner: AdminPersonalRunner) {
    self.session = session
    self.parent = runner
  }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      NessieSectionHeader(adminText("settings.telephone.title"))
      AdminPersonalLoad(
        key: "telephone-\(runner.version)-\(parent.version)",
        failure: adminText("settings.telephone.loadFailed"),
        load: { try await session.get(adminTelephonePath) }
      ) { data in
        content(data["phone"], canVerify: data["canVerify"].yes)
      }
      AdminPersonalProblem(message: runner.error)
      AdminProfileCalls(session: session)
    }
    .nessieConfirm(
      adminText("settings.common.remove"), isPresented: $removing,
      confirmTitle: adminText("settings.common.remove"), cancelTitle: adminText("settings.common.cancel")
    ) { remove() }
  }

  @ViewBuilder private func content(_ phone: ChatValue, canVerify: Bool) -> some View {
    if !phone["number"].text.isEmpty || !phone["pendingNumber"].text.isEmpty {
      registered(phone, canVerify: canVerify)
    }
    if editing || phone == .null {
      editor
    } else {
      NessieButtonRow {
        NessieButton(adminText("settings.telephone.change")) {
          number = phone["number"].text
          editing = true
        }
        NessieButton(adminText("settings.common.remove"), destructive: true) { removing = true }
      }
      .nessiePageMargin()
    }
    if !challenge.isEmpty { verification }
  }

  @ViewBuilder private func registered(_ phone: ChatValue, canVerify: Bool) -> some View {
    let pending = phone["pendingNumber"].text
    let verified = !phone["verifiedAt"].text.isEmpty
    NessieSection {
      if !phone["number"].text.isEmpty {
        NessieListRow(
          adminText("settings.telephone.number"), subtitle: phone["number"].text,
          accessory: verified ? .pill(adminText("settings.telephone.verified"), tone: .success) : .none)
      }
      if !pending.isEmpty {
        NessieListRow(adminText("settings.telephone.pending"), subtitle: pending)
      }
      NessieSwitchRow(
        adminText("settings.telephone.colleagueVisibility"),
        isOn: Binding(get: { phone["visibility"].text == "team" }, set: { setVisibility($0) }),
        isBusy: runner.busy == "visibility")
    }
    if !pending.isEmpty { AdminPersonalHint(text: adminText("settings.telephone.pendingHint")) }
    if !pending.isEmpty || !verified {
      if canVerify {
        NessieButtonRow {
          NessieButton(
            adminText("settings.telephone.verifyButton"), variant: .primary, isLoading: runner.busy == "start"
          ) { startVerification(pending.isEmpty ? phone["number"].text : pending) }
        }
        .nessiePageMargin()
      } else {
        AdminPersonalHint(text: adminText("settings.telephone.noSender"))
      }
    }
  }

  private var editor: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s8) {
      NessieFormField(
        editing ? adminText("settings.telephone.change") : adminText("settings.telephone.add")
      ) {
        NessieTextField(adminText("settings.telephone.number"), text: $number)
          .keyboardType(.phonePad)
      }
      .nessiePageMargin()
      NessieButtonRow {
        NessieButton(
          adminText("settings.telephone.save"), variant: .primary, isLoading: runner.busy == "save"
        ) { save() }
        if editing {
          NessieButton(adminText("settings.common.cancel")) { editing = false }
        }
      }
      .nessiePageMargin()
    }
  }

  private var verification: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s8) {
      NessieFormField(adminText("settings.telephone.code")) {
        NessieTextField(adminText("settings.telephone.code"), text: $code, isSecure: true)
          .keyboardType(.numberPad)
          .textContentType(.oneTimeCode)
      }
      .nessiePageMargin()
      NessieButtonRow {
        NessieButton(
          adminText("settings.telephone.confirm"), variant: .primary, isLoading: runner.busy == "verify"
        ) { verify() }
      }
      .nessiePageMargin()
    }
  }

  private func matches(_ value: String, _ pattern: String) -> Bool {
    value.range(of: pattern, options: .regularExpression) != nil
  }

  private func save() {
    let next = number.filter { !$0.isWhitespace }
    if next.isEmpty {
      runner.error = adminText("settings.telephone.numberRequired")
      return
    }
    if !matches(next, #"^\+[1-9][0-9]{6,14}$"#) {
      runner.error = adminText("settings.telephone.numberInvalid")
      return
    }
    runner.run("save", failure: adminText("settings.telephone.saveFailed")) {
      try await session.post(adminTelephonePath, ["number": next])
      editing = false
      let profile = try await session.get(adminTelephonePath)
      if profile["canVerify"].yes {
        let started = try await session.post(adminTelephonePath + "/start", ["number": next])
        challenge = started["challengeId"].text
      }
    }
  }

  private func startVerification(_ value: String) {
    code = ""
    runner.run("start", failure: adminText("settings.telephone.sendFailed")) {
      let started = try await session.post(adminTelephonePath + "/start", ["number": value])
      challenge = started["challengeId"].text
    }
  }

  private func verify() {
    let entered = code.trimmingCharacters(in: .whitespacesAndNewlines)
    if !matches(entered, #"^[0-9]{6}$"#) {
      runner.error = adminText("settings.telephone.codeInvalid")
      return
    }
    let started = challenge
    code = ""
    runner.run("verify", failure: adminText("settings.telephone.codeRejected")) {
      try await session.post(adminTelephonePath + "/verify", ["challengeId": started, "code": entered])
      challenge = ""
    }
  }

  private func setVisibility(_ team: Bool) {
    runner.run("visibility", failure: adminText("settings.telephone.visibilityFailed")) {
      try await session.post(adminTelephonePath + "/visibility", ["visibility": team ? "team" : "private"])
    }
  }

  private func remove() {
    runner.run("remove", failure: adminText("settings.telephone.removeFailed")) {
      try await session.delete(adminTelephonePath)
      challenge = ""
      editing = false
    }
  }
}
