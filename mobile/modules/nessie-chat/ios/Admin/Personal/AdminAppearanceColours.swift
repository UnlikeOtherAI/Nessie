import NessieUI
import SwiftUI
import UniformTypeIdentifiers

private let adminThemesPath = "/api/v1/identity/themes"
private let adminThemeArchiveLimit = 128 * 1024
private let adminBuiltInThemes = [
  "nessie", "daylight", "midnight", "forest", "nebula", "blckwhte", "ocean", "sunset", "rose", "graphite",
  "sandstone", "contrast", "system",
]
private let adminThemeSwatches: [String: [String]] = [
  "blckwhte": ["#f8f8f9", "#050505", "#ffffff"], "contrast": ["#000000", "#facc15", "#ffffff"],
  "daylight": ["#eef2f7", "#2563eb", "#111827"], "forest": ["#0a160f", "#047857", "#e5eee8"],
  "graphite": ["#101113", "#64748b", "#e5e7eb"], "midnight": ["#0f172a", "#2563eb", "#e5e7eb"],
  "nebula": ["#3d123e", "#853a8c", "#1f1e1f"], "nessie": ["#0b172a", "#1f6feb", "#ffffff"],
  "ocean": ["#07151c", "#0e7490", "#e4eef3"], "rose": ["#150b11", "#e11d48", "#f2e4ea"],
  "sandstone": ["#f1e9dc", "#b45309", "#2b2018"], "sunset": ["#160d0a", "#c2410c", "#f2e7df"],
  "system": ["#eef2f7", "#7c3aed", "#111827"],
]

private struct AdminThemeChoice: Identifiable, Hashable {
  let id: String
  let name: String
  let colours: [String]
}

