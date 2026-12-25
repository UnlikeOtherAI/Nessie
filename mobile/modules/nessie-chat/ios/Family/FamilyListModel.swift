import Foundation
import NessieUI

/// One list's items through the board's own read and the ticket writers the work board uses:
/// Add is a new ticket on this board, a tick moves it into the board's done column and an untick
/// back to its first column. A tap shows at once; a refusal puts it back and says so.
@MainActor
final class FamilyListModel: ObservableObject {
  struct Loaded {
    let projectID: String
    var list: FamilyList
    let viewer: FamilyViewer
    let people: [FamilyPerson]
  }

  @Published var phase: NessieLoadPhase<Loaded> = .loading
  @Published private(set) var items: [FamilyListItem] = []
  /// Taps the server has not confirmed yet: item id to the state the tap asked for.
  @Published private(set) var pending: [String: Bool] = [:]
  @Published var refusal: String?
  @Published private(set) var adding = false
  @Published private(set) var clearing = false
  private var moves: [UUID: Task<Void, Never>] = [:]
  private var loaded: Loaded?

  var open: [FamilyListItem] { FamilyLists.split(items, pending: pending).open }
  var ticked: [FamilyListItem] { FamilyLists.split(items, pending: pending).ticked }

  private func tasksPath(_ projectID: String, _ boardID: String) -> String {
    "/api/v1/tasks/projects/" + ClientsLink.segment(projectID) + "/boards/" + ClientsLink.segment(boardID) + "/tasks"
  }

  func load(_ api: ChatAPI, boardID: String) async {
    if loaded == nil { phase = .loading }
    do {
      guard let projectID = try await FamilyHousehold.projectID(api) else {
        return fail(api, familyText("lists.noFamilyProject"))
      }
      async let boards = api.get("/api/v1/tasks/projects/" + ClientsLink.segment(projectID) + "/boards")
      async let tasks = api.get(tasksPath(projectID, boardID))
      async let viewer = FamilyViewer.load(api)
      async let assignees = try? api.get("/api/v1/tasks/assignees")
      let lists = FamilyLists.ordered(try await boards.items)
      guard let list = lists.first(where: { $0.id == boardID }) else {
        return fail(api, familyText("lists.missing"), always: true)
      }
      let reader = try await viewer
      let next = Loaded(
        projectID: projectID, list: list, viewer: reader,
        people: FamilyPerson.roster(await assignees?.items ?? [], viewer: reader.userID))
      let read = FamilyLists.items(try await tasks["tasks"].items, board: list.board)
      guard !Task.isCancelled, api.isActive else { return }
      loaded = next
      items = read
      pending = FamilyLists.settled(pending, items: read)
      phase = .loaded(next)
    } catch {
      fail(api, familyText("lists.itemsError"))
    }
  }

  /// A failed refresh keeps what is on screen; only a first read, or a list that is gone, says so.
  private func fail(_ api: ChatAPI, _ message: String, always: Bool = false) {
    guard !Task.isCancelled, api.isActive, always || loaded == nil else { return }
    loaded = nil
    phase = .failed(message)
  }

  private func reloadItems(_ api: ChatAPI) async {
    guard let loaded, let tasks = try? await api.get(tasksPath(loaded.projectID, loaded.list.id)),
      api.isActive
    else { return }
    items = FamilyLists.items(tasks["tasks"].items, board: loaded.list.board)
    pending = FamilyLists.settled(pending, items: items)
  }

  func toggle(_ item: FamilyListItem, api: ChatAPI) {
    guard let loaded, let columns = FamilyLists.columns(loaded.list.board) else { return }
    let next = !item.ticked
    let column = next ? columns.ticked : columns.open
    refusal = nil
    pending[item.id] = next
    let key = UUID()
    moves[key] = Task { [weak self] in
      let moved = try? await api.get(
        "/api/v1/tasks/" + ClientsLink.segment(item.id) + "/move", "POST", ["columnId": column])
      guard let self, api.isActive else { return }
      self.moves[key] = nil
      if moved != nil {
        self.place(item.id, in: column)
      } else {
        // Forgotten only if it is still the newest tap on that item.
        if self.pending[item.id] == next { self.pending[item.id] = nil }
        self.refusal = familyText(next ? "lists.refused.tick" : "lists.refused.untick", ["title": item.title])
      }
    }
  }

  /// The server agreed: the item now sits in that column, ticked just now.
  private func place(_ itemID: String, in column: String) {
    guard let loaded, let index = items.firstIndex(where: { $0.id == itemID }),
      case .object(var fields) = items[index].task
    else { return }
    fields["columnId"] = .string(column)
    fields["updatedAt"] = .string(FamilyDay.iso(Date()))
    let task = ChatValue.object(fields)
    items[index] = FamilyListItem(task: task, ticked: FamilyLists.isTicked(task, board: loaded.list.board))
    pending = FamilyLists.settled(pending, items: items)
  }

  func add(_ title: String, api: ChatAPI) async {
    guard let loaded else { return }
    refusal = nil
    adding = true
    defer { adding = false }
    do {
      try await api.get(
        "/api/v1/tasks", "POST", ["title": title, "projectId": loaded.projectID, "boardId": loaded.list.id])
      await reloadItems(api)
    } catch {
      guard api.isActive else { return }
      refusal = familyText("lists.refused.add", ["title": title])
    }
  }

  /// Sent once every tap still on its way has landed, so it clears what the person sees.
  func clearTicked(_ api: ChatAPI) async -> Bool {
    guard let loaded else { return false }
    clearing = true
    defer { clearing = false }
    for move in moves.values { await move.value }
    do {
      try await api.get(
        "/api/v1/tasks/archive-done", "POST",
        ["projectId": loaded.projectID, "boardId": loaded.list.id, "olderThanDays": NSNull()])
      await reloadItems(api)
      return true
    } catch {
      return false
    }
  }

  func rename(_ name: String, api: ChatAPI) async -> Bool {
    guard var next = loaded else { return false }
    let path = "/api/v1/tasks/projects/" + ClientsLink.segment(next.projectID) + "/boards/"
      + ClientsLink.segment(next.list.id)
    guard let board = try? await api.get(path, "PATCH", ["name": name]), api.isActive else { return false }
    if case .object(var fields) = next.list.board {
      fields["name"] = .string(board["name"].text.isEmpty ? name : board["name"].text)
      next.list = FamilyList(board: .object(fields), kind: next.list.kind)
    }
    loaded = next
    phase = .loaded(next)
    return true
  }

  func remove(_ api: ChatAPI) async -> Bool {
    guard let loaded else { return false }
    let path = "/api/v1/tasks/projects/" + ClientsLink.segment(loaded.projectID) + "/boards/"
      + ClientsLink.segment(loaded.list.id) + "/remove"
    return (try? await api.page(path, "POST", ["action": "delete", "confirmed": true])) != nil
  }

  /// An item's sheet saved or removed it: read the list again.
  func changed(_ api: ChatAPI) async { await reloadItems(api) }
}
