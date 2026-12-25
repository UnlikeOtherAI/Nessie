import NessieUI
import SwiftUI

/// The newest chat of one child, and whether a parent should look.
private struct FamilyChildLine: Equatable {
  let newest: String
  let unchecked: Bool
  let alerted: Bool
}

/// `/family/parents` — the children, and the ways to the family's people and plan.
struct FamilyParentsPage: View {
  let screen: FamilyScreen
  @Environment(\.horizontalSizeClass) private var sizeClass
  @StateObject private var store: FamilyParentsStore
  @State private var lines: [String: FamilyChildLine] = [:]
  @State private var invite: FamilyInviteKind?
  @State private var revision = 0

  init(screen: FamilyScreen) {
    self.screen = screen
    _store = StateObject(wrappedValue: FamilyParentsStore(api: screen.api))
  }

  private var api: ChatAPI { screen.api }

  private func word(_ key: String, _ values: [String: String] = [:]) -> String {
    familyHouseText("parents." + key, values)
  }

  var body: some View {
    NessieScreen(
      surface: .grouped, width: sizeClass == .regular ? .full : .readable, onRefresh: { await load(force: true) },
      content: {
      NessieNotice(word("subtitle")).nessiePageMargin()
      NessieLoadState(store.roster, skeleton: .cards, retry: { revision += 1 }, content: { roster in
        FamilyColumns {
          children(roster)
        } right: {
          links(roster)
        }
      })
    })
    .navigationTitle(word("title"))
    .modifier(FamilyInviteSheet(api: api, kind: $invite, grownUps: 0) {
      revision += 1
    })
    .task(id: revision) {
      // The newest chats and their marks are read again while the screen is up, as the web does.
      while !Task.isCancelled {
        await load(force: revision > 0)
        do { try await Task.sleep(for: .seconds(30)) } catch { return }
      }
    }
  }

  @ViewBuilder private func children(_ roster: FamilyRoster) -> some View {
    if roster.children.isEmpty {
      NessieSection(word("children.title"), footer: word("children.told")) {
        NessieEmptyState(word("children.empty"), icon: .users)
      }
      NessieButton(word("people.addChild"), icon: .plus, fullWidth: true) { invite = .child }
        .nessiePageMargin()
    } else {
      NessieSection(word("children.title"), footer: word("children.told")) {
        ForEach(roster.children) { child in row(child) }
      }
    }
  }

  private func row(_ child: FamilyMember) -> some View {
    let line = lines[child.userID]
    // Both marks show, as on the web: the pill holds the alert, so "Not checked" then joins the lines.
    let both = line?.alerted == true && line?.unchecked == true
    let detail = [child.ageLine, line?.newest, both ? word("children.unchecked") : nil]
      .compactMap { $0 }.joined(separator: "\n")
    let accessory: NessieRowAccessory =
      line?.alerted == true
      ? .pill(word("children.alert"), tone: .danger)
      : line?.unchecked == true ? .pill(word("children.unchecked"), tone: .warning) : .chevron
    return FamilyColourMarked([child.colour]) {
      NessieListRow(
        child.name, subtitle: detail, leading: .avatar(store.avatar(child)), accessory: accessory,
        subtitleLines: 4
      ) { if !child.userID.isEmpty { screen.navigate(FamilyRoute.child(child.userID)) } }
    }
  }

  @ViewBuilder private func links(_ roster: FamilyRoster) -> some View {
    NessieSection {
      NessieListRow(
        word("links.people"), subtitle: peopleHint(roster), leading: .icon(.users), accessory: .chevron
      ) { screen.navigate(FamilyRoute.people) }
      NessieListRow(
        word("links.plan"), subtitle: word("links.planHint"), leading: .icon(.document),
        accessory: .chevron, subtitleLines: 3
      ) { screen.navigate(FamilyRoute.plan) }
    }
  }

  private func peopleHint(_ roster: FamilyRoster) -> String {
    word("links.peopleHint", [
      "adults": familyHouseCount("parents.links.adults", roster.grownUps),
      "children": familyHouseCount("parents.links.children", roster.children.count)
    ])
  }

  @MainActor private func load(force: Bool) async {
    await store.load(force: force)
    guard let roster = store.loaded else {
      lines = [:]
      return
    }
    let alerted = await alertedChildren()
    var found: [String: FamilyChildLine] = [:]
    for child in roster.children where !child.userID.isEmpty {
      do {
        let items = try await api.get(
          FamilyParentsAPI.person(child.userID) + "/supervision/conversations", forceNetwork: true
        )["items"].items
        found[child.userID] = FamilyChildLine(
          newest: newest(items.first), unchecked: items.contains { $0["unchecked"].yes },
          alerted: alerted.contains(child.userID))
      } catch {
        found[child.userID] = FamilyChildLine(
          newest: word("error"), unchecked: false, alerted: alerted.contains(child.userID))
      }
    }
    guard !Task.isCancelled, api.isActive else { return }
    lines = found
  }

  /// The children an unread alert is about.
  @MainActor private func alertedChildren() async -> Set<String> {
    do {
      let alerts = try await api.get(
        "/api/v1/messaging/alerts?limit=50&unread=true", forceNetwork: true
      ).items
      return Set(alerts.filter { $0["readAt"].text.isEmpty && $0["kind"].text == "supervisor_concern" }
        .map { $0["supervisorConcern"]["memberUserId"].text })
    } catch {
      // The alerts themselves stay on Home and in the bell; only this mark is missing.
      return []
    }
  }

  private func newest(_ chat: ChatValue?) -> String {
    guard let chat, let sent = FamilyDay.instant(chat["lastMessageAt"].text) else {
      return word("children.noChats")
    }
    let today = FamilyDay.startOfDay(sent) == FamilyDay.startOfDay(Date())
    let when = today ? FamilyDay.time(sent) : FamilyDay.dayAndMonth(sent)
    return word("children.newest", [
      "helpers": familyList(chat["agents"].items.map(familyChildAgentName)), "when": when
    ])
  }
}

/// A helper as a child's parent reads it: the child's own assistant is the family's Nessie.
func familyChildAgentName(_ agent: ChatValue) -> String {
  agent["personalAssistant"].yes ? familyText("chat.nessie") : agent["name"].text
}
