import Combine
import Foundation
import OSLog

/// A write the server refused, in the reader's words: the epic rules and the assignment rule have a
/// sentence of their own, anything else is said by its status, never in the server's words.
enum TicketRefusal {
  static func message(_ error: Error, fallback: String) -> String {
    guard let failure = error as? ChatFailure else { return fallback }
    switch failure.code {
    case "PARENT_NOT_FOUND": return ticketsText("taskHierarchy.parentNotFound")
    case "PARENT_NOT_EPIC": return ticketsText("taskHierarchy.parentNotEpic")
    case "EPIC_CANNOT_HAVE_PARENT": return ticketsText("taskHierarchy.epicCannotHaveParent")
    case "PARENT_OTHER_BOARD": return ticketsText("taskHierarchy.parentOtherBoard")
    case "PARENT_CLOSED": return ticketsText("taskHierarchy.parentClosed")
    case "EPIC_HAS_CHILDREN":
      let count = failure.details["count"].count
      return failure.details["field"].text == "columnId"
        ? ticketsCount("taskHierarchy.epicHasChildrenMoving", count)
        : ticketsCount("taskHierarchy.epicHasChildren", count)
    case "EPIC_NOT_IN_ITERATION": return ticketsText("taskHierarchy.epicNotInIteration")
    case "ASSIGNEE_NOT_LINKED": return ticketsText("taskDialog.assigneeNotLinked")
    case "SOURCE_MANAGED_COLUMN_REQUIRED": return ticketsText("linearBoards.moveHelp")
    default: return chatFormError(failure, fallback)
    }
  }
}

/// Who holds a ticket: a person, an agent, or nobody.
enum TicketAssignee: Hashable {
  case nobody
  case user(String)
  case agent(String)

  init(_ task: ChatValue) {
    if !task["assigneeAgentId"].text.isEmpty {
      self = .agent(task["assigneeAgentId"].text)
    } else if !task["assigneeUserId"].text.isEmpty {
      self = .user(task["assigneeUserId"].text)
    } else {
      self = .nobody
    }
  }

  var id: String {
    switch self {
    case .nobody: return ""
    case .user(let id), .agent(let id): return id
    }
  }
}

/// One ticket as the sheet reads and changes it: the ticket itself, the lists its fields choose from,
/// and what a save was refused with. A ticket being made is held the same way, as a draft nothing is
/// sent for until it is created.
@MainActor
final class TicketStore: ObservableObject {
  let api: ChatAPI
  let projectID: String
  /// The board whose sheet was opened, when a board opened it.
  let openedBoardID: String?
  let taskID: String?
  var chatTimeline = false
  /// The epic a new ticket is made inside, when one opened its sheet.
  private let inEpic: String
  private let granted: Bool

  @Published private(set) var task: ChatValue = .null
  @Published var draft: ChatValue = .null
  @Published private(set) var loaded = false
  @Published private(set) var failed = false
  /// The reads that failed, by the part they read, so a section says so instead of standing empty.
  @Published private(set) var failures: Set<String> = []
  private let vocabularyParts = ["boards", "fields", "iterations", "people", "agents", "labels", "types"]
  /// The ticket's home board, with the columns a move may name.
  @Published private(set) var board: ChatValue?
  @Published private(set) var labels: [ChatValue] = []
  @Published private var labelsBoardID = ""
  var labelsReady: Bool { !boardID.isEmpty && labelsBoardID == boardID }
  @Published private(set) var types: [ChatValue] = []
  @Published private(set) var fields: [ChatValue] = []
  @Published private(set) var iterations: [ChatValue] = []
  /// Nil until read; `.null` when the ticket has none. Written by the changes that own them.
  @Published var checklist: ChatValue?
  @Published var attachments: [ChatValue]?
  @Published var evals: ChatValue?
  /// What the project sees of the agent work on the ticket (docs/standards/ticket-work.md).
  @Published var work: ChatValue?
  /// The ticket's live verification: where its delivery and its live checks stand.
  @Published var verification: ChatValue?
  @Published var comments: [ChatValue] = []
  /// The cursor of the comments not read yet; nil when all of them are.
  @Published var commentsNext: String?
  /// The ticket's history, newest first, with the cursor of what is not read yet and how the page ended.
  /// True until the first page of comments was read or failed.
  @Published private(set) var commentsUnread = true
  @Published var activity: [ChatValue] = []
  @Published var activityNext: String?
  @Published var activityEnd = ""
  /// True until the first page was read or failed.
  @Published var activityUnread = true
  @Published private(set) var people: [ChatValue] = []
  @Published private(set) var agents: [ChatValue] = []
  @Published private(set) var names: [String: String] = [:]
  /// A write the server refused, said on the sheet's line.
  @Published var refusal: String?
  /// Why a file is being taken off the ticket, while its sheet is open.
  @Published var removalReason = ""
  @Published var writing = false
  /// Words typed into a custom field that the server does not hold yet, by the field; `.null` clears it.
  @Published var typedFields: [String: ChatValue] = [:]
  /// The checklist's title as typed, until the server holds it.
  @Published var typedChecklistTitle: String?
  /// Raised after a write, so a section that keeps its own reads asks for them again.
  @Published var revision = 0
  /// Raised when the tickets this one waits for may have changed; the dependency list follows it.
  @Published private(set) var dependenciesRevision = 0
  /// Opens another ticket of this project in the sheet's place: its id and its project's.
  var openTicket: ((String, String) -> Void)?
  /// Opens an address of this app under the sheet, which closes first.
  var onOpenRoute: ((String) -> Void)?

