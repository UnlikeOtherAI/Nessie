import NessieUI
import SwiftUI

/// Children, for parents only: a row per child with how their chats with helpers went today, from
/// the conversations a parent may already read. With no children the card is not shown.
struct FamilyHomeChildren: View {
  let screen: FamilyScreen
  let lists: NessieLoadPhase<FamilyHomeLists>
  let now: Date
  let revision: Int

  private struct Child: Identifiable {
    let id: String
    let name: String
    let colour: String
    /// What their chats came to; nil when they could not be read.
    let line: String?
  }

  @State private var phase: NessieLoadPhase<[Child]> = .loading
  @State private var jobs: [String: (done: Int, total: Int)] = [:]
  @State private var attempt = 0

  private var api: ChatAPI { screen.api }

  var body: some View {
    Group {
      switch phase {
      case .loading:
        LoadStandIn()
      case .failed:
        FamilyHomeCard(title: familyHomeText("home.children.title")) {
          NessieErrorState(familyHomeText("home.card.failed"), layout: .inline) { attempt += 1 }
        }
      case .loaded(let children):
        if children.isEmpty { LoadStandIn() } else { card(children) }
      }
    }
    .task(id: [revision, attempt]) { await load() }
    .task(id: [String(revision), toDo?.id ?? ""]) { await loadJobs() }
  }

  private var toDo: FamilyList? {
    if case .loaded(let found) = lists { return found.list(.toDo) }
    return nil
  }

  private func card(_ children: [Child]) -> some View {
    FamilyHomeCard(title: familyHomeText("home.children.title")) {
      Text(familyHomeText("home.children.onlyParents")).nessieText(.footnote, .inkMuted)
    } content: {
      ForEach(children) { child in
        FamilyColourMarked([child.colour]) {
          NessieListRow(
            child.name, subtitle: subtitle(child), leading: .avatar(NessieAvatar(name: child.name)),
            accessory: .pill(familyHomeText("home.children.read"), tone: .accent), subtitleLines: 3
          ) { screen.navigate(FamilyRoute.child(child.id)) }
          .accessibilityLabel(familyHomeText("home.children.readNamed", ["name": child.name]))
          .accessibilityValue(subtitle(child))
        }
      }
    }
  }

  private func subtitle(_ child: Child) -> String {
    let said = child.line ?? familyHomeText("home.children.failed")
    guard let count = jobs[child.id], count.total > 0 else { return said }
    return said + "\n"
      + familyHomeText("home.children.jobs", ["done": String(count.done), "total": String(count.total)])
  }

  @MainActor private func load() async {
    do {
      let path = "/api/v1/identity/people?team=" + ClientsLink.segment(api.teamID) + "&status=ACTIVE&limit=100"
      let roster = try await api.get(path, forceNetwork: true)["items"].items
      let assignees = (try? await api.get("/api/v1/tasks/assignees"))?.items ?? []
      let colours = FamilyColour.ofRoster(roster, assignees: assignees)
      var children: [Child] = []
      for member in roster {
        let userID = member["userId"].text
        let role = member["teamRole"].text.isEmpty ? member["orgRole"].text : member["teamRole"].text
        if userID.isEmpty || role == "owner" || role == "admin" { continue }
        let person = "/api/v1/identity/people/" + ClientsLink.segment(userID) + "/supervision"
        guard try await api.get(person, forceNetwork: true)["supervised"].yes else { continue }
        let name = member["displayName"].text
        children.append(Child(
          id: userID, name: name.isEmpty ? familyText("chat.someone") : name,
          colour: colours[FamilyColour.rosterKey(member)] ?? "",
          line: await chats(person + "/conversations")))
      }
      guard !Task.isCancelled, api.isActive else { return }
      phase = .loaded(children)
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      if case .loaded = phase, (error as? ChatFailure)?.refusedDefinitively != true { return }
      phase = .failed(familyHomeText("home.card.failed"))
    }
  }

  /// Who the child talked with today, else last: helpers by name, the assistant as the family's Nessie.
  @MainActor private func chats(_ path: String) async -> String? {
    let found: [ChatValue]
    do {
      found = try await api.get(path, forceNetwork: true)["items"].items
    } catch {
      return nil
    }
    let talked = found.filter { !$0["agents"].items.isEmpty && !$0["lastMessageAt"].text.isEmpty }
      .sorted { $0["lastMessageAt"].text > $1["lastMessageAt"].text }
    guard let newest = talked.first else { return familyHomeText("home.children.none") }
    let start = FamilyDay.startOfDay(now)
    let today = talked.filter { (FamilyDay.instant($0["lastMessageAt"].text) ?? .distantPast) >= start }
    var names: [String] = []
    for agent in (today.isEmpty ? [newest] : today).flatMap({ $0["agents"].items }) {
      let assistant = agent["personalAssistant"].yes || agent["agentKind"].text == "personal_assistant"
      let name = assistant ? familyText("chat.nessie") : agent["name"].text
      if !names.contains(name) { names.append(name) }
    }
    let helpers = familyList(names)
    return today.isEmpty
      ? familyHomeText("home.children.lastWith", ["helpers": helpers])
      : familyHomeCount("home.children.today", today.count, ["helpers": helpers])
  }

  /// Each child's jobs for today from the family's To do list, read once.
  @MainActor private func loadJobs() async {
    guard let toDo else { return }
    let model = FamilyListModel()
    await model.load(api, boardID: toDo.id)
    guard !Task.isCancelled, api.isActive, case .loaded(let loaded) = model.phase else { return }
    var found: [String: (done: Int, total: Int)] = [:]
    for person in loaded.people {
      found[person.id] = FamilyHomeRules.jobs(open: model.open, ticked: model.ticked, viewer: person.id, now: now)
    }
    jobs = found
  }
}
