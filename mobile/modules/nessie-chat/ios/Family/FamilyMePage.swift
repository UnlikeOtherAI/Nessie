import NessieUI
import SwiftUI

/// `/family/me` — how a person appears to the family and is spoken to, and their own email and
/// calendar (`admin/src/family/me/FamilyMePage.tsx`). Everyone has it, children included.
struct FamilyMePage: View {
  let screen: FamilyScreen

  private struct Loaded {
    let account: ChatValue
    let viewer: FamilyViewer
    var colour: String
    var address: String
    var setupFinished: Bool
  }

  private static let colourKey = "person.colour"
  private static let addressKey = "person.formOfAddress"
  private static let firstRunKey = "person.firstRun"
  private static let colours = ["orange", "blue", "green", "violet", "pink", "sun"]

  @State private var phase: NessieLoadPhase<Loaded> = .loading
  @State private var revision = 0
  @State private var address = ""
  @State private var savingAddress = false
  @State private var addressSaved = false
  @State private var addressFailed = false
  @State private var colourFailed = false
  @State private var confirmingSignOut = false
  @Environment(\.horizontalSizeClass) private var sizeClass

  private var api: ChatAPI { screen.api }

  var body: some View {
    NessieScreen(
      surface: .grouped, width: sizeClass == .regular ? .full : .readable,
      onRefresh: { await load() }, content: {
      NessieLoadState(phase, skeleton: .cards, retry: { revision += 1 }, content: { content($0) })
    })
    .navigationTitle(familyHomeText("me.title"))
    .task(id: revision) { await load() }
    .nessieConfirm(
      L("Sign out of this account?"), isPresented: $confirmingSignOut,
      confirmTitle: familyHomeText("me.account.signOut"), cancelTitle: L("Cancel")
    ) { screen.action("logout", "") }
  }

  @ViewBuilder private func content(_ loaded: Loaded) -> some View {
    Text(familyHomeText("me.subtitle")).nessieText(.label, .inkMuted).nessiePageMargin()
    FamilyColumns(
      left: {
        FamilyMePicture(api: api, account: loaded.account, colour: loaded.colour) {
          revision += 1
          screen.action("picture-replaced", "")
        }
        colourCard(loaded)
      },
      right: {
        addressCard(loaded)
        languageCard
        if !loaded.viewer.supervised { FamilyMeConnections(api: api, revision: revision) }
        setupCard(loaded)
        accountCard(loaded)
      })
  }

  private func colourCard(_ loaded: Loaded) -> some View {
    NessieSection(familyHomeText("me.colour.title"), footer: familyHomeText("me.colour.hint")) {
      ForEach(Self.colours, id: \.self) { colour in
        FamilyColourMarked([colour]) {
          NessieChoiceRow(
            familyHomeText("me.colour.names." + colour), kind: .single, isSelected: loaded.colour == colour
          ) { choose(colour) }
        }
      }
      if colourFailed { FamilyRefusalLine(text: familyHomeText("me.colour.saveFailed")) }
    }
  }

  private func addressCard(_ loaded: Loaded) -> some View {
    NessieSection(familyHomeText("me.address.title"), footer: familyHomeText("me.address.hint")) {
      NessieFormField(familyHomeText("me.address.label")) {
        NessieTextField(familyHomeText("me.address.placeholder"), text: $address)
          .onChange(of: address) { _, value in
            if value.count > 60 { address = String(value.prefix(60)) }
            if value != loaded.address { addressSaved = false }
          }
      }
      .nessiePageMargin()
      NessieButton(
        familyHomeText("me.address.save"), variant: .primary, fullWidth: true, isLoading: savingAddress
      ) { saveAddress() }
      .disabled(savingAddress || address.trimmingCharacters(in: .whitespacesAndNewlines) == loaded.address)
      .nessiePageMargin()
      if addressSaved { NessieNotice(familyHomeText("me.address.saved"), tone: .success).nessiePageMargin() }
      if addressFailed { FamilyRefusalLine(text: familyHomeText("me.address.saveFailed")) }
    }
  }