  private static let log = Logger(subsystem: "com.unlikeotherai.nessie", category: "projects")

  init(api: ChatAPI, projectID: String, board: ChatValue?, taskID: String?, canWrite: Bool, inEpic: String = "") {
    self.api = api
    self.projectID = projectID
    openedBoardID = board?.id
    self.taskID = taskID
    self.inEpic = inEpic
    granted = canWrite
    self.board = board
  }

  var isCreate: Bool { taskID == nil }

  /// What the fields show: the ticket as the server last answered it, or the one being made.
  var held: ChatValue { isCreate ? draft : task }

  /// The server decides who may change a ticket; the board's own answer stands in until it is read.
  var editable: Bool {
    guard granted else { return false }
    return isCreate || !loaded || task["viewerCanEdit"].yes
  }

  var taskPath: String { "/api/v1/tasks/" + ClientsLink.segment(taskID ?? "") }
  var projectPath: String { "/api/v1/tasks/projects/" + ClientsLink.segment(projectID) }

  /// The board a ticket's labels and types live on: its own, or the project's default board.
  var boardID: String {
    if isCreate {
      if let openedBoardID, !openedBoardID.isEmpty { return openedBoardID }
      return board?.id ?? ""
    }
    let placed = task["boardPlacement"]["boardId"].text
    return placed.isEmpty ? task["boardId"].text : placed
  }

  var columns: [ChatValue] { board?["columns"].items ?? [] }

  func load() async {
    failed = false
    if isCreate {
      if draft == .null { draft = .object(["priority": .string("medium")]) }
      await readVocabulary()
      if !inEpic.isEmpty, draft["parentTaskId"].text.isEmpty {
        setDraft("parentTaskId", .string(inEpic))
        // The epic's own title, so the field names it.
        if let epic = await read("/api/v1/tasks/" + ClientsLink.segment(inEpic), as: "epic") {
          setDraft("parent", epic)
        }
      }
      loaded = true
      return
    }
    // A ticket opened before shows as it was last read while the server is asked again.
    if !loaded, let cached = api.cachedGet(taskPath) {
      task = cached
      loaded = true
    }
    do {
      let read = try await api.get(taskPath, forceNetwork: true)
      guard api.isActive, !Task.isCancelled else { return }
      task = read
      loaded = true
      async let vocabulary = readVocabulary()
      async let activity = readActivity()
      async let history = readActivityLog()
      async let agents = readWork()
      async let delivery = readVerification()
      _ = await (vocabulary, activity, history, agents, delivery)
    } catch {
      guard api.isActive, !(error is CancellationError) else { return }
      ticketReadFailed(error)
    }
  }

  /// The ticket as it stands now: what a refused choice goes back to, and what a landed change shows.
  func reread() async {
    guard !isCreate else { return }
    do {
      let read = try await api.get(taskPath, forceNetwork: true)
      guard api.isActive, !Task.isCancelled else { return }
      task = read
      revision += 1
    } catch {
      guard api.isActive, !(error is CancellationError) else { return }
      ticketReadFailed(error)
    }
  }

  /// Access lost takes the ticket off the screen; any other failure keeps what was last read.
  private func ticketReadFailed(_ error: Error) {
    Self.log.notice("A ticket was not read: \(error.localizedDescription, privacy: .public)")
    if projectsAccessLost(error) {
      task = .null
      loaded = false
      attachments = nil
      work = nil
      verification = nil
      comments = []
      activity = []
      failed = true
    } else if !loaded {
      failed = true
    }
  }

  /// One read: its value, or nil once its failure is noted under `part`, so the screen can say so.
  private func read(_ path: String, as part: String) async -> ChatValue? {
    // A ticket in no project has no project to read.
    if projectID.isEmpty, path.hasPrefix(projectPath) { return nil }
    do {
      return try await api.get(path, forceNetwork: true)
    } catch {
      guard api.isActive, !(error is CancellationError) else { return nil }
      failures.insert(part)
      return nil
    }
  }

