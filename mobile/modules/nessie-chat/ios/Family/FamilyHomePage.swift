import NessieUI
import SwiftUI

/// What several Home cards read: who is in the family's chats and which helpers were hired.
struct FamilyHomePeople {
  let chats: [FamilyChat]
  let helpers: [FamilyHelper]
}

/// The family's lists, or none while the family has no project.
struct FamilyHomeLists {
  let lists: [FamilyList]
  func list(_ kind: FamilyList.Kind) -> FamilyList? { lists.first { $0.kind == kind } }
}

/// `/family` — what needs the person, then what is happening today, in their presentation's order
/// (`admin/src/family/home/FamilyHomePage.tsx`). Every card places another section's own reads
/// and loads and fails by itself.
struct FamilyHomePage: View {
  let screen: FamilyScreen

  private struct Reader {
    let viewer: FamilyViewer
    let account: ChatValue
    /// Read once per visit: the day and the greeting do not move under the person's thumb.
    let now: Date
  }

  @State private var reader: NessieLoadPhase<Reader> = .loading
  @State private var people: NessieLoadPhase<FamilyHomePeople> = .loading
  @State private var lists: NessieLoadPhase<FamilyHomeLists> = .loading
  @State private var revision = 0

  private var api: ChatAPI { screen.api }

  @Environment(\.horizontalSizeClass) private var sizeClass

  var body: some View {
    NessieScreen(
      surface: .grouped, width: sizeClass == .regular ? .full : .readable,
      onRefresh: { await refresh() }, content: {
      NessieLoadState(reader, skeleton: .cards, retry: { revision += 1 }, content: { content($0) })
    })
    .navigationTitle(title)
    .toolbar {
      NessieBarItems {
        // The person's picture is their way to Me; a young child has no other.
        NessieIconButton(.contacts, label: familyHomeText("home.me"), variant: .plain, size: .compact) {
          screen.navigate(FamilyRoute.me)
        }
      }
    }
    .task(id: revision) { await load() }
    .modifier(ClientsInboxLive(
      api: api, key: "family-home", interval: 120,
      events: ["alert.created", "alert.read", "task.updated", "task.activity", "board.updated", "directory.updated"]
    ) { revision += 1 })
  }

  private var title: String {
    guard case .loaded(let reader) = reader else { return familyHomeText("home.title") }
    let name = reader.account["user"]["displayName"].text
      .split(whereSeparator: \.isWhitespace).first.map(String.init)
    return FamilyHomeRules.greeting(
      name: name, grownUp: reader.viewer.presentation == .grownUp, now: reader.now)
  }

  @ViewBuilder private func content(_ reader: Reader) -> some View {
    let layout = FamilyHomeLayout(viewer: reader.viewer)
    let date = FamilyDay.longDay(reader.now)
    let family = reader.viewer.teamName
    Text(
      reader.viewer.presentation == .grownUp && !family.isEmpty
        ? familyHomeText("home.subtitle", ["date": date, "family": family]) : date
    )
    .nessieText(.label, .inkMuted)
    .nessiePageMargin()
    ForEach(layout.top, id: \.self) { card($0, reader) }
    FamilyColumns(
      left: { ForEach(layout.left, id: \.self) { card($0, reader) } },
      right: { ForEach(layout.right, id: \.self) { card($0, reader) } })
  }

