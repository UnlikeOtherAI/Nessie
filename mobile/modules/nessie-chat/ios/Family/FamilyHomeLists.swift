import NessieUI
import SwiftUI

/// The rows of one family list on Home, ticked through the Lists section's own model: a tick lands
/// at once and the item stays where it was, ticked, until Home opens again.
private struct FamilyHomeItems: View {
  @ObservedObject var model: FamilyListModel
  let items: [FamilyListItem]
  @Binding var tickedHere: Set<String>
  let showsPerson: Bool
  let screen: FamilyScreen
  let listID: String

  var body: some View {
    ForEach(items) { item in
      FamilyListItemRow(
        item: item, person: showsPerson ? person(item) : nil,
        onToggle: {
          if !item.ticked { tickedHere.insert(item.id) }
          model.toggle(item, api: screen.api)
        },
        onOpen: { screen.navigate(FamilyRoute.list(listID)) })
    }
  }

  private func person(_ item: FamilyListItem) -> FamilyPerson? {
    guard case .loaded(let loaded) = model.phase else { return nil }
    return loaded.people.first { $0.id == item.task["assigneeUserId"].text }
  }
}

/// Shopping or To do: the list's first items and, for Shopping, a field that adds to it.
struct FamilyHomeListPreview: View {
  let screen: FamilyScreen
  let list: FamilyList
  let now: Date
  let revision: Int

  @StateObject private var model = FamilyListModel()
  @State private var tickedHere: Set<String> = []
  @State private var draft = ""
  @State private var attempt = 0

  private var shopping: Bool { list.kind == .shopping }
  private var title: String { familyHomeText(shopping ? "home.lists.shopping" : "home.lists.toDo") }

  var body: some View {
    FamilyHomeLoading(title: title, phase: model.phase, retry: { attempt += 1 }) { loaded in
      card(loaded)
    }
    .task(id: [revision, attempt]) { await model.load(screen.api, boardID: list.id) }
  }

  private func card(_ loaded: FamilyListModel.Loaded) -> some View {
    let drawn = FamilyHomeRules.inPlace(open: model.open, ticked: model.ticked, tickedHere: tickedHere)
    let rows = shopping
      ? Array(drawn.prefix(FamilyHomeRules.listPreview))
      : FamilyHomeRules.toDoPicks(drawn, viewer: loaded.viewer.userID, now: now)
    return FamilyHomeCard(title: title) {
      NessieLink(familyHomeText(shopping ? "home.lists.open" : "home.lists.all")) {
        screen.navigate(shopping ? FamilyRoute.list(list.id) : FamilyRoute.lists)
      }
    } content: {
      if rows.isEmpty {
        NessieListRow(familyHomeText(shopping ? "home.lists.shoppingEmpty" : "home.lists.toDoEmpty"), titleLines: 3)
      } else {
        FamilyHomeItems(
          model: model, items: rows, tickedHere: $tickedHere, showsPerson: true, screen: screen, listID: list.id)
      }
      if shopping {
        FamilyAddItemField(
          api: screen.api, text: $draft, placeholder: familyHomeText("home.lists.add"), busy: model.adding, photo: nil
        ) { add() }
      }
      if let refusal = model.refusal { FamilyRefusalLine(text: refusal) }
    }
  }

  private func add() {
    let title = draft.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !title.isEmpty, !model.adding else { return }
    draft = ""
    Task { await model.add(title, api: screen.api) }
  }
}

/// Your jobs: the To do items given to this person, with how many of today's are done.
struct FamilyHomeJobs: View {
  let screen: FamilyScreen
  let list: FamilyList
  let limit: Int
  let now: Date
  let revision: Int

  @StateObject private var model = FamilyListModel()
  @State private var tickedHere: Set<String> = []
  @State private var attempt = 0

  var body: some View {
    FamilyHomeLoading(title: familyHomeText("home.jobs.title"), phase: model.phase, retry: { attempt += 1 }) {
      card($0)
    }
    .task(id: [revision, attempt]) { await model.load(screen.api, boardID: list.id) }
  }

  private func card(_ loaded: FamilyListModel.Loaded) -> some View {
    let viewer = loaded.viewer.userID
    let jobs = FamilyHomeRules.jobs(open: model.open, ticked: model.ticked, viewer: viewer, now: now)
    let drawn = FamilyHomeRules.inPlace(open: model.open, ticked: model.ticked, tickedHere: tickedHere)
      .filter { $0.task["assigneeUserId"].text == viewer }
    let rows = Array(FamilyHomeRules.byUrgency(drawn, now: now).prefix(limit))
    let progress = familyHomeText("home.jobs.progress", ["done": String(jobs.done), "total": String(jobs.total)])
    return FamilyHomeCard(title: familyHomeText("home.jobs.title")) {
      if jobs.total == 0 {
        NessieListRow(familyHomeText("home.jobs.empty"), titleLines: 3)
      } else {
        NessieProgressBar(value: Double(jobs.done) / Double(jobs.total), label: progress).nessiePageMargin()
      }
      if jobs.total > 0 && jobs.done == jobs.total {
        NessieNotice(familyHomeText("home.jobs.allDone"), tone: .success).nessiePageMargin()
      }
      FamilyHomeItems(
        model: model, items: rows, tickedHere: $tickedHere, showsPerson: false, screen: screen, listID: list.id)
      if let refusal = model.refusal { FamilyRefusalLine(text: refusal) }
    }
  }
}

/// A child's way to say what the family is out of: one field that adds to Shopping.
struct FamilyHomeAddShopping: View {
  let screen: FamilyScreen
  let list: FamilyList

  @StateObject private var model = FamilyListModel()
  @State private var draft = ""
  @State private var added: String?

  var body: some View {
    FamilyHomeCard(title: familyHomeText("home.lists.shopping")) {
      NessieLink(familyHomeText("home.lists.open")) { screen.navigate(FamilyRoute.list(list.id)) }
    } content: {
      FamilyAddItemField(
        api: screen.api, text: $draft, placeholder: familyHomeText("home.lists.addChild"),
        busy: model.adding, photo: nil
      ) { add() }
      if let refusal = model.refusal {
        FamilyRefusalLine(text: refusal)
      } else if let added {
        NessieNotice(familyHomeText("home.lists.added", ["title": added]), tone: .success).nessiePageMargin()
      }
    }
    .task { await model.load(screen.api, boardID: list.id) }
  }

  private func add() {
    let title = draft.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !title.isEmpty, !model.adding else { return }
    draft = ""
    added = nil
    Task {
      await model.add(title, api: screen.api)
      if model.refusal == nil { added = title }
    }
  }
}
