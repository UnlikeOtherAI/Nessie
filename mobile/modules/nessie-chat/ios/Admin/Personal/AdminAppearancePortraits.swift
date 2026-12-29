import NessieUI
import SwiftUI

private let adminPortraitKey = "agentAvatar.style"
private let adminPortraitPresets = [
  "friendly-professionals", "photo-professionals", "woodland-guides", "retro-helpers", "enchanted-desk",
  "little-nessies",
]
private let adminPortraitLimit = 200
private let adminRedrawPath = "/api/v1/agents/agent-portraits/redraw"

private func adminPortraitName(_ preset: String) -> String {
  adminText("settings.portraits.styles." + preset + ".name")
}

/// The house style agents' portraits are drawn in, for the team and for the organisation.
struct AdminAppearancePortraits: View {
  let session: AdminSession
  @ObservedObject var parent: AdminPersonalRunner
  @StateObject var runner = AdminPersonalRunner()
  @State var pictures: [String: UIImage] = [:]
  @State var customOpen = false
  @State var draft: String?
  @State var started = false

  private var canManage: Bool { session.viewer.isOwnerOrAdmin }
  private var teamScope: String { session.viewer.teamID.isEmpty ? "organization" : "team" }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      AdminPersonalHint(text: adminText("settings.portraits.description"))
      AdminPersonalLoad(
        key: "portraits-\(runner.version)-\(parent.version)",
        failure: adminText("settings.portraits.loadFailed"), load: read
      ) { data in
        level(data["level"], organisationStyle: data["organisation"])
        if canManage && teamScope == "team" {
          organisation(data["organisation"])
          redraw(data["redraw"])
        }
      }
      AdminPersonalProblem(message: runner.error)
    }
    .task { await loadExamples() }
  }

  private func path(_ scope: String) -> String {
    var path = "/api/v1/workflows/settings/scoped?keys=" + adminQuery(adminPortraitKey) + "&scope=" + scope
    if scope == "team" { path += "&teamId=" + adminQuery(session.viewer.teamID) }
    return path
  }

  private func read() async throws -> ChatValue {
    let level = adminSetting(try await session.get(path(teamScope)), adminPortraitKey)
    var organisation = ChatValue.null
    var redraw = ChatValue.null
    if canManage && teamScope == "team" {
      organisation = adminSetting(try await session.get(path("organization")), adminPortraitKey)
      redraw = (try? await session.get(adminRedrawPath)) ?? .null
    }
    return .object(["level": level, "organisation": organisation, "redraw": redraw])
  }

  private func loadExamples() async {
    guard let origin = session.api.adminOrigin else { return }
    for preset in adminPortraitPresets where pictures[preset] == nil {
      let url = origin.appendingPathComponent("agent-portrait-styles/" + preset + "-sales-director.webp")
      if let picture = await ChatAvatarImages.image(url.absoluteString) { pictures[preset] = picture }
    }
  }

  private func styleValue(_ preset: String, custom: String = "") -> [String: Any] {
    preset == "custom" ? ["preset": "custom", "custom": custom] : ["preset": preset]
  }

  private func write(_ scope: String, locked: Bool, value: Any) {
    runner.run("style", failure: adminText("settings.portraits.saveFailed")) {
      var body: [String: Any] = ["scope": scope, "locked": locked, "value": value]
      if scope == "team" { body["teamId"] = session.viewer.teamID }
      try await session.put("/api/v1/workflows/settings/scoped/" + adminSegment(adminPortraitKey), body)
      started = false
    }
  }

  @ViewBuilder private func level(_ setting: ChatValue, organisationStyle: ChatValue) -> some View {
    let stored = setting["value"]
    let preset = stored["preset"].text.isEmpty ? "friendly-professionals" : stored["preset"].text
    let locked = setting != .null && !setting["canEdit"].yes && canManage
    let editable = canManage && !locked
    let active = customOpen ? "custom" : preset
    heading(setting, locked: locked)
    NessiePictureGrid {
      ForEach(adminPortraitPresets, id: \.self) { id in
        NessiePictureTile(
          adminPortraitName(id), picture: pictures[id].map { .ready(Image(uiImage: $0)) } ?? .failed,
          isSelected: active == id
        ) {
          guard editable else { return }
          customOpen = false
          write(teamScope, locked: setting["lockedHere"].yes, value: styleValue(id))
        }
      }
    }
    .nessiePageMargin()
    NessieSection {
      NessieChoiceRow(adminPortraitName("custom"), isSelected: active == "custom") {
        if editable { customOpen = true }
      }
    }
    if active == "custom" { customStyle(setting, editable: editable) }
    follow(setting, organisation: organisationStyle)
  }

  @ViewBuilder private func heading(_ setting: ChatValue, locked: Bool) -> some View {
    let team = session.viewer.teamName
    if teamScope == "organization" {
      NessieSection {
        NessieListRow(
          adminText("settings.portraits.organisationOnlyTitle"),
          subtitle: adminText("settings.portraits.organisationDescription"))
      }
    } else {
      NessieSection {
        NessieListRow(
          adminText("settings.portraits.teamTitle", ["team": team]),
          subtitle: locked
            ? adminText("settings.portraits.teamLocked")
            : setting["setAtScope"].text != "team"
              ? adminText("settings.portraits.teamInherits", ["team": team])
              : adminText("settings.portraits.teamDescription", ["team": team]),
          subtitleLines: 6)
      }
    }
    if !canManage { AdminPersonalHint(text: adminText("settings.portraits.readerOnly")) }
    if locked { AdminPersonalHint(text: adminText("settings.portraits.lockedAbove", ["team": team])) }
  }

  @ViewBuilder private func customStyle(_ setting: ChatValue, editable: Bool) -> some View {
    let stored = setting["value"]["custom"].text
    if editable {
      NessieFormField(
        adminText("settings.portraits.customLabel"), help: adminText("settings.portraits.customHelp")
      ) {
        NessieTextArea(
          adminText("settings.portraits.customPlaceholder"),
          text: Binding(get: { draft ?? stored }, set: { draft = String($0.prefix(adminPortraitLimit)) }))
      }
      .nessiePageMargin()
      NessieButtonRow {
        NessieButton(
          adminText("common.save"), variant: .primary, isLoading: runner.isBusy
        ) {
          let text = (draft ?? stored).trimmingCharacters(in: .whitespacesAndNewlines)
          if !text.isEmpty {
            write(teamScope, locked: setting["lockedHere"].yes, value: styleValue("custom", custom: text))
          }
        }
      }
      .nessiePageMargin()
    } else if !stored.isEmpty {
      NessieSection {
        NessieListRow(adminText("settings.portraits.customLabel"), subtitle: stored, subtitleLines: 8)
      }
    }
  }

  @ViewBuilder private func follow(_ setting: ChatValue, organisation: ChatValue) -> some View {
    let preset = organisation["setAtScope"].text == "organization" ? organisation["value"]["preset"].text : ""
    if canManage && teamScope == "team" && setting["setAtScope"].text == "team" && !preset.isEmpty {
      NessieButtonRow {
        NessieLink(
          adminText("settings.portraits.followOrganisation", ["style": adminPortraitName(preset)])
        ) {
          customOpen = false
          draft = nil
          write("team", locked: setting["lockedHere"].yes, value: NSNull())
        }
      }
      .nessiePageMargin()
    }
  }

  private func organisation(_ setting: ChatValue) -> some View {
    let own = setting["setAtScope"].text == "organization" ? setting["value"]["preset"].text : ""
    let locked = setting["lockedHere"].yes
    let kept: Any = own.isEmpty
      ? NSNull() : styleValue(own, custom: setting["value"]["custom"].text)
    var options = [NessieOption("none", adminText("settings.portraits.organisation.none"))]
    options += adminPortraitPresets.map { NessieOption($0, adminPortraitName($0)) }
    if own == "custom" { options.append(NessieOption("custom", adminPortraitName("custom"))) }
    return VStack(alignment: .leading, spacing: NessieSpace.s12) {
      NessieSectionHeader(adminText("settings.portraits.organisation.title"))
      AdminPersonalHint(text: adminText("settings.portraits.organisation.description"))
      NessieFormField(adminText("settings.portraits.organisation.style")) {
        NessieSelect(
          adminText("settings.portraits.organisation.style"),
          selection: Binding<String>(get: { own.isEmpty ? "none" : own }, set: { next in
            if next == "custom" { return }
            write("organization", locked: locked, value: next == "none" ? NSNull() : styleValue(next))
          }),
          options: options)
      }
      .nessiePageMargin()
      NessieSection {
        NessieSwitchRow(
          adminText("settings.portraits.organisation.lock"),
          detail: adminText("settings.portraits.organisation.lockDescription"),
          isOn: Binding(get: { locked }, set: { write("organization", locked: $0, value: kept) }),
          isBusy: runner.isBusy)
      }
    }
  }

  @ViewBuilder private func redraw(_ summary: ChatValue) -> some View {
    let free = summary["free"].count
    let billed = summary["billed"].count
    let uploaded = summary["uploaded"].count
    let count = free + billed
    if count > 0 || started {
      NessieSectionHeader(adminText("settings.portraits.redraw.title"))
      if started {
        AdminPersonalHint(text: startedText(count))
      } else {
        AdminPersonalHint(text: outdatedText(count))
        if free > 0 { AdminPersonalHint(text: freeText(free)) }
        if billed > 0 { AdminPersonalHint(text: billedText(billed)) }
        if uploaded > 0 { AdminPersonalHint(text: uploadedText(uploaded)) }
        NessieButtonRow {
          NessieButton(actionText(count), isLoading: runner.busy == "redraw") { startRedraw() }
        }
        .nessiePageMargin()
      }
    }
  }

  private func startRedraw() {
    runner.run("redraw", failure: adminText("settings.portraits.redraw.failed")) {
      try await session.post(adminRedrawPath)
      started = true
    }
  }
}

