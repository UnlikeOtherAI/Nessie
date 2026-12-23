import NessieUI
import SwiftUI

/// A child as their page needs them: who the rules, the hours and the reading are about.
struct FamilyChild: Equatable {
  let userID: String
  let name: String

  func path(_ rest: String) -> String {
    "/api/v1/identity/people/" + ClientsLink.segment(userID) + "/" + rest
  }
}

/// `/family/parents/children/:userId` — one child: their chats with helpers, read only; the
/// house rules; the helpers they may use and when those answer; and the child's own settings.
/// A chat, and what helpers remembered, is a pushed screen of its own.
struct FamilyChildPage: View {
  let api: ChatAPI
  let userID: String
  /// The tab a link asked for (`?tab=rules`).
  let asked: String
  let navigate: (String) -> Void

  enum Tab: String, CaseIterable { case chats, rules, helpers, settings }

  @State private var phase: NessieLoadPhase<FamilyMember?> = .loading
  @State private var chosen: Tab?
  @State private var revision = 0

  private var tab: Tab { chosen ?? Tab(rawValue: asked) ?? .chats }

  var body: some View {
    NessieScreen(surface: .grouped, onRefresh: { await load() }, content: {
      NessieLoadState(phase, skeleton: .detail, retry: { revision += 1 }, content: { member in
        if let member {
          page(member, FamilyChild(userID: member.userID, name: member.name))
        } else {
          NessieEmptyState(familyText("parents.child.missingTitle"), message: familyText("parents.child.missing")) {
            NessieButton(familyText("parents.backToParents")) { navigate(FamilyRoute.parents) }
          }
        }
      })
    })
    .navigationTitle(title)
    .task(id: revision) { await load() }
  }

  private var title: String {
    if case .loaded(let member) = phase, let member { return member.name }
    return familyText("shell.sections.parents")
  }

  @ViewBuilder private func page(_ member: FamilyMember, _ child: FamilyChild) -> some View {
    NessieRowLayout {
      member.avatar
    } content: {
      VStack(alignment: .leading, spacing: NessieSpace.s2) {
        Text(member.name).nessieText(.title, .ink)
        Text(member.age).nessieText(.footnote, .inkMuted)
      }
      .frame(maxWidth: .infinity, alignment: .leading)
    } trailing: {
      EmptyView()
    }
    NessieTabStrip(
      selection: Binding(get: { tab }, set: { chosen = $0 }),
      tabs: Tab.allCases.map { NessieTab($0, familyText("parents.child.tabs." + $0.rawValue)) }
    )
    .accessibilityLabel(familyText("parents.child.tabsLabel", ["name": member.name]))
    switch tab {
    case .chats: FamilyChildChats(api: api, child: child, navigate: navigate)
    case .rules: FamilyChildRules(api: api, child: child)
    case .helpers: FamilyChildHelpers(api: api, child: child)
    case .settings: FamilyChildSettings(api: api, child: child, changed: { revision += 1 })
    }
  }

  @MainActor private func load() async {
    do {
      let roster = try await FamilyRoster.load(api)
      guard !Task.isCancelled, api.isActive else { return }
      phase = .loaded(roster.children.first { $0.userID == userID && !userID.isEmpty })
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      if case .loaded = phase { return }
      phase = .failed(familyText("parents.error"))
    }
  }
}

/// A child's chats with helpers, newest first, and the way to what helpers remembered.
struct FamilyChildChats: View {
  let api: ChatAPI
  let child: FamilyChild
  let navigate: (String) -> Void

  @State private var phase: NessieLoadPhase<ChatValue> = .loading
  @State private var revision = 0

  var body: some View {
    NessieNotice(
      familyText("shell.supervision.reader.readOnly", ["name": child.name]),
      title: familyText("shell.supervision.reader.readOnlyBadge"), tone: .info
    )
    .nessiePageMargin()
    NessieLoadState(phase, skeleton: .list, retry: { revision += 1 }, content: { answer in
      let chats = answer["items"].items.sorted { $0["lastMessageAt"].text > $1["lastMessageAt"].text }
      NessieSection(
        familyText("shell.supervision.reader.conversations"),
        footer: answer["truncated"].yes ? familyText("shell.supervision.reader.truncated") : nil
      ) {
        if chats.isEmpty {
          Text(familyText("shell.supervision.reader.empty", ["name": child.name]))
            .nessieText(.body, .inkMuted).nessiePageMargin()
        }
        ForEach(chats, id: \.id) { chat in
          NessieListRow(
            FamilyChildChats.title(chat), subtitle: FamilyChildChats.line(chat),
            meta: FamilySupervision.when(chat["lastMessageAt"].text),
            leading: .icon(.message, tone: .accent),
            accessory: chat["unchecked"].yes
              ? .pill(familyText("shell.supervision.reader.unchecked"), tone: .warning) : .chevron
          ) { navigate(FamilyRoute.childChat(child.userID, chat["threadId"].text)) }
        }
      }
      .accessibilityElement(children: .contain)
      .accessibilityIdentifier("family.child.chats")
      NessieSection {
        NessieListRow(
          familyText("shell.supervision.reader.memories"),
          subtitle: familyText("shell.supervision.reader.memoriesHint", ["name": child.name]),
          leading: .icon(.sparkles, tone: .accent), accessory: .chevron
        ) { navigate(FamilyRoute.childMemories(child.userID)) }
      }
    })
    .task(id: revision) { await load() }
  }

