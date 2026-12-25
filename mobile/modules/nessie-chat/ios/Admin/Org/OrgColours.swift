import NessieUI
import SwiftUI

/// The palette saves as it is picked: whole, once it has rested a moment, and only while it passes the checks.
@MainActor private final class OrgThemeKeeper: ObservableObject {
  @Published private(set) var draft = OrgTheme.starting
  @Published private(set) var saved: OrgTheme?
  @Published private(set) var state = NessieSaveState.idle
  @Published private(set) var refusal: String?
  private let session: AdminSession
  private var pending: OrgTheme??
  private var failed: OrgTheme??
  private var work: Task<Void, Never>?
  private var sending = false

  init(session: AdminSession, saved: OrgTheme?) {
    self.session = session
    self.saved = saved
    draft = saved ?? .starting
  }

  func update(_ change: (inout OrgTheme) -> Void) {
    var next = draft
    change(&next)
    draft = next
    refusal = nil
    guard OrgThemeResult(next).valid else { return }
    send(next, after: 0.8)
  }

  func remove() { send(nil, after: 0) }

  func retry() {
    guard let failed else { return }
    if let failed { draft = failed }
    send(failed, after: 0)
  }

  private func send(_ theme: OrgTheme?, after rest: Double) {
    refusal = nil
    pending = .some(theme)
    guard !sending else { return }
    work?.cancel()
    work = Task {
      try? await Task.sleep(nanoseconds: UInt64(rest * 1_000_000_000))
      if !Task.isCancelled { await flush() }
    }
  }

  private func flush() async {
    sending = true
    defer { sending = false }
    while let theme = pending {
      pending = nil
      state = .saving
      do {
        let body: [String: Any] = ["theme": theme.map { $0.body as Any } ?? NSNull()]
        try await session.patch("/api/v1/identity/organizations/current", body)
        saved = theme
        failed = nil
        if theme == nil, pending == nil { draft = .starting }
        state = .saved
      } catch {
        state = .failed
        failed = .some(theme)
        refusal = session.errorMessage(
          error,
          fallback: theme == nil
            ? adminText("settings.organization.themeRemoveFailed")
            : adminText("settings.organization.themeSaveFailed"))
        // The fields go back to what the organisation holds.
        if pending == nil { draft = saved ?? .starting }
      }
    }
  }
}

/// An organisation's own colours, offered to everyone in it as a theme.
struct OrgColours: View {
  private enum Colour: String, Identifiable {
    case accent, surface, sidebar
    var id: String { rawValue }
    var title: String {
      switch self {
      case .accent: return adminText("settings.organization.accent")
      case .surface: return adminText("settings.organization.background")
      case .sidebar: return adminText("settings.organization.sidebar")
      }
    }
    var help: String {
      switch self {
      case .accent: return adminText("settings.organization.accentHelp")
      case .surface: return adminText("settings.organization.backgroundHelp")
      case .sidebar: return adminText("settings.organization.sidebarHelp")
      }
    }
  }

  let organization: String
  @StateObject private var keeper: OrgThemeKeeper
  @State private var editing: Colour?
  @State private var value = ""
  @State private var removing = false

  init(session: AdminSession, organization: ChatValue) {
    self.organization = organization["name"].text
    _keeper = StateObject(wrappedValue: OrgThemeKeeper(session: session, saved: OrgTheme(organization["theme"])))
  }