  /// The project's vocabulary and the people who can be named.
  func readVocabulary() async {
    failures.subtract(vocabularyParts)
    async let boards = read(projectPath + "/boards", as: "boards")
    async let fields: ChatValue? = isCreate ? nil : read(projectPath + "/fields", as: "fields")
    async let iterations = read(projectPath + "/iterations", as: "iterations")
    async let directory: Void = readActivityNames()
    let allBoards = await boards
    let readFields = await fields
    let readIterations = await iterations
    await directory
    guard api.isActive, !Task.isCancelled else { return }
    self.fields = readFields?.items ?? []
    self.iterations = readIterations?.items ?? []
    board = allBoards?.items.first { $0.id == boardID }
      ?? allBoards?.items.first { $0["isDefault"].yes }
      ?? allBoards?.items.first
    await readBoardVocabulary()
  }

  func readActivityNames() async {
    async let people = read("/api/v1/tasks/assignees", as: "people")
    async let agents = read("/api/v1/agents", as: "agents")
    let (persons, workers) = await (people, agents)
    guard api.isActive, !Task.isCancelled else { return }
    self.people = persons?.items ?? []
    self.agents = workers?.items ?? []
    var known: [String: String] = [:]
    for person in self.people where !person["displayName"].text.isEmpty {
      known[person.id] = person["displayName"].text
    }
    for agent in self.agents where !agent["name"].text.isEmpty { known[agent.id] = agent["name"].text }
    if !task["assigneeUserId"].text.isEmpty, !task["assigneeName"].text.isEmpty {
      known[task["assigneeUserId"].text] = task["assigneeName"].text
    }
    if !task["assigneeAgentId"].text.isEmpty, !task["assigneeName"].text.isEmpty {
      known[task["assigneeAgentId"].text] = task["assigneeName"].text
    }
    names = known
  }

  /// What belongs to the ticket's home board: the labels and the types a ticket on it may wear.
  func readBoardVocabulary() async {
    failures.subtract(["labels", "types"])
    labelsBoardID = ""
    guard !boardID.isEmpty else {
      labels = []
      types = []
      return
    }
    let requestedBoard = boardID
    let home = projectPath + "/boards/" + ClientsLink.segment(requestedBoard)
    async let labels = read(home + "/labels", as: "labels")
    async let types = read(home + "/types", as: "types")
    let readLabels = await labels
    let readTypes = await types
    guard api.isActive, !Task.isCancelled, requestedBoard == boardID else { return }
    self.labels = readLabels?["labels"].items ?? []
    if readLabels != nil { labelsBoardID = requestedBoard }
    self.types = readTypes?["types"].items ?? []
  }

  /// The POST returns the whole label. Keep it visible even if a later refresh fails.
  func acceptLabel(_ label: ChatValue) -> String? {
    guard labelsReady, label["boardId"].text == boardID, !label.id.isEmpty else { return nil }
    labels = labels.filter { $0.id != label.id } + [label]
    return label.id
  }

  /// The ticket's own activity: its checklist, its files, its evals and its comments.
  func readActivity() async {
    async let checklist = readChecklist()
    async let attachments = readAttachments()
    async let evals = readEvals()
    async let comments = readComments()
    _ = await (checklist, attachments, evals, comments)
  }

  func readChecklist() async {
    await readPart("checklist", as: "checklist") { [weak self] in self?.checklist = $0 }
  }

  func readAttachments() async {
    await readPart("attachments", as: "attachments") { [weak self] in self?.attachments = $0?["attachments"].items }
  }

  func readEvals() async {
    await readPart("evals", as: "evals") { [weak self] in self?.evals = $0 }
  }

  func readWork() async {
    await readPart("work", as: "work") { [weak self] in self?.work = $0 }
  }

  func readVerification() async {
    await readPart("live-verification", as: "verification") { [weak self] in self?.verification = $0 }
  }

  /// The newest page of the comments, in place of those on screen.
  func readComments() async {
    await readPart("comments?limit=50", as: "comments") { [weak self] page in
      self?.commentsUnread = false
      if let page { self?.takeComments(page, appending: false) }
    }
  }

  /// One part of the ticket's activity, read on its own; a failed read is noted under its part.
  private func readPart(_ suffix: String, as part: String, take: @escaping (ChatValue?) -> Void) async {
    failures.remove(part)
    let value = await read(taskPath + "/" + suffix, as: part)
    guard api.isActive, !Task.isCancelled else { return }
    take(value)
    revision += 1
  }

  /// The parts of a ticket a frame of the event stream can name (`TaskActivityChange`).
  static let liveParts = [
    "comments", "files", "checklist", "documents", "evals", "grouping", "dependencies",
  ]

