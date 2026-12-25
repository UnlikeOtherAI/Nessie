import NessieFamilyUI
import NessieUI
import SwiftUI

/// What the Me page reads once: the account, and the person's own settings.
struct FamilyMe {
  let account: ChatValue
  let viewer: FamilyViewer
  var settings: [String: ChatValue]
  /// As the whole family sees it, chosen or not.
  var colour: FamPersonColour

  static let keys = ["person.colour", "person.formOfAddress", "calendar.teamVisibility", "person.firstRun"]

  var userID: String { account["user"].id }
  var name: String { account["user"]["displayName"].text }
  /// The two languages the family speaks; anything else reads as English.
  var language: String { account["user"]["preferences"]["language"].text == "cs" ? "cs" : "en-GB" }
  var families: [ChatValue] { account["uoaTeams"].items.filter { $0["interface"].text == "family" } }
}

/// `/family/me` — how a person appears to the family and is spoken to: their picture, colour,
/// what helpers call them and their language; their own email and calendar; and their account.
/// Everyone has it, children included, and it only ever changes the signed-in person's own.
struct FamilyMePage: View {
  let api: ChatAPI
  let navigate: (String) -> Void
  let signOut: () -> Void
  /// Something the whole app draws from changed (the language): the session reads the account again.
  let accountChanged: () -> Void
  /// Another of the person's families was picked, by its team.
  let chooseFamily: (String) -> Void

  @State private var phase: NessieLoadPhase<FamilyMe> = .loading
  @State private var revision = 0
  @State private var address = ""
  @State private var addressState: NessieSaveState = .idle
  @State private var refusal: String?
  @State private var leaving = false

  var body: some View {
    FamilyScreen(
      familyText("me.title"), note: familyText("me.subtitle"), spacing: FamSpace.pad, onRefresh: { await load() },
      content: {
      switch phase {
      case .loaded(let mine):
        if let refusal { FamilyRefusal(refusal).nessiePageMargin() }
        FamilyMePicture(api: api, userID: mine.userID, name: mine.name, colour: mine.colour)
        colour(mine).padding(.top, FamSpace.inner).nessiePageMargin()
        addressSection
        language(mine)
        if !mine.viewer.supervised {
          FamilyMeConnections(
            api: api, visibility: mine.settings["calendar.teamVisibility"]?.text ?? "",
            save: { await write("calendar.teamVisibility", $0, failed: "me.sharing.saveFailed") })
        }
        setup(mine)
        account(mine)
      default:
        FamilyLoad(phase: phase, rows: 6, retry: { revision += 1 }, content: { _ in EmptyView() }).nessiePageMargin()
      }
    })
    .nessieConfirm(
      familyText("me.account.signOut"), isPresented: $leaving, confirmTitle: familyText("me.account.signOut"),
      cancelTitle: familyText("parents.invite.cancel"), destructive: false
    ) { signOut() }
    .task(id: revision) { await load() }
    // A pause in typing saves what helpers call the person; nothing else is needed.
    .task(id: address) { await saveAddress() }
    .accessibilityElement(children: .contain)
    .accessibilityIdentifier("family.me")
  }

  private func colour(_ mine: FamilyMe) -> some View {
    FamSection(familyText("me.colour.title")) {
      Text(familyText("me.colour.hint")).famText(.note, \.inkMuted).fixedSize(horizontal: false, vertical: true)
      FamColourChoice(
        chosen: FamPersonColour(rawValue: mine.settings["person.colour"]?.text ?? ""),
        name: { familyText("me.colour.names." + $0.rawValue) },
        choose: { chosen in
          Task {
            await write("person.colour", chosen.rawValue, failed: "me.colour.saveFailed")
            await readColour()
          }
        })
    }
    .accessibilityElement(children: .contain)
    .accessibilityIdentifier("family.me.colour")
  }

  private var addressSection: some View {
    NessieSection(familyText("me.address.title")) {
      VStack(alignment: .leading, spacing: NessieSpace.s12) {
        NessieFormField(familyText("me.address.label"), help: familyText("me.address.hint")) {
          NessieTextField(familyText("me.address.placeholder"), text: $address, hasError: addressState == .failed)
        }
        if addressState == .saved { Text(familyText("me.address.saved")).nessieText(.footnote, .inkMuted) }
      }
      .familyCardBlock()
      if addressState == .failed { FamilyRefusalLine(text: familyText("me.address.saveFailed"), inCard: true) }
    }
  }

  private func language(_ mine: FamilyMe) -> some View {
    NessieSection(familyText("me.language.title")) {
      NessieSegmentedControl(
        familyText("me.language.title"),
        selection: Binding(get: { mine.language }, set: { speak($0) }),
        options: [NessieOption("en-GB", "English"), NessieOption("cs", "Čeština")]
      )
      .familyCardBlock()
    }
  }

  /// "Setting up": the way back into the first steps, finished or not.
  private func setup(_ mine: FamilyMe) -> some View {
    let finished = FamilySetup.finished(mine.settings["person.firstRun"] ?? .null, viewer: mine.viewer)
    return NessieSection(familyText("setup.me.title")) {
      NessieListRow(
        familyText(finished ? "setup.me.again" : "setup.me.finish"),
        subtitle: familyText(finished ? "setup.me.finished" : "setup.me.unfinished"),
        leading: .icon(.checklist, tone: finished ? .neutral : .accent), accessory: .chevron
      ) { navigate(FamilyRoute.setup) }
    }
  }