/// The colour choices, the team or organisation default, and uploaded themes.
struct AdminAppearanceColours: View {
  let session: AdminSession
  @ObservedObject var parent: AdminPersonalRunner
  @StateObject var runner = AdminPersonalRunner()
  @State var pictures: [String: UIImage] = [:]
  @State var requestedScope = "team"
  @State var uploading = false
  @State var doomed: ChatValue?

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      AdminPersonalLoad(key: "themes-\(runner.version)-\(parent.version)", load: read) { data in
        content(data["settings"], preference: data["me"]["user"]["preferences"]["theme"].text)
      }
      AdminPersonalProblem(message: runner.error)
    }
    .nessieSheet(adminText("settings.appearance.custom.upload"), isPresented: $uploading, size: .large) {
      AdminAppearanceUpload(session: session) {
        uploading = false
        runner.refresh()
      }
    }
    .nessieConfirm(
      adminText("settings.appearance.custom.deleteTitle", ["name": doomed?["manifest"]["name"].text ?? ""]),
      isPresented: Binding(get: { doomed != nil }, set: { if !$0 { doomed = nil } }),
      message: adminText("settings.appearance.custom.deleteConsequence"),
      confirmTitle: adminText("settings.appearance.custom.delete"),
      cancelTitle: adminText("settings.common.cancel")
    ) { remove() }
  }

  private func read() async throws -> ChatValue {
    let settings = try await session.get(adminThemesPath)
    let me = try await session.get("/api/auth/me")
    return .object(["settings": settings, "me": me])
  }

  private func colour(_ value: ChatValue) -> String {
    value.text.isEmpty ? value["hex"].text : value.text
  }

  private func custom(_ theme: ChatValue) -> AdminThemeChoice {
    let manifest = theme["manifest"]
    let source = manifest["navigation"] == .null ? manifest : manifest["navigation"]
    let colours = ["rail", "accent", "tx"].map { colour(source["colors"][$0]) }
    return AdminThemeChoice(id: "custom:" + theme.id, name: manifest["name"].text, colours: colours)
  }

  private func builtIn(_ id: String) -> AdminThemeChoice {
    AdminThemeChoice(
      id: id, name: adminText("settings.appearance.themes." + id + ".label"),
      colours: adminThemeSwatches[id] ?? [])
  }

  private var organisationName: String {
    session.viewer.organizationName.isEmpty
      ? adminText("settings.appearance.theme.organisation") : session.viewer.organizationName
  }

  private func themes(_ settings: ChatValue, preference: String) -> [AdminThemeChoice] {
    var list = settings["themes"].items.map { custom($0) }
    let used = [preference, settings["effectiveDefault"].text, settings["organizationDefault"].text]
    if used.contains("organization") {
      list.append(AdminThemeChoice(id: "organization", name: organisationName, colours: []))
    }
    list += adminBuiltInThemes.map { builtIn($0) }
    return list
  }

  @ViewBuilder private func content(_ settings: ChatValue, preference: String) -> some View {
    let list = themes(settings, preference: preference)
    let fallback = settings["effectiveDefault"].text.isEmpty ? "nessie" : settings["effectiveDefault"].text
    let teamDefault = AdminThemeChoice(
      id: "team-default", name: adminText("settings.appearance.custom.useDefault"),
      colours: list.first { $0.id == fallback }?.colours ?? [])
    let chosen = preference.isEmpty ? "team-default" : preference
    NessieSectionHeader(adminText("settings.appearance.theme.choose"))
    AdminPersonalHint(text: adminText("settings.appearance.theme.chooseDescription"))
    grid([teamDefault] + list, chosen: chosen)
    let manageTeam = settings["canManageTeam"].yes
    let manageOrganisation = settings["canManageOrganization"].yes
    if manageTeam || manageOrganisation {
      NessieButtonRow {
        NessieButton(adminText("settings.appearance.custom.upload"), icon: .fileImport) { uploading = true }
      }
      .nessiePageMargin()
      defaults(settings, list: list, both: manageTeam && manageOrganisation, team: manageTeam)
      custom(settings, manageTeam: manageTeam, manageOrganisation: manageOrganisation)
      if manageOrganisation { organisationLink(configured: list.contains { $0.id == "organization" }) }
    }
  }

  private func grid(_ choices: [AdminThemeChoice], chosen: String) -> some View {
    NessiePictureGrid {
      ForEach(choices) { choice in
        NessiePictureTile(
          choice.name, picture: pictures[choice.colours.joined()].map { .ready(Image(uiImage: $0)) } ?? .loading,
          isSelected: choice.id == chosen
        ) { pick(choice.id) }
      }
    }
    .nessiePageMargin()
    .task(id: choices) { await paint(choices) }
  }

  private func paint(_ choices: [AdminThemeChoice]) async {
    for choice in choices where pictures[choice.colours.joined()] == nil {
      var layers: [AdminDrawing.Layer] = []
      let width = 160.0 / Double(max(1, choice.colours.count))
      for (index, value) in choice.colours.enumerated() {
        layers.append(.init(
          x: Double(index) * width, y: 0, width: width, height: 160, fill: value, image: nil))
      }
      let picture = await AdminDrawing(size: 160, layers: layers).painted()
      if let picture { pictures[choice.colours.joined()] = picture }
    }
  }

  private func pick(_ id: String) {
    runner.run("theme", failure: adminText("settings.appearance.custom.failed")) {
      try await session.patch("/api/auth/me/preferences", ["theme": id])
      session.refreshSession()
    }
  }

  private func defaults(_ settings: ChatValue, list: [AdminThemeChoice], both: Bool, team: Bool) -> some View {
    let scope = both ? requestedScope : (team ? "team" : "organization")
    let current = scope == "team" ? settings["teamDefault"].text : settings["organizationDefault"].text
    let allowed = list.filter { choice in
      scope == "team" || !settings["themes"].items.contains {
        "custom:" + $0.id == choice.id && $0["scope"].text == "team"
      }
    }
    var options = [NessieOption(
      "auto",
      scope == "team"
        ? adminText("settings.appearance.custom.inherit") : adminText("settings.appearance.custom.builtInDefault"))]
    options += allowed.map { NessieOption($0.id, $0.name) }
    return VStack(alignment: .leading, spacing: NessieSpace.s12) {
      if both {
        NessieSegmentedControl(
          adminText("settings.appearance.custom.defaultFor"), selection: $requestedScope,
          options: [
            NessieOption("team", adminText("settings.appearance.custom.thisTeam")),
            NessieOption("organization", adminText("settings.appearance.custom.organization")),
          ])
          .nessiePageMargin()
      }
      NessieFormField(adminText("settings.appearance.theme.defaultTheme")) {
        NessieSelect(
          adminText("settings.appearance.theme.defaultTheme"),
          selection: Binding<String>(get: { current.isEmpty ? "auto" : current }, set: {
            setDefault($0, scope: scope)
          }),
          options: options)
      }
      .nessiePageMargin()
    }
  }

  private func setDefault(_ value: String, scope: String) {
    runner.run("default", failure: adminText("settings.appearance.custom.failed")) {
      try await session.put(
        adminThemesPath + "/default",
        ["scope": scope, "value": adminPersonalValue(value == "auto" ? nil : value)])
    }
  }

  @ViewBuilder private func custom(_ settings: ChatValue, manageTeam: Bool, manageOrganisation: Bool) -> some View {
    let removable = settings["themes"].items.filter {
      $0["scope"].text == "team" ? manageTeam : manageOrganisation
    }
    if !removable.isEmpty {
      NessieSection {
        ForEach(removable, id: \.id) { theme in
          NessieListRow(
            adminText("settings.appearance.custom.deleteLabel", ["name": theme["manifest"]["name"].text]),
            subtitle: scopeName(theme["scope"].text),
            meta: settings["effectiveDefault"].text == "custom:" + theme.id
              ? adminText("settings.appearance.default") : nil,
            destructive: true
          ) { doomed = theme }
        }
      }
    }
  }

  private func scopeName(_ scope: String) -> String {
    scope == "organization"
      ? adminText("settings.appearance.custom.organization") : adminText("settings.appearance.custom.thisTeam")
  }

  private func organisationLink(configured: Bool) -> some View {
    NessieSection {
      NessieListRow(
        configured
          ? adminText("settings.appearance.editOrganisationTheme")
          : adminText("settings.appearance.setupOrganisationTheme"),
        accessory: .chevron
      ) { session.open("/admin/organisation?tab=appearance") }
    }
  }

  private func remove() {
    guard let theme = doomed else { return }
    runner.run("delete", failure: adminText("settings.appearance.custom.failed")) {
      try await session.delete(
        adminThemesPath + "/" + adminSegment(theme.id) + "?scope=" + adminQuery(theme["scope"].text))
    }
  }
}

