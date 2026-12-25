import SwiftUI

struct SettingsTranslation: View {
  let api: ChatAPI
  @Environment(\.locale) private var locale
  @StateObject private var personal = SettingsRequest()
  @StateObject private var team = SettingsRequest()
  @State private var preferences = ChatValue.null
  @State private var settings = ChatValue.null
  @State private var refusedPreference: [String: Any]?
  @State private var refusedTeam: [String: Any]?
  @State private var savedPersonal = false
  @State private var savedTeam = false
  private let path = "/api/v1/comms/translation/settings"
  private let choices = "ar bn cs da de el en en-GB en-US es fi fr he hi hu id it ja ko ms nl no pl pt pt-BR ro ru sk sv th tr uk ur vi zh zh-CN zh-TW".components(separatedBy: " ")
  private var languages: [String] { preferences["clientsSpokenLanguages"].items.map(\.text) }
  private var target: String {
    [preferences["clientsTranslationLanguage"].text, preferences["language"].text, "en"].first { !$0.isEmpty } ?? "en"
  }
  private var tier: String { settings["modelTier"].text }
  private func name(_ code: String) -> String { locale.localizedString(forIdentifier: code) ?? code }
  private func t(_ key: String) -> String { settingsText("comms.translation." + key) }
  var body: some View {
    ThemedForm {
      Section(t("yourLanguages")) {
        if preferences != .null {
          Text(t("spokenLanguages")).font(.subheadline)
          ForEach(languages, id: \.self) { code in
            Button {
              update(["clientsSpokenLanguages": languages.filter { $0 != code }])
            } label: { Label(name(code), systemImage: "minus.circle") }
            .accessibilityLabel(t("removeLanguage").replacingOccurrences(of: "{{language}}", with: name(code)))
          }
          Menu(t("addLanguage")) {
            ForEach(choices.filter { !languages.contains($0) }.sorted { name($0) < name($1) }, id: \.self) { code in
              Button(name(code)) { update(["clientsSpokenLanguages": languages + [code]]) }
            }
          }
          Picker(t("readMessagesIn"), selection: Binding(get: { target }, set: { update(["clientsTranslationLanguage": $0]) })) {
            ForEach(Set(languages + [target]).sorted { name($0) < name($1) }, id: \.self) { Text(name($0)).tag($0) }
          }
          Picker(t("defaultMode"), selection: Binding(get: {
            preferences["clientsTranslationMode"] == .null ? "on_request" : preferences["clientsTranslationMode"].text
          }, set: { update(["clientsTranslationMode": $0]) })) {
            Text(t("modeOff")).tag("off")
            Text(t("modeOnRequest")).tag("on_request")
            Text(t("modeAutomatic")).tag("automatic")
          }
        }
        SettingsStatus(request: personal) {
          if let refusedPreference { update(refusedPreference) } else { Task { await loadPersonal() } }
        }
        if savedPersonal && !personal.pending && personal.problem.isEmpty { Text(settingsText("common.autosave.saved")).font(.footnote) }
      }.disabled(personal.pending)
      if settings["canManage"].yes {
        Section(t("thisTeam")) {
          ClientsOptimisticToggle(title: t("aiTranslation"), value: settings["enabled"].yes,
            refused: team.problem.isEmpty ? nil : team.problem, change: { saveTeam(enabled: $0, level: tier) })
            .disabled(tier.isEmpty)
          if tier.isEmpty { Text(t("chooseLevelFirst")) }
          let offers = settings["availableTiers"].items
          Picker(t("level"), selection: Binding(get: { tier }, set: { saveTeam(enabled: settings["enabled"].yes, level: $0) })) {
            if tier.isEmpty { Text(t("chooseLevel")).tag("") }
            else if !offers.contains(where: { $0["tier"].text == tier }) { Text(tierName(tier)).tag(tier) }
            ForEach(offers, id: \.self) { offer in
              Text([tierName(offer["tier"].text), offer["displayName"].text, offer["providerDisplayName"].text].joined(separator: " · "))
                .tag(offer["tier"].text)
            }
          }.disabled(offers.isEmpty)
          if offers.isEmpty { Text(t("noLevels")) }
        }.disabled(team.pending)
      }
      SettingsStatus(request: team) {
        if let refusedTeam { writeTeam(refusedTeam) } else { Task { await loadTeam() } }
      }
      if savedTeam && !team.pending && team.problem.isEmpty { Text(settingsText("common.autosave.saved")).font(.footnote) }
    }.navigationTitle(t("settingsTitle"))
      .task { await loadPersonal() }.task { await loadTeam() }
  }
  private func tierName(_ tier: String) -> String { settingsText("modelTiers.tiers." + tier + ".name") }
  private func loadPersonal() async {
    await personal.run { preferences = try await api.get("/api/auth/me")["user"]["preferences"]
      if preferences == .null { preferences = .object([:]) }
    }
  }
  private func loadTeam() async { await team.run { settings = try await api.get(path) } }
  private func update(_ body: [String: Any]) {
    Task { await personal.run {
      refusedPreference = body
      preferences = try await api.get("/api/auth/me/preferences", "PATCH", body)["user"]["preferences"]
      refusedPreference = nil
      savedPersonal = true
    } }
  }
  private func saveTeam(enabled: Bool, level: String) {
    guard settings["canManage"].yes, !level.isEmpty else { return }
    writeTeam(["expectedRevision": settings["revision"].count, "enabled": enabled, "modelTier": level])
  }
  private func writeTeam(_ body: [String: Any]) {
    Task { await team.run {
      refusedTeam = body
      do { settings = try await api.get(path, "PATCH", body); refusedTeam = nil; savedTeam = true }
      catch {
        let previous = settings
        settings = .null
        if let latest = try? await api.get(path) {
          settings = latest
          if !latest["canManage"].yes || latest["revision"] != previous["revision"] {
            refusedTeam = nil
            throw ChatFailure(message: t("changedElsewhere"))
          }
        } else { refusedTeam = nil }
        throw error
      }
    } }
  }
}
