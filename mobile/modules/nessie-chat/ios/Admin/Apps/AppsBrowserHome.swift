import NessieUI
import SwiftUI

/// One level a cloud browser home page can be set at.
struct AppsBrowserLevel: Identifiable {
  let scope: String
  var teamID: String?
  var label: String?
  var id: String { scope }
}

/// The platform cloud browser's state, then the home page at each level asked for.
struct AppsBrowserHome: View {
  let session: AdminSession
  var levels: [AppsBrowserLevel] = []

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      AppsRead(
        session, key: "browser-availability",
        fallback: adminText("browserCloud.cloud.accountsLoadFailed")
      ) {
        try await session.get("/api/v1/executors/browser-cloud/availability")
      } content: { data, _ in
        platform(data)
      }
      ForEach(levels) { level in
        AppsBrowserHomepage(session: session, level: level)
      }
    }
  }

  private func status(_ data: ChatValue) -> String {
    if data["available"].yes { return adminText("browserCloud.platform.available") }
    switch data["reason"].text {
    case "ready": return adminText("browserCloud.availability.ready")
    case "provider_setup_required": return adminText("browserCloud.availability.provider_setup_required")
    case "provider_attention": return adminText("browserCloud.availability.provider_attention")
    case "billing_setup_required": return adminText("browserCloud.availability.billing_setup_required")
    case "billing_access_required": return adminText("browserCloud.availability.billing_access_required")
    default: return adminText("browserCloud.availability.billing_unavailable")
    }
  }

  private func platform(_ data: ChatValue) -> some View {
    var lines = [status(data), adminText("browserCloud.platform.memberHelp")]
    let price = data["tariff"]["pricePerMinute"]
    let amount = price.appsText.flatMap { Double($0) } ?? price.appsNumber
    if amount > 0 {
      let formatted = amount.formatted(.currency(code: "USD").precision(.fractionLength(4...6)))
      lines.append(
        adminText("browserCloud.platform.price", ["price": formatted]) + " "
          + adminText("browserCloud.platform.perMinute"))
    }
    return NessieSection {
      NessieListRow(
        adminText("browserCloud.platform.title"), subtitle: lines.joined(separator: "\n"), subtitleLines: 8)
    }
  }
}

/// `browser.homepage` at one level, with the lock that keeps the levels below from overriding it.
struct AppsBrowserHomepage: View {
  let session: AdminSession
  let level: AppsBrowserLevel

  @State private var setting: ChatValue?
  @State private var draft = ""
  @State private var invalid = false
  @State private var failure: String?
  @State private var save = NessieSaveState.idle
  @State private var turn = 0

  private var stored: String {
    guard let setting, setting["setAtScope"].text == level.scope else { return "" }
    return setting["value"].text
  }
  private var label: String { level.label ?? adminText("browserCloud.homepage.label") }
  private var locked: Bool { setting?["lockedHere"].yes ?? false }

  private var query: String {
    var path = "/api/v1/workflows/settings/scoped?keys=browser.homepage&scope=\(level.scope)"
    if let teamID = level.teamID, !teamID.isEmpty { path += "&teamId=\(adminQuery(teamID))" }
    return path
  }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s8) {
      LoadStandIn()
      if let failure {
        NessieErrorState(failure, layout: .inline) { turn += 1 }
      } else if let setting {
        if setting["canEdit"].appsBool == false {
          readOnly(setting)
        } else {
          editor(setting)
        }
      } else {
        NessieSpinner()
      }
    }
    .task(id: turn) { await load() }
  }

  private func load() async {
    failure = nil
    do {
      let answer = try await session.get(query)
      if Task.isCancelled { return }
      setting = answer["settings"].items.first { $0["key"].text == "browser.homepage" } ?? .object([:])
      draft = stored
    } catch is CancellationError {
      return
    } catch {
      failure = adminText("browserCloud.cloud.accountsLoadFailed")
    }
  }

  private func lockReason(_ setting: ChatValue) -> String {
    let scope = setting["lockedAtScope"].text
    if scope.isEmpty { return adminText("settings.settingsGate.locked") }
    return adminText(
      "settings.settingsGate.lockedAtScope",
      ["scope": adminText("settings.settingsGate.scopes.\(scope)")])
  }

  private func readOnly(_ setting: ChatValue) -> some View {
    let value = stored.isEmpty ? setting["value"].text : stored
    return NessieSection {
      NessieListRow(
        label, subtitle: [value, lockReason(setting)].filter { !$0.isEmpty }.joined(separator: "\n"),
        subtitleLines: 6)
    }
  }

  @ViewBuilder private func editor(_ setting: ChatValue) -> some View {
    let busy = save == .saving
    NessieFormField(
      label, help: adminText("browserCloud.homepage.help"),
      error: invalid ? adminText("browserCloud.homepage.invalidAddress") : nil
    ) {
      NessieTextField(
        stored.isEmpty ? setting["value"].text : adminText("browserCloud.homepage.placeholderUrl"),
        text: $draft, hasError: invalid
      )
      .keyboardType(.URL)
      .textInputAutocapitalization(.never)
      .autocorrectionDisabled()
    }
    .nessiePageMargin()
    AppsAction(title: adminText("common.save"), disabled: busy, action: commit)
    if !stored.isEmpty {
      AppsAction(title: adminText("browserCloud.homepage.clear"), disabled: busy) {
        draft = ""
        write(value: "", locked: locked)
      }
    }
    if level.scope != "user" { lockSwitch(busy) }
    NessieSaveStatus(save) { write(value: stored, locked: locked) }.nessiePageMargin()
    if save == .failed {
      AppsFailure(message: adminText("browserCloud.homepage.saveFailed"))
    }
  }

  private func lockSwitch(_ busy: Bool) -> some View {
    let organization = level.scope == "organization"
    let above = organization
      ? adminText("settings.settingsGate.thisOrganisation") : adminText("settings.settingsGate.thisTeam")
    let below = organization
      ? adminText("settings.settingsGate.teamsAndPeople") : adminText("settings.settingsGate.people")
    return NessieSection {
      NessieSwitchRow(
        adminText("settings.settingsGate.preventOverridesBelow", ["scope": above]),
        detail: adminText("settings.settingsGate.cannotOverride", ["below": below]),
        isOn: Binding(get: { locked }, set: { write(value: stored, locked: $0) }), isBusy: busy
      )
      .disabled(busy)
    }
  }

  private func commit() {
    let typed = draft.trimmingCharacters(in: .whitespacesAndNewlines)
    if !typed.isEmpty {
      let url = URL(string: typed)
      invalid = !["http", "https"].contains(url?.scheme?.lowercased() ?? "") || url?.host == nil
    } else {
      invalid = false
    }
    guard !invalid, typed != stored else { return }
    write(value: typed, locked: locked)
  }

  private func write(value: String, locked: Bool) {
    save = .saving
    var body: [String: Any] = ["locked": locked, "scope": level.scope]
    if value.isEmpty { body["value"] = NSNull() } else { body["value"] = value }
    if let teamID = level.teamID, !teamID.isEmpty { body["teamId"] = teamID } else { body["teamId"] = NSNull() }
    Task {
      do {
        try await session.put("/api/v1/workflows/settings/scoped/browser.homepage", body)
        save = .saved
        turn += 1
      } catch {
        save = .failed
        draft = stored
      }
    }
  }
}