/// Upload a theme archive: the server reads it first, then it is saved for the team or the organisation.
struct AdminAppearanceUpload: View {
  let session: AdminSession
  let onDone: () -> Void
  @StateObject var runner = AdminPersonalRunner()
  @State var choosing = false
  @State var archive = ""
  @State var name = ""
  @State var scope = "team"
  @State var makeDefault = false
  @State var canTeam = false
  @State var canOrganisation = false

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      AdminPersonalHint(text: adminText("settings.appearance.custom.tooLarge"))
      NessieButtonRow {
        NessieButton(
          adminText("settings.appearance.custom.zip"), icon: .fileImport, isLoading: runner.busy == "read"
        ) { choosing = true }
      }
      .nessiePageMargin()
      if !name.isEmpty { details }
      AdminPersonalProblem(message: runner.error)
    }
    .fileImporter(isPresented: $choosing, allowedContentTypes: [.zip]) { result in
      if case .success(let url) = result { read(url) }
    }
    .task { await permissions() }
  }

  private var details: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s12) {
      NessieSection {
        NessieValueRow(adminText("settings.appearance.custom.upload"), value: name)
        NessieSwitchRow(adminText("settings.appearance.custom.makeDefault"), isOn: $makeDefault)
      }
      if canTeam && canOrganisation {
        NessieSegmentedControl(
          adminText("settings.appearance.custom.scope"), selection: $scope,
          options: [
            NessieOption("team", adminText("settings.appearance.custom.thisTeam")),
            NessieOption("organization", adminText("settings.appearance.custom.organization")),
          ])
          .nessiePageMargin()
      }
      NessieButtonRow {
        NessieButton(
          adminText("settings.appearance.custom.submit"), variant: .primary, isLoading: runner.busy == "upload"
        ) { submit() }
      }
      .nessiePageMargin()
    }
  }

  private func permissions() async {
    guard let settings = try? await session.get(adminThemesPath), !Task.isCancelled else { return }
    canTeam = settings["canManageTeam"].yes
    canOrganisation = settings["canManageOrganization"].yes
    if !canTeam { scope = "organization" }
  }

  private func read(_ url: URL) {
    name = ""
    runner.run("read", failure: adminText("settings.appearance.custom.failed"), reload: false) {
      let data = try await AdminFilePicker.read(url, limit: adminThemeArchiveLimit)
      let encoded = data.base64EncodedString()
      let preview = try await session.post(adminThemesPath + "/preview", ["archive": encoded])
      archive = encoded
      name = preview["manifest"]["name"].text
    }
  }

  private func submit() {
    runner.run("upload", failure: adminText("settings.appearance.custom.failed"), reload: false) {
      try await session.post(adminThemesPath, ["archive": archive, "scope": scope, "makeDefault": makeDefault])
      onDone()
    }
  }
}