  /// The two languages the family speaks, each named in itself; any other reads as English.
  private var languageCard: some View {
    let czech = chatLocale().language.languageCode?.identifier == "cs"
    return NessieSection(familyHomeText("me.language.title")) {
      NessieChoiceRow("English", kind: .single, isSelected: !czech) { screen.action("language", "en-GB") }
      NessieChoiceRow("Čeština", kind: .single, isSelected: czech) { screen.action("language", "cs") }
    }
  }

  private func setupCard(_ loaded: Loaded) -> some View {
    NessieSection(familyHomeText("setup.me.title")) {
      NessieListRow(
        familyHomeText(loaded.setupFinished ? "setup.me.finished" : "setup.me.unfinished"), titleLines: 4)
      NessieButton(
        familyHomeText(loaded.setupFinished ? "setup.me.again" : "setup.me.finish"),
        variant: loaded.setupFinished ? .secondary : .primary, fullWidth: true
      ) { screen.navigate(FamilyRoute.setup) }
      .nessiePageMargin()
    }
  }

  /// Switching and signing out are the app's own: this screen only asks for them.
  private func accountCard(_ loaded: Loaded) -> some View {
    let invited = loaded.account["uoaPendingInvites"].items.contains { $0["interface"].text == "family" }
    return NessieSection(familyHomeText("me.account.title")) {
      if api.teams.count > 1 || invited {
        NessieListRow(loaded.viewer.teamName, leading: .icon(.users), accessory: .chevron) {
          screen.action("team-picker", "")
        }
      }
      if loaded.viewer.presentation != .young {
        NessieListRow(familyHomeText("shell.sections.help"), accessory: .chevron) {
          screen.navigate(FamilyRoute.help)
        }
      }
      NessieButton(familyHomeText("me.account.signOut"), variant: .plain, fullWidth: true) {
        confirmingSignOut = true
      }
      .nessiePageMargin()
    }
  }

  @MainActor private func load() async {
    do {
      let account = try await api.get("/api/auth/me", forceNetwork: true)
      let path = "/api/v1/workflows/settings/scoped?keys="
        + [Self.colourKey, Self.addressKey, Self.firstRunKey].joined(separator: ",") + "&scope=user"
      let rows = try await api.get(path, forceNetwork: true)["settings"].items
      let value = { (key: String) in rows.first { $0["key"].text == key }?["value"] ?? .null }
      let team = api.teams.first { $0.id == api.teamID }?.label ?? ""
      guard !Task.isCancelled, api.isActive else { return }
      let next = Loaded(
        account: account, viewer: FamilyViewer(account: account, teamID: api.teamID, teamName: team),
        colour: value(Self.colourKey).text, address: value(Self.addressKey).text,
        setupFinished: FamilyHomeRules.setupFinished(account: account, progress: value(Self.firstRunKey)))
      // What the person is typing stays theirs.
      if case .loaded(let shown) = phase, address != shown.address {} else { address = next.address }
      phase = .loaded(next)
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      if case .loaded = phase, (error as? ChatFailure)?.refusedDefinitively != true { return }
      phase = .failed(familyHomeText("me.loadFailed"))
    }
  }

  private func write(_ key: String, _ value: Any) async throws {
    try await api.get(
      "/api/v1/workflows/settings/scoped/" + key, "PUT", ["locked": false, "scope": "user", "value": value])
  }

  private func choose(_ colour: String) {
    guard case .loaded(var loaded) = phase, loaded.colour != colour else { return }
    let before = loaded.colour
    loaded.colour = colour
    phase = .loaded(loaded)
    colourFailed = false
    Task { @MainActor in
      do {
        try await write(Self.colourKey, colour)
      } catch {
        guard api.isActive, case .loaded(var shown) = phase else { return }
        shown.colour = before
        phase = .loaded(shown)
        colourFailed = true
      }
    }
  }

  private func saveAddress() {
    let next = address.trimmingCharacters(in: .whitespacesAndNewlines)
    savingAddress = true
    addressFailed = false
    Task { @MainActor in
      defer { savingAddress = false }
      do {
        try await write(Self.addressKey, next.isEmpty ? NSNull() : next)
        guard api.isActive, case .loaded(var shown) = phase else { return }
        shown.address = next
        address = next
        phase = .loaded(shown)
        addressSaved = true
      } catch {
        addressFailed = api.isActive
      }
    }
  }
}
