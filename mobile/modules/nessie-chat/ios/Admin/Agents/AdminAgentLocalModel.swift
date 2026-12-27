import NessieUI
import SwiftUI

/// What it means that an agent answers through somebody's own computer or plan, and what that still needs.
struct AdminAgentLocalModel: View {
  let session: AdminSession
  @ObservedObject var form: AdminAgentForm
  let option: AdminAgentOption

  private var personal: Bool { option.source == "personal_plan" }
  private var role: String {
    if personal { return "chatgpt" }
    return option.cli.isEmpty ? "local_weights" : "local_cli"
  }

  var body: some View {
    if option.usesComputer {
      AdminAgentLoad(session: session, path: "/api/v1/inference/local/hosts", quiet: true) { answer in
        VStack(alignment: .leading, spacing: NessieSpace.s16) {
          let host = answer["data"]["hosts"].items.first { $0.id == option.key.host && $0["role"].text == role }
          sharing(host ?? .null)
          if let warning = warning(host) { AdminAgentNote(warning, tone: .warning) }
        }
      }
      if option.needsContext, !option.disabled, !form.modelOnly || form.agent != nil {
        AdminAgentContextWindow(session: session, form: form, option: option)
          .id(option.key)
      }
    }
  }

  private func computer(_ host: ChatValue) -> String {
    option.computer.isEmpty ? host["displayLabel"].text : option.computer
  }

  @ViewBuilder private func sharing(_ host: ChatValue) -> some View {
    let id = host["executorId"].text
    if personal {
      AdminAgentNote(adminText("settingsConnections.localInference.personalPlanDisclosure"))
      NessieSection {
        NessieListRow(
          adminText("settingsConnections.localInference.manageChatgptUsage"),
          subtitle: adminText("settingsConnections.localInference.usingChatgptPlan"), leading: .icon(.credits),
          accessory: .chevron
        ) { session.openExternal("https://chatgpt.com/settings/usage") }
        if !id.isEmpty {
          NessieListRow(host["displayLabel"].text, leading: .icon(.computer), accessory: .chevron) {
            session.open("/admin/computers/" + AdminAgentPath.part(id))
          }
        }
      }
    } else if let engine = AdminAgentCLI(rawValue: option.cli) {
      let words = engine.words(on: computer(host))
      AdminAgentNote(
        option.teamCodex
          ? adminText("settingsConnections.localInference.teamShare.codex", words)
          : form.teamAgent && option.ownCodex
            ? adminText("settingsConnections.localInference.teamShare.own", words)
            : adminText("settingsConnections.localInference.cli.disclosure", words))
    } else if form.teamAgent, !form.modelOnly, !id.isEmpty {
      let name = ["computer": host["displayLabel"].text]
      if host["sharedWithTeam"].yes {
        AdminAgentNote(adminText("settingsConnections.localInference.teamShare.shared", name))
      } else {
        AdminAgentNote(adminText("settingsConnections.localInference.teamShare.notShared", name)) {
          NessieButton(adminText("settingsConnections.localInference.teamShare.share", name), size: .compact) {
            session.open("/admin/computers/" + AdminAgentPath.part(id) + "?tab=people")
          }
        }
      }
    }
  }

  /// Nothing while the computer still offers this model.
  private func warning(_ host: ChatValue?) -> String? {
    let gone = host.flatMap(withdrawn)
    if host != nil, gone == nil, !option.key.digest.isEmpty { return nil }
    if personal { return adminText("settingsConnections.localInference.personalPlanUnavailable") }
    return gone ?? adminText("settingsConnections.localInference.binding.modelUnavailable")
  }

  /// Why a coding program on the computer stopped answering.
  private func withdrawn(_ host: ChatValue) -> String? {
    guard let engine = AdminAgentCLI(rawValue: host["cli"]["engine"].text) else { return nil }
    let words = engine.words(on: computer(host))
    let reason = host["cli"]["withdrawnReason"].text
    if reason == "switched_off" { return adminText("settingsConnections.localInference.cli.switchedOff", words) }
    if reason == "signed_out" || host["models"].items.contains(where: { $0["cliEngineState"].text == "signed_out" }) {
      return adminText("settingsConnections.localInference.cli.signedOut", words)
    }
    guard reason == "not_installed" else { return nil }
    return adminText("settingsConnections.localInference.cli.notInstalled", words)
  }
}

/// How much a local model can hold, entered by a person when its computer does not say.
private struct AdminAgentContextWindow: View {
  let session: AdminSession
  @ObservedObject var form: AdminAgentForm
  let option: AdminAgentOption
  @StateObject private var actions = AdminAgentActions()
  @State private var editing = false
  @State private var value = ""

  private var entered: Int? { option.contextSource == "entered" ? option.context : nil }
  private var tokens: Int? { Int(value.agentTrimmed).flatMap { (1...1_000_000).contains($0) ? $0 : nil } }

  var body: some View {
    if let entered, !editing {
      NessieSection {
        NessieListRow(
          adminText("settingsConnections.localInference.context.change"),
          subtitle: adminText(
            "settingsConnections.localInference.context.entered", ["tokens": AdminAgentWords.number(entered)]),
          leading: .icon(.pencil), accessory: .chevron
        ) {
          value = String(entered)
          editing = true
        }
      }
    } else {
      AdminAgentNote(
        entered == nil
          ? adminText("settingsConnections.localInference.context.missing")
          : adminText("settingsConnections.localInference.context.edit"),
        tone: .warning)
      let invalid = !value.isEmpty && tokens == nil
      AdminAgentField(
        adminText("settingsConnections.localInference.context.label"),
        error: invalid ? adminText("settingsConnections.localInference.context.invalid") : nil
      ) {
        NessieTextField("32768", text: $value, hasError: invalid)
          .keyboardType(.numberPad)
          .disabled(actions.busy != nil)
          .onChange(of: value) { actions.clear() }
      }
      AdminAgentProblem(actions: actions)
      AdminAgentButton(
        adminText("settingsConnections.localInference.context.save"), busy: actions.busy != nil,
        enabled: tokens != nil && !option.key.host.isEmpty, action: save)
    }
  }

  private func save() {
    guard let tokens else { return }
    actions.run(
      "context", session, fallback: adminText("settingsConnections.localInference.context.failed")
    ) {
      let path = "/api/v1/inference/local/hosts/" + AdminAgentPath.part(option.key.host) + "/model-context"
      try await session.put(path, ["contextTokens": tokens, "modelName": option.key.model])
      form.entered(option.key, tokens: tokens)
      editing = false
    }
  }
}
