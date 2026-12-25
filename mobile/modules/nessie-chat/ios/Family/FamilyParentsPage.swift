import NessieFamilyUI
import NessieUI
import SwiftUI

/// What a parent may read of a child's chats with helpers (`…/supervision/conversations`).
enum FamilySupervision {
  static func conversations(_ api: ChatAPI, userID: String) async throws -> ChatValue {
    try await api.get(
      "/api/v1/identity/people/" + ClientsLink.segment(userID) + "/supervision/conversations")
  }

  static func newest(_ chats: [ChatValue]) -> ChatValue? {
    chats.max { $0["lastMessageAt"].text < $1["lastMessageAt"].text }
  }

  /// Who a chat is with, as its row says it.
  static func helpers(_ chat: ChatValue) -> String {
    familyList(chat["agents"].items.map { $0["name"].text }.filter { !$0.isEmpty })
  }

  /// "Today, 16:20", "Yesterday", "3 Dec".
  static func when(_ instant: String) -> String {
    guard let moment = FamilyDay.instant(instant) else { return "" }
    return moment.formatted(.relative(presentation: .named).locale(chatLocale()))
  }
}

/// `/family/parents` — a parent's own corner: each child with how their chats with helpers
/// stand, and the ways to the family's people and its plan.
struct FamilyParentsPage: View {
  let api: ChatAPI
  let navigate: (String) -> Void

  private struct Child: Identifiable {
    let member: FamilyMember
    let line: String
    let unchecked: Bool
    var id: String { member.id }
  }

  private struct Loaded {
    let roster: FamilyRoster
    let children: [Child]
  }

  @State private var phase: NessieLoadPhase<Loaded> = .loading
  @State private var revision = 0

  var body: some View {
    FamilyScreen(
      familyText("parents.title"), note: familyText("parents.subtitle"), onRefresh: { await load() },
      content: {
      FamilyLoad(phase: phase, rows: 5, retry: { revision += 1 }, content: { loaded in
        FamSection(familyText("parents.children.title")) {
          if loaded.children.isEmpty { FamQuiet(familyText("parents.children.empty")) }
          FamRows { ForEach(loaded.children) { row($0) } }
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("family.parents.children")
        FamRows {
          FamRow(
            familyText("parents.links.people"),
            line: familyText("parents.links.peopleHint", [
              "adults": familyCount("parents.links.adults", loaded.roster.adults.count),
              "children": familyCount("parents.links.children", loaded.roster.children.count)
            ]),
            action: { navigate(FamilyRoute.people) }, mark: { FamRowIcon(.users) }, trailing: { FamChevron() })
          FamRow(
            familyText("parents.links.plan"), line: familyText("parents.links.planHint"),
            action: { navigate(FamilyRoute.plan) }, mark: { FamRowIcon(.credits) }, trailing: { FamChevron() })
        }
        Text(familyText("parents.children.told")).famText(.note, \.inkMuted)
          .fixedSize(horizontal: false, vertical: true)
      })
      .nessiePageMargin()
    })
    .task(id: revision) { await load() }
  }

  private func row(_ child: Child) -> some View {
    let member = child.member
    return FamRow(
      member.name, line: familyDetails(member.age, child.line), lines: 2,
      action: { navigate(FamilyRoute.child(member.userID)) }, mark: { member.avatar.accessibilityHidden(true) },
      trailing: {
        if child.unchecked { NessiePill(familyText("parents.children.unchecked"), tone: .warning) }
        FamChevron()
      })
  }

  @MainActor private func load() async {
    do {
      let roster = try await FamilyRoster.load(api)
      var children: [Child] = []
      for member in roster.children {
        let chats = member.userID.isEmpty
          ? [] : (try? await FamilySupervision.conversations(api, userID: member.userID))?["items"].items ?? []
        let newest = FamilySupervision.newest(chats)
        let line = newest.map {
          familyText("parents.children.newest", [
            "helpers": FamilySupervision.helpers($0), "when": FamilySupervision.when($0["lastMessageAt"].text)
          ])
        } ?? familyText("parents.children.noChats")
        children.append(Child(member: member, line: line, unchecked: chats.contains { $0["unchecked"].yes }))
      }
      guard !Task.isCancelled, api.isActive else { return }
      phase = .loaded(Loaded(roster: roster, children: children))
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      if case .loaded = phase { return }
      phase = .failed(familyText("parents.error"))
    }
  }
}