private func startedText(_ count: Int) -> String {
  let values = ["count": String(count)]
  return count == 1
    ? adminText("settings.portraits.redraw.started_one", values)
    : adminText("settings.portraits.redraw.started_other", values)
}

private func outdatedText(_ count: Int) -> String {
  let values = ["count": String(count)]
  return count == 1
    ? adminText("settings.portraits.redraw.outdated_one", values)
    : adminText("settings.portraits.redraw.outdated_other", values)
}

private func freeText(_ count: Int) -> String {
  let values = ["count": String(count)]
  return count == 1
    ? adminText("settings.portraits.redraw.free_one", values)
    : adminText("settings.portraits.redraw.free_other", values)
}

private func billedText(_ count: Int) -> String {
  let values = ["count": String(count)]
  return count == 1
    ? adminText("settings.portraits.redraw.billed_one", values)
    : adminText("settings.portraits.redraw.billed_other", values)
}

private func uploadedText(_ count: Int) -> String {
  let values = ["count": String(count)]
  return count == 1
    ? adminText("settings.portraits.redraw.uploaded_one", values)
    : adminText("settings.portraits.redraw.uploaded_other", values)
}

private func actionText(_ count: Int) -> String {
  let values = ["count": String(count)]
  return count == 1
    ? adminText("settings.portraits.redraw.action_one", values)
    : adminText("settings.portraits.redraw.action_other", values)
}
