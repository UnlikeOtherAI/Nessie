import NessieUI
import SwiftUI

private enum FamilyChildTab: String, CaseIterable, Hashable {
  case chats, rules, helpers, settings
}

/// `/family/parents/children/:userId` — one child: their chats with helpers, read-only, the house
/// rules, the helpers and hours they have, and their settings. A phone shows an open chat (or what
/// helpers remembered) as a screen of its own; a wide screen keeps it beside the chats.
struct FamilyChildPage: View {
  let screen: FamilyScreen
  @Environment(\.horizontalSizeClass) private var sizeClass
  @StateObject private var store: FamilyParentsStore
  @StateObject private var reader: FamilyChildReaderStore
  @State private var tab: FamilyChildTab
  @State private var open: FamilyChildOpen?
  @State private var revision = 0

  private let userID: String
  private let addressed: FamilyChildOpen?

  init(screen: FamilyScreen) {
    self.screen = screen
    let userID = screen.route.value(3)
    self.userID = userID
    let addressed: FamilyChildOpen? =
      screen.route.value(4) == "memories"
      ? .memories
      : screen.route.value(4) == "chats" ? .chat(screen.route.value(5)) : nil
    self.addressed = addressed
    _store = StateObject(wrappedValue: FamilyParentsStore(api: screen.api))
    _reader = StateObject(wrappedValue: FamilyChildReaderStore(api: screen.api, userID: userID))
    _tab = State(initialValue: FamilyChildTab(rawValue: screen.route.queryValue("tab") ?? "") ?? .chats)
    _open = State(initialValue: addressed)
  }

  private func word(_ key: String, _ values: [String: String] = [:]) -> String {
    familyHouseText("parents.child." + key, values)
  }

  private var wide: Bool { sizeClass == .regular }

  private var child: FamilyMember? {
    store.loaded?.members.first { $0.userID == userID && $0.role == .child }
  }

  var body: some View {
    NessieScreen(
      surface: .grouped, width: wide ? .full : .readable, onRefresh: { await load(force: true) },
      content: {
      NessieLoadState(store.roster, skeleton: .detail, retry: { revision += 1 }, content: { _ in
        if let child {
          if !wide, let addressed { pushed(child, addressed) } else { tabs(child) }
        } else {
          NessieEmptyState(word("missing"), icon: .users)
          NessieButton(familyHouseText("parents.backToParents"), variant: .secondary, fullWidth: true) {
            screen.navigate(FamilyRoute.parents)
          }
          .nessiePageMargin()
        }
      })
    })
    .navigationTitle(title)
    .task(id: revision) {
      await store.load(force: revision > 0)
      while !Task.isCancelled, child != nil {
        await reader.load()
        do { try await Task.sleep(for: .seconds(30)) } catch { return }
      }
    }
  }

  private var title: String {
    guard store.loaded != nil else { return familyHouseText("parents.loading") }
    guard let child else { return word("missingTitle") }
    guard !wide, let addressed else { return child.name }
    switch addressed {
    case .memories: return word("memoriesTitle", ["name": child.name])
    case .chat(let id):
      return chat(id).map(FamilyChildReaderStore.title) ?? word("chatTitle")
    }
  }

  private func chat(_ threadID: String) -> ChatValue? {
    reader.items.first { $0["threadId"].text == threadID }
  }

  @MainActor private func load(force: Bool) async {
    await store.load(force: force)
    if child != nil { await reader.load() }
  }

  /// What a phone's pushed screen shows: the chat alone, or what helpers remembered.
  @ViewBuilder private func pushed(_ child: FamilyMember, _ open: FamilyChildOpen) -> some View {
    // The reader says it is read-only on every screen it has, not only beside the list.
    NessieNotice(familyHomeText("shell.supervision.reader.readOnly", ["name": child.name])).nessiePageMargin()
    switch open {
    case .memories:
      FamilyChildMemories(store: reader, childName: child.name)
    case .chat(let id):
      feed(child, id)
    }
  }

  @ViewBuilder private func feed(_ child: FamilyMember, _ threadID: String) -> some View {
    let found = chat(threadID)
    FamilyChildFeed(store: reader, threadID: threadID, chat: found)
    if let found {
      FamilyChatHouseRule(api: screen.api, child: child, agents: found["agents"].items).id(threadID)
    }
  }

  @ViewBuilder private func tabs(_ child: FamilyMember) -> some View {
    NessieSection {
      FamilyColourMarked([child.colour]) {
        NessieListRow(child.name, subtitle: child.ageLine, leading: .avatar(store.avatar(child, size: .lg)))
      }
    }
    NessieSegmentedControl(
      word("tabsLabel", ["name": child.name]), selection: $tab,
      options: FamilyChildTab.allCases.map { NessieOption($0, word("tabs." + $0.rawValue)) }
    )
    .nessiePageMargin()
    switch tab {
    case .chats: chats(child)
    case .rules: FamilyChildRules(api: screen.api, child: child)
    case .helpers: FamilyChildHelpers(api: screen.api, child: child)
    case .settings:
      FamilyChildSettings(api: screen.api, child: child) { revision += 1 }
    }
  }

  @ViewBuilder private func chats(_ child: FamilyMember) -> some View {
    let list = FamilyChildChatList(store: reader, childName: child.name, open: wide ? open : nil) { next in
      if wide {
        open = next
      } else {
        switch next {
        case .memories: screen.navigate(FamilyRoute.child(child.userID) + "/memories")
        case .chat(let id):
          screen.navigate(FamilyRoute.child(child.userID) + "/chats/" + ClientsLink.segment(id))
        }
      }
    }
    if wide {
      HStack(alignment: .top, spacing: NessieSpace.s0) {
        list.frame(maxWidth: 380, alignment: .top)
        VStack(spacing: NessieSpace.s16) {
          switch open {
          case .chat(let id): feed(child, id)
          case .memories: FamilyChildMemories(store: reader, childName: child.name)
          case nil:
            NessieEmptyState(familyHomeText("shell.supervision.reader.choose"), icon: .message)
          }
        }
        .frame(maxWidth: .infinity, alignment: .top)
      }
    } else {
      list
    }
  }
}