  /// What a frame said changed, read again through its own entitled read. Nil for every part, which
  /// is also what a frame from a writer that names none means.
  func refreshLive(_ parts: Set<String>?) async {
    guard !isCreate, loaded else { return }
    let wanted = parts ?? Set(Self.liveParts)
    let everything = parts == nil
    // A card, a ticket shown in a conversation and a board's counts read the ticket itself.
    let card = ["comments", "files", "grouping", "evals", "dependencies"]
    let ticketChanged = everything || !wanted.isDisjoint(with: card)
    async let ticket: Void = when(ticketChanged, reread)
    async let checklist: Void = when(everything || wanted.contains("checklist"), readChecklist)
    async let files: Void = when(everything || wanted.contains("files"), readAttachments)
    async let evals: Void = when(everything || wanted.contains("evals"), readEvals)
    async let comments: Void = when(everything || wanted.contains("comments"), readComments)
    // Every change leaves a row in the ticket's history, and a rule change moves the work.
    async let history: Void = readActivityLog()
    async let work: Void = when(everything || wanted.contains("rules"), readWork)
    async let delivery: Void = when(
      everything || wanted.contains("rules") || wanted.contains("evals"), readVerification)
    _ = await (ticket, checklist, files, evals, comments, history, work, delivery)
    guard api.isActive, !Task.isCancelled else { return }
    if parts == nil || wanted.contains("grouping") || wanted.contains("dependencies") {
      dependenciesRevision += 1
    }
  }

  /// A read that is wanted, and nothing otherwise.
  private func when(_ needed: Bool, _ read: () async -> Void) async {
    if needed { await read() }
  }

  /// The comments not read yet, after the ones already on screen.
  func readOlderComments() async {
    failures.remove("comments")
    var path = taskPath + "/comments?limit=50"
    if let next = commentsNext, !next.isEmpty { path += "&cursor=" + ClientsLink.segment(next) }
    do {
      let page = try await api.get(path, forceNetwork: true)
      guard api.isActive, !Task.isCancelled else { return }
      takeComments(page, appending: true)
    } catch {
      guard api.isActive, !(error is CancellationError) else { return }
      failures.insert("comments")
    }
  }

  private func takeComments(_ page: ChatValue, appending: Bool) {
    let fresh = page["comments"].items
    var seen = Set((appending ? comments : []).map(\.id))
    comments = (appending ? comments : []) + fresh.filter { seen.insert($0.id).inserted }
    commentsNext = page["nextCursor"].text.isEmpty ? nil : page["nextCursor"].text
    revision += 1
  }

  /// Whether a read under `part` failed, so its section can say so and offer to try again.
  func readFailed(_ part: String) -> Bool { failures.contains(part) }
  var vocabularyFailed: Bool { !failures.isDisjoint(with: vocabularyParts) }

  /// The name a person or an agent is known by; nil when no directory names them.
  func named(_ id: String) -> String? {
    guard let known = names[id], !known.isEmpty else { return nil }
    return known
  }

  /// One page of the ticket's history: the newest 20 changes, or those older than the last one shown.
  func readActivityLog(older: Bool = false) async {
    failures.remove("activity")
    var path = taskPath + (chatTimeline ? "/activity?timeline=1" : "/activity")
    if older, let next = activityNext, !next.isEmpty {
      path += (chatTimeline ? "&before=" : "?before=") + ClientsLink.segment(next)
    }
    do {
      let page = try await api.get(path, forceNetwork: true)
      guard api.isActive, !Task.isCancelled else { return }
      let fresh = page["entries"].items
      var seen = Set((older ? activity : []).map(\.id))
      activity = (older ? activity : []) + fresh.filter { seen.insert($0.id).inserted }
      activityNext = page["more"].yes ? page["next"].text : nil
      activityEnd = page["end"].text
      activityUnread = false
    } catch {
      guard api.isActive, !(error is CancellationError) else { return }
      failures.insert("activity")
      activityUnread = false
    }
  }

  /// The name a person or an agent is known by, or the start of an id nobody can name.
  func name(_ id: String) -> String { named(id) ?? Self.shortID(id) }

  /// The first eight characters of an id: what a row shows when nobody can be named.
  private static func shortID(_ id: String) -> String {
    UUID(uuidString: id) == nil ? id : String(id.prefix(8))
  }

  func person(_ id: String) -> ChatValue? { people.first { $0.id == id } }
  func agent(_ id: String) -> ChatValue? { agents.first { $0.id == id } }

  /// Who holds the ticket, by name. A private worker's owner is shown as the public assignee.
  var assigneeName: String {
    let name = held["assigneeName"].text
    if !name.isEmpty, !held["assigneeDelegated"].yes { return name }
    switch TicketAssignee(held) {
    case .nobody: return ticketsText("board.assigneeFilter.unassigned")
    case .user(let id): return person(id)?["displayName"].text ?? name
    case .agent(let id): return agent(id)?["name"].text ?? name
    }
  }
}