  var body: some View {
    let theme = keeper.draft
    let result = OrgThemeResult(theme)
    let derived = theme.sidebar == nil
    NessieSection(
      adminText("settings.appearance.theme.title"),
      footer: adminText("settings.organization.themeDescription", ["organization": organization])
    ) {
      NessieFormField(
        adminText("settings.organization.appearance"), help: adminText("settings.organization.appearanceHelp")
      ) {
        NessieSegmentedControl(
          adminText("settings.organization.appearance"),
          selection: Binding(get: { theme.dark }, set: { dark in keeper.update { $0.dark = dark } }),
          options: [
            NessieOption(false, adminText("settings.organization.light")),
            NessieOption(true, adminText("settings.organization.dark")),
          ])
      }
      .padding(NessieSpace.s16)
      row(.accent, theme.accent)
      row(.surface, theme.surface)
      NessieSwitchRow(
        adminText("settings.organization.deriveSidebar"),
        isOn: Binding(get: { derived }, set: { on in keeper.update { $0.sidebar = on ? nil : result.sidebar } }))
      row(.sidebar, result.sidebar, locked: derived)
    }
    if keeper.saved == nil { OrgNote(adminText("settings.organization.noTheme")) }
    status(result)
    checks(theme, result)
    if keeper.saved != nil {
      OrgButton(
        title: adminText("settings.organization.removeTheme"), destructive: true,
        disabled: keeper.state == .saving
      ) { removing = true }
      .nessieConfirm(
        adminText("settings.organization.removeThemeTitle"), isPresented: $removing,
        message: adminText("settings.organization.removeThemeConfirmation", ["organization": organization]),
        confirmTitle: adminText("settings.organization.removeTheme"), cancelTitle: adminText("common.cancel")
      ) { keeper.remove() }
    }
  }

  private func row(_ colour: Colour, _ shown: String, locked: Bool = false) -> some View {
    NessieListRow(
      colour.title, subtitle: colour.help, accessory: .value(shown), subtitleLines: 4,
      action: locked ? nil : {
        value = shown
        editing = colour
      }
    )
    .nessieSheet(
      colour.title,
      isPresented: Binding(get: { editing == colour }, set: { if !$0, editing == colour { editing = nil } }),
      confirm: NessieSheetAction(adminText("settings.organization.applyColour")) {
        let next = value
        keeper.update { theme in
          switch colour {
          case .accent: theme.accent = next
          case .surface: theme.surface = next
          case .sidebar: theme.sidebar = next
          }
        }
        editing = nil
      }
    ) {
      NessieColorPicker(colour.title, value: value) { value = $0.lowercased() }.nessiePageMargin()
      Text(colour.help).nessieText(.footnote, .inkMuted).nessiePageMargin()
    }
  }

  @ViewBuilder private func status(_ result: OrgThemeResult) -> some View {
    if let refusal = keeper.refusal {
      NessieNotice(refusal, tone: .danger) {
        NessieButton(adminText("common.retry"), variant: .plain, size: .compact) { keeper.retry() }
      }
      .nessiePageMargin()
    } else if keeper.state != .idle && result.valid {
      NessieSaveStatus(keeper.state).nessiePageMargin()
    }
  }

  private func checks(_ theme: OrgTheme, _ result: OrgThemeResult) -> some View {
    let accentFails = result.checks.contains { $0.id == "accent-on-main" }
    return NessieSection(adminText("settings.organization.checks.title")) {
      passed(adminText("settings.organization.checks.text"), result.text, theme.surface)
      passed(adminText("settings.organization.checks.secondaryText"), result.secondary, theme.surface)
      passed(adminText("settings.organization.checks.link"), result.link, theme.surface)
      passed(adminText("settings.organization.checks.button"), result.onAccent, theme.accent)
      if !accentFails {
        passed(adminText("settings.organization.checks.accentMain"), theme.accent, theme.surface)
      }
      ForEach(result.checks, id: \.id) { check in
        let ratio = check.ratio.map { OrgFormat.number($0, digits: 1) }
        let part = check.id != "surface-band" ? "detail" : theme.dark ? "dark" : "light"
        NessieListRow(
          adminText("settings.organization.checks.\(check.id).label"),
          subtitle: adminText(
            "settings.organization.checks.\(check.id).\(part)", ratio.map { ["ratio": $0] } ?? [:]),
          leading: .icon(check.blocking ? .circleAlert : .warning, tone: check.blocking ? .danger : .warning),
          accessory: .pill(
            ratio.map { $0 + ":1" }
              ?? (check.blocking
                ? adminText("settings.organization.checks.blocked")
                : adminText("settings.organization.checks.check")),
            tone: check.blocking ? .danger : .warning),
          subtitleLines: 6)
      }
    }
  }

  private func passed(_ label: String, _ first: String, _ second: String) -> some View {
    NessieListRow(
      label, leading: .icon(.checkCircle, tone: .success),
      accessory: .pill(
        OrgFormat.number(NessieColorMath.contrast(first, second), digits: 1) + ":1", tone: .success))
  }
}