  @ViewBuilder private func card(_ id: FamilyHomeCardID, _ reader: Reader) -> some View {
    let viewer = reader.viewer
    let rows = FamilyHomeRules.rowLimit(viewer.presentation)
    switch id {
    case .ask:
      FamilyHomeAsk(screen: screen)
    case .forYou:
      FamilyHomeForYou(
        screen: screen, account: reader.account, chats: loadedPeople?.chats ?? [], limit: rows, revision: revision)
    case .childHelpers:
      FamilyHomeLoading(title: familyHomeText("home.childHelpers.title"), phase: people, retry: { revision += 1 }) {
        FamilyHomeChildHelpers(screen: screen, people: $0, plain: viewer.presentation == .young)
      }
    case .helperReplies:
      if let found = loadedPeople {
        FamilyHomeReplies(screen: screen, people: found, parent: viewer.parent, now: reader.now, revision: revision)
      }
    case .jobs:
      listCard("home.jobs.title", kind: .toDo) {
        FamilyHomeJobs(screen: screen, list: $0, limit: rows, now: reader.now, revision: revision)
      }
    case .shopping:
      listCard("home.lists.shopping", kind: .shopping) {
        FamilyHomeListPreview(screen: screen, list: $0, now: reader.now, revision: revision)
      }
    case .toDo:
      listCard("home.lists.toDo", kind: .toDo) {
        FamilyHomeListPreview(screen: screen, list: $0, now: reader.now, revision: revision)
      }
    case .addShopping:
      if case .loaded(let found) = lists, let list = found.list(.shopping) {
        FamilyHomeAddShopping(screen: screen, list: list)
      }
    case .today:
      FamilyHomeToday(
        screen: screen, viewer: viewer, now: reader.now,
        limit: viewer.presentation == .grownUp ? nil : rows, revision: revision)
    case .children:
      FamilyHomeChildren(screen: screen, lists: lists, now: reader.now, revision: revision)
    }
  }

  private var loadedPeople: FamilyHomePeople? {
    if case .loaded(let found) = people { return found }
    return nil
  }

  /// A family without the list has no card.
  @ViewBuilder private func listCard<Content: View>(
    _ title: String, kind: FamilyList.Kind, @ViewBuilder content: @escaping (FamilyList) -> Content
  ) -> some View {
    FamilyHomeLoading(title: familyHomeText(title), phase: lists, retry: { revision += 1 }) { found in
      if let list = found.list(kind) { content(list) }
    }
  }

  @MainActor private func refresh() async {
    revision += 1
    await load()
  }

  @MainActor private func load() async {
    async let reading: Void = loadReader()
    async let family: Void = loadPeople()
    async let boards: Void = loadLists()
    _ = await (reading, family, boards)
  }

  @MainActor private func loadReader() async {
    do {
      let account = try await api.get("/api/auth/me")
      let team = api.teams.first { $0.id == api.teamID }?.label ?? ""
      let now: Date
      if case .loaded(let shown) = reader { now = shown.now } else { now = Date() }
      guard !Task.isCancelled, api.isActive else { return }
      reader = .loaded(
        Reader(
          viewer: FamilyViewer(account: account, teamID: api.teamID, teamName: team), account: account, now: now))
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      if case .loaded = reader, (error as? ChatFailure)?.refusedDefinitively != true { return }
      reader = .failed(familyHomeText("home.card.failed"))
    }
  }

  @MainActor private func loadPeople() async {
    do {
      async let channels = api.get("/api/v1/messaging/channels")
      async let users = api.get("/api/v1/identity/users")
      async let agents = api.get("/api/v1/agents?scope=all")
      async let recruits = api.get("/api/v1/agents/recruits")
      async let assistant = api.get("/api/v1/messaging/personal-assistant")
      let roster = try await agents.items
      let chats = FamilyChats.build(
        channels: try await channels.items, users: try await users.items, agents: roster, viewer: api.userID,
        assistantChannel: try await assistant["channel"].id)
      let helpers = FamilyHelper.all(agents: roster, recruits: try await recruits["recruits"].items)
      guard !Task.isCancelled, api.isActive else { return }
      people = .loaded(FamilyHomePeople(chats: chats, helpers: helpers))
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      if case .loaded = people, (error as? ChatFailure)?.refusedDefinitively != true { return }
      people = .failed(familyHomeText("home.card.failed"))
    }
  }

  @MainActor private func loadLists() async {
    do {
      var found: [FamilyList] = []
      if let project = try await FamilyHousehold.projectID(api) {
        found = FamilyLists.ordered(
          try await api.get("/api/v1/tasks/projects/" + ClientsLink.segment(project) + "/boards").items)
      }
      guard !Task.isCancelled, api.isActive else { return }
      lists = .loaded(FamilyHomeLists(lists: found))
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      if case .loaded = lists, (error as? ChatFailure)?.refusedDefinitively != true { return }
      lists = .failed(familyHomeText("home.card.failed"))
    }
  }
}