  /// A chat's own title, or who it is with.
  static func title(_ chat: ChatValue) -> String {
    let title = chat["title"].text.trimmingCharacters(in: .whitespacesAndNewlines)
    if !title.isEmpty { return title }
    let helpers = FamilySupervision.helpers(chat)
    return helpers.isEmpty ? familyText("parents.child.chatTitle") : helpers
  }

  static func line(_ chat: ChatValue) -> String? {
    let helpers = FamilySupervision.helpers(chat)
    guard !helpers.isEmpty else { return nil }
    return familyText(
      chat["kind"].text == "group" ? "shell.supervision.reader.group" : "shell.supervision.reader.withAgents",
      ["agents": helpers])
  }

  @MainActor private func load() async {
    do {
      let answer = try await FamilySupervision.conversations(api, userID: child.userID)
      guard !Task.isCancelled, api.isActive else { return }
      phase = .loaded(answer)
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      if case .loaded = phase { return }
      phase = .failed(familyText("shell.supervision.reader.loadFailed"))
    }
  }
}

/// Whether this person is a child here, with their age, and which alerts this parent gets.
/// Each choice saves as it is made; the server decides who may be a child and says why not.
struct FamilyChildSettings: View {
  let api: ChatAPI
  let child: FamilyChild
  /// The child's standing changed, so the page reads the family again.
  let changed: () -> Void

  private static let ageBands = ["under-6", "6-7", "8-9", "10-12", "13-15", "16-17"]
  private static let kinds = ["safety", "distress", "guidance", "rule_workaround"]
  private static let usual: Set<String> = ["safety", "distress", "guidance"]

  @State private var mark: ChatValue?
  @State private var alerts: Set<String>?
  @State private var failed = false
  @State private var save: NessieSaveState = .idle

  var body: some View {
    if failed { FamilyRefusalLine(text: familyText("shell.supervision.loadFailed")) }
    NessieSection(
      familyText("shell.supervision.title"),
      footer: familyText("shell.supervision.description", ["name": child.name])
    ) {
      NessieSwitchRow(
        familyText("shell.supervision.switch"), icon: .shieldCheck,
        isOn: Binding(get: { mark?["supervised"].yes == true }, set: { write(supervised: $0, ageBand: ageBand) }),
        isBusy: mark == nil && !failed, lockedReason: refusal)
    }
    .accessibilityElement(children: .contain)
    .accessibilityIdentifier("family.child.supervision")
    // A field is not a row: it stands under the card, at the page margin.
    if mark?["supervised"].yes == true, refusal == nil {
      NessieFormField(familyText("shell.supervision.ageBand"), help: familyText("shell.supervision.ageBandHint")) {
        NessieSelect(
          familyText("shell.supervision.ageBandNone"),
          selection: Binding<String?>(get: { ageBand }, set: { write(supervised: true, ageBand: $0) }),
          options: Self.ageBands.map { NessieOption($0, familyText("shell.supervision.ageBands." + $0)) })
      }
      .nessiePageMargin()
    }
    NessieSection(
      familyText("shell.supervision.alertKinds.title"),
      footer: familyText("shell.supervision.alertKinds.description")
    ) {
      ForEach(Self.kinds, id: \.self) { kind in
        // Safety cannot be switched off: its own line says so, shown as the reason it is locked.
        let about = familyText("shell.supervision.alertKinds.kinds." + kind + ".description")
        NessieSwitchRow(
          familyText("shell.supervision.alertKinds.kinds." + kind + ".label"), detail: about,
          isOn: Binding(
            get: { kind == "safety" || (alerts ?? Self.usual).contains(kind) }, set: { choose(kind, $0) }),
          isBusy: alerts == nil && !failed, lockedReason: kind == "safety" ? about : nil)
      }
    }
    .accessibilityElement(children: .contain)
    .accessibilityIdentifier("family.child.alerts")
    NessieSaveStatus(save).nessiePageMargin()
      .task { await load() }
  }

  private var ageBand: String? {
    let band = mark?["ageBand"].text ?? ""
    return band.isEmpty ? nil : band
  }

  private var refusal: String? {
    let code = mark?["refusal"].text ?? ""
    return code.isEmpty ? nil : familyText("shell.supervision.refusal." + code, ["name": child.name])
  }

  private func write(supervised: Bool, ageBand: String?) {
    Task { @MainActor in
      save = .saving
      let body: [String: Any] = ["supervised": supervised, "ageBand": (supervised ? ageBand : nil).orNull]
      let saved = try? await api.get(child.path("supervision"), "PUT", body)
      guard api.isActive else { return }
      if let saved {
        mark = saved
        save = .saved
        if !supervised { changed() }
      } else {
        save = .failed
      }
    }
  }

  private func choose(_ kind: String, _ isOn: Bool) {
    guard kind != "safety" else { return }
    var next = alerts ?? Self.usual
    if isOn { next.insert(kind) } else { next.remove(kind) }
    next.insert("safety")
    let before = alerts
    alerts = next
    Task { @MainActor in
      save = .saving
      let kinds = Self.kinds.filter(next.contains)
      let done = (try? await api.get("/api/auth/me/preferences", "PATCH", ["supervisorAlertKinds": kinds])) != nil
      guard api.isActive else { return }
      if !done { alerts = before }
      save = done ? .saved : .failed
    }
  }

  @MainActor private func load() async {
    async let own = try? api.get("/api/auth/me")
    let read = try? await api.get(child.path("supervision"))
    let account = await own
    guard !Task.isCancelled, api.isActive else { return }
    mark = read
    failed = read == nil
    let kept = account?["user"]["preferences"]["supervisorAlertKinds"]
    alerts = kept.map { $0.isNull ? Self.usual : Set($0.items.map(\.text)).union(["safety"]) } ?? Self.usual
  }
}