  private func account(_ mine: FamilyMe) -> some View {
    NessieSection(familyText("me.account.title")) {
      if mine.families.count > 1 {
        ForEach(mine.families, id: \.["teamId"].text) { family in
          let here = family["teamId"].text == api.teamID || family["active"].yes
          NessieListRow(
            family["label"].text, leading: .icon(.home, tone: here ? .accent : .neutral),
            accessory: here ? .check : .none, isSelected: here
          ) { if !here { chooseFamily(family["teamId"].text) } }
        }
      }
      if mine.viewer.presentation != .young {
        NessieListRow(
          familyText("shell.sections.help"), leading: .icon(.circleHelp, tone: .neutral), accessory: .chevron
        ) { navigate(FamilyRoute.help) }
      }
      NessieListRow(familyText("me.account.signOut"), leading: .icon(.signOut, tone: .neutral)) { leaving = true }
    }
    .accessibilityElement(children: .contain)
    .accessibilityIdentifier("family.me.account")
  }

  /// The language is the account's: saved there, then the whole app is drawn in it.
  private func speak(_ language: String) {
    guard case .loaded(let mine) = phase, mine.language != language else { return }
    Task { @MainActor in
      refusal = nil
      let saved = (try? await api.get("/api/auth/me/preferences", "PATCH", ["language": language])) != nil
      guard api.isActive else { return }
      if saved {
        accountChanged()
        revision += 1
      } else {
        refusal = familyText("me.loadFailed")
      }
    }
  }

  /// One of the person's own settings, saved as it is chosen; a refusal puts the page back.
  @MainActor private func write(_ key: String, _ value: String, failed: String) async {
    guard case .loaded(var mine) = phase else { return }
    let before = mine.settings[key]
    mine.settings[key] = .string(value)
    phase = .loaded(mine)
    refusal = nil
    let saved = (try? await FamilySettings.write(api, key, value)) != nil
    guard api.isActive, !saved, case .loaded(var now) = phase else { return }
    now.settings[key] = before
    phase = .loaded(now)
    refusal = familyText(failed)
  }

  @MainActor private func readColour() async {
    let users = (try? await api.get("/api/v1/tasks/assignees").items) ?? []
    guard api.isActive, !users.isEmpty, case .loaded(var mine) = phase else { return }
    mine.colour = FamilyColours.of(users)[mine.userID] ?? .family
    phase = .loaded(mine)
  }

  @MainActor private func saveAddress() async {
    guard case .loaded(let mine) = phase else { return }
    let wanted = address.trimmingCharacters(in: .whitespacesAndNewlines)
    guard wanted != (mine.settings["person.formOfAddress"]?.text ?? "") else { return }
    try? await Task.sleep(for: .milliseconds(900))
    guard !Task.isCancelled else { return }
    guard wanted.count <= 60, !wanted.contains(where: \.isNewline) else {
      addressState = .failed
      return
    }
    addressState = .saving
    let value: Any = wanted.isEmpty ? NSNull() : wanted
    let saved = (try? await FamilySettings.write(api, "person.formOfAddress", value)) != nil
    guard api.isActive, !Task.isCancelled, case .loaded(var now) = phase else { return }
    if saved {
      now.settings["person.formOfAddress"] = wanted.isEmpty ? .null : .string(wanted)
      phase = .loaded(now)
    }
    addressState = saved ? .saved : .failed
  }

  @MainActor private func load() async {
    do {
      async let kept = try? FamilySettings.read(api, FamilyMe.keys)
      async let users = try? api.get("/api/v1/tasks/assignees")
      let account = try await api.get("/api/auth/me")
      let settings = await kept ?? [:]
      let colours = FamilyColours.of(await users?.items ?? [])
      guard !Task.isCancelled, api.isActive else { return }
      let team = api.teams.first { $0.id == api.teamID }?.label ?? ""
      let first: Bool
      if case .loaded = phase { first = false } else { first = true }
      phase = .loaded(FamilyMe(
        account: account, viewer: FamilyViewer(account: account, teamID: api.teamID, teamName: team),
        settings: settings, colour: colours[account["user"].id] ?? .family))
      if first { address = settings["person.formOfAddress"]?.text ?? "" }
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      if case .loaded = phase { return }
      phase = .failed(familyText("me.loadFailed"))
    }
  }
}

/// `/family/help` — how Nessie Family works. Each chapter is a page of the family's website,
/// opened in the phone's browser: the app shows none of it itself. A person is listed the
/// chapters about what they can open.
struct FamilyHelpPage: View {
  @Environment(\.openURL) private var openURL
  let api: ChatAPI

  @State private var chapters: [FamilyHelp.Chapter] = []

  var body: some View {
    FamilyScreen(familyText("help.title"), note: familyText("help.subtitle")) {
      FamRows {
        ForEach(chapters) { chapter in
          FamRow(
            familyText("help.chapters." + chapter.key + ".title"),
            line: familyText("help.chapters." + chapter.key + ".line"), lines: 3,
            action: {
              if let page = FamilyHelp.page(chapter, language: chatLocale().identifier) { openURL(page) }
            },
            mark: { EmptyView() }, trailing: { NessieIcon(.externalLink, size: .sm, role: .inkSubtle) })
        }
      }
      .nessiePageMargin()
      .accessibilityElement(children: .contain)
      .accessibilityIdentifier("family.help")
      Text(familyText("help.opensSite")).famText(.note, \.inkMuted).nessiePageMargin()
    }
    .task {
      guard let viewer = try? await FamilyViewer.load(api) else { return }
      let keeps = await FamilySafeAccess.keeps(api, viewer: viewer)
      guard !Task.isCancelled, api.isActive else { return }
      chapters = FamilyHelp.shown(to: viewer, menu: FamilyMenu.of(viewer, keepsSafe: keeps))
    }
  }
}
