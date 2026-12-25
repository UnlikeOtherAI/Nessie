import NessieUI
import SwiftUI
import UIKit

private let adminAppearanceTabs = ["colours", "sections", "styles", "portraits"]

/// `/settings/appearance`: colours, sections, styles and agent portraits.
struct AdminAppearanceScreen: View {
  let session: AdminSession
  @StateObject var runner = AdminPersonalRunner()
  @State var chosenTab: String?

  private var tab: String {
    let wanted = chosenTab ?? session.query["tab"] ?? "colours"
    return adminAppearanceTabs.contains(wanted) ? wanted : "colours"
  }

  var body: some View {
    AdminScreen(
      title: adminText("settings.appearance.title"), path: session.route.path,
      onRefresh: { [runner] in await runner.refresh() }
    ) {
      NessieTabStrip(
        selection: Binding(get: { tab }, set: { chosenTab = $0 }),
        tabs: adminAppearanceTabs.map { NessieTab($0, tabTitle($0)) })
      switch tab {
      case "sections": AdminAppearanceSections(session: session, parent: runner)
      case "styles": AdminAppearanceStyles(session: session, parent: runner)
      case "portraits": AdminAppearancePortraits(session: session, parent: runner)
      default: AdminAppearanceColours(session: session, parent: runner)
      }
    }
  }

  private func tabTitle(_ id: String) -> String {
    adminText("settings.appearance.tabs." + id)
  }
}

/// Navigation style, text size and the Home Screen icon.
struct AdminAppearanceStyles: View {
  let session: AdminSession
  @ObservedObject var parent: AdminPersonalRunner
  @StateObject var runner = AdminPersonalRunner()
  @State var lightIcon = UIApplication.shared.alternateIconName != nil
  @State var saved = false

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      AdminPersonalLoad(
        key: "styles-\(runner.version)-\(parent.version)", load: { try await session.get("/api/auth/me") }
      ) { me in
        styles(me["user"]["preferences"])
      }
      if UIApplication.shared.supportsAlternateIcons { icon }
      AdminPersonalProblem(message: runner.error)
    }
  }

  @ViewBuilder private func styles(_ preferences: ChatValue) -> some View {
    let navigation = preferences["navigationStyle"].text.isEmpty ? "classic" : preferences["navigationStyle"].text
    let scale = preferences["fontScale"].text.isEmpty ? "medium" : preferences["fontScale"].text
    NessieSection(adminText("settings.appearance.navigationStyle.title")) {
      NessieChoiceRow(
        adminText("settings.appearance.navigationStyle.classic"),
        detail: adminText("settings.appearance.navigationStyle.classicHint"), isSelected: navigation == "classic"
      ) { save(["navigationStyle": "classic"]) }
      NessieChoiceRow(
        adminText("settings.appearance.navigationStyle.tree"),
        detail: adminText("settings.appearance.navigationStyle.treeHint"), isSelected: navigation == "tree"
      ) { save(["navigationStyle": "tree"]) }
    }
    if saved { AdminPersonalHint(text: adminText("settings.appearance.navigationStyle.saved")) }
    NessieSection(
      adminText("settings.appearance.textSize.title"),
      footer: adminText("settings.appearance.textSize.description")
    ) {
      ForEach(["small", "medium", "large"], id: \.self) { size in
        NessieChoiceRow(sizeName(size), isSelected: scale == size) { save(["fontScale": size]) }
      }
    }
  }

  private func sizeName(_ size: String) -> String {
    adminText("settings.appearance.textSizes." + size + ".label")
  }

  private var icon: some View {
    NessieSection(
      adminText("settings.appearance.appIcon.title"),
      footer: adminText("settings.appearance.appIcon.description")
    ) {
      NessieChoiceRow(adminText("settings.appearance.appIcon.dark"), isSelected: !lightIcon) { setIcon(false) }
      NessieChoiceRow(adminText("settings.appearance.appIcon.light"), isSelected: lightIcon) { setIcon(true) }
    }
  }

  private func save(_ body: [String: Any]) {
    saved = false
    runner.run("style", failure: adminText("settings.appearance.navigationStyle.saveFailed")) {
      try await session.patch("/api/auth/me/preferences", body)
      saved = body["navigationStyle"] != nil
      session.refreshSession()
    }
  }

  private func setIcon(_ light: Bool) {
    guard light != lightIcon else { return }
    runner.run("icon", reload: false) {
      try await UIApplication.shared.setAlternateIconName(light ? "AppIconLight" : nil)
      lightIcon = light
    }
  }
}
