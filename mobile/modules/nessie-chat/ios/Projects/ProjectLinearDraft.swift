import Foundation

/// Where one kind of Linear work goes. An empty board id asks the server for a new board.
struct LinearDestination: Equatable {
  var projectID: String
  var boardID: String
  var name: String

  var body: [String: Any] {
    ["projectId": projectID, "boardId": boardID.isEmpty ? NSNull() : boardID, "name": name]
  }

  /// Takes the board a save created, only while this is still the new board that was sent.
  func adopting(_ sent: LinearDestination?, _ created: String) -> LinearDestination {
    guard boardID.isEmpty, let sent, sent.boardID.isEmpty, !created.isEmpty, sent.projectID == projectID else {
      return self
    }
    var next = self
    next.boardID = created
    return next
  }
}

/// One Linear project's route. A project no longer In Progress keeps its historical home.
struct LinearRoute: Equatable, Identifiable {
  let id: String
  let title: String
  let inactive: Bool
  var selected: Bool
  var destination: LinearDestination
}

/// What one save sends.
struct LinearBody: Equatable {
  struct Route: Equatable {
    let id: String
    let destination: LinearDestination
  }

  let aggregate: LinearDestination
  let fallback: LinearDestination
  let projectIDs: [String]?
  let routes: [Route]

  var json: [String: Any] {
    [
      "aggregate": aggregate.body,
      "fallback": fallback.body,
      "projectIds": projectIDs.map { $0 as Any } ?? NSNull(),
      "projectRoutes": routes.map { route -> [String: Any] in
        var entry = route.destination.body
        entry["externalProjectId"] = route.id
        return entry
      }
    ]
  }
}

/// The setup as the person has it on screen, as `linear-board-draft.ts` holds it on the web.
struct LinearDraft: Equatable {
  var aggregate: LinearDestination
  var fallback: LinearDestination
  var routes: [LinearRoute]
  var wholeTeam: Bool

  static let empty = LinearDraft(
    aggregate: LinearDestination(projectID: "", boardID: "", name: ""),
    fallback: LinearDestination(projectID: "", boardID: "", name: ""), routes: [], wholeTeam: true)

  init(aggregate: LinearDestination, fallback: LinearDestination, routes: [LinearRoute], wholeTeam: Bool) {
    self.aggregate = aggregate
    self.fallback = fallback
    self.routes = routes
    self.wholeTeam = wholeTeam
  }

  init(setup: ChatValue, projectID: String, aggregateName: String, fallbackName: String) {
    let config = setup["configuration"]
    let boards = setup["boards"].items
    func destination(_ name: String, _ boardID: String) -> LinearDestination {
      let board = boards.first { $0.id == boardID }
      return LinearDestination(
        projectID: board?["projectId"].text ?? projectID, boardID: board?.id ?? "",
        name: board?["name"].text ?? name)
    }
    let retained = config["projectRoutes"].items
    let active = setup["projects"].items.filter { !$0["archived"].yes && $0["state"].text == "started" }
    let kept = retained.filter { route in !active.contains { $0.id == route["externalProjectId"].text } }
    let candidates: [(id: String, name: String, inactive: Bool)] =
      active.map { ($0.id, $0["name"].text, false) }
      + kept.map { ($0["externalProjectId"].text, $0["externalProjectName"].text, true) }
    let chosen: [String]? = config["projectIds"] == .null ? nil : config["projectIds"].items.map(\.text)
    aggregate = destination(aggregateName, config["aggregateBoardId"].text)
    fallback = destination(fallbackName, config["fallback"]["boardId"].text)
    wholeTeam = chosen == nil
    routes = candidates.map { project in
      let saved = retained.first { $0["externalProjectId"].text == project.id }
      return LinearRoute(
        id: project.id, title: project.name, inactive: project.inactive,
        selected: chosen?.contains(project.id) ?? true,
        destination: destination(project.name, saved?["boardId"].text ?? ""))
    }
  }

  func shows(_ route: LinearRoute) -> Bool { route.inactive || wholeTeam || route.selected }

  var body: LinearBody {
    LinearBody(
      aggregate: aggregate, fallback: fallback,
      projectIDs: wholeTeam ? nil : routes.filter(\.selected).map(\.id),
      routes: routes.filter { shows($0) }.map { LinearBody.Route(id: $0.id, destination: $0.destination) })
  }

  /// Every destination has a project and a name, no board is used twice, and a selection selects something.
  var isReady: Bool {
    let sent = body
    let all = [sent.aggregate, sent.fallback] + sent.routes.map(\.destination)
    let boards = all.map(\.boardID).filter { !$0.isEmpty }
    let named = all.allSatisfy {
      !$0.projectID.isEmpty && !$0.name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }
    return sent.projectIDs?.isEmpty != true && named && Set(boards).count == boards.count
  }

  /// The boards a save created, so the next save names them instead of creating them again.
  func adopting(_ sent: LinearBody, _ saved: ChatValue) -> LinearDraft {
    var next = self
    next.aggregate = aggregate.adopting(sent.aggregate, saved["aggregateBoardId"].text)
    next.fallback = fallback.adopting(sent.fallback, saved["fallback"]["boardId"].text)
    next.routes = routes.map { route in
      var moved = route
      let created = saved["projectRoutes"].items.first { $0["externalProjectId"].text == route.id }
      moved.destination = route.destination.adopting(
        sent.routes.first { $0.id == route.id }?.destination, created?["boardId"].text ?? "")
      return moved
    }
    return next
  }
}
