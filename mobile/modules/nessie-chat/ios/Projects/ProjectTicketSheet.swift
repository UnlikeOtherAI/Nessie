import NessieUI
import SwiftUI

/// The three fields of a ticket a person types into.
private struct TicketWords: Equatable {
  let title: String
  let detail: String
  let points: String
}

/// Native Ticket Create & Detail sheet for Projects boards & backlog. An open ticket saves each choice
/// as it is made, and its words with Save; a new ticket keeps everything until it is created.
struct ProjectTicketSheet: View {
  let api: ChatAPI
  let projectID: String
  let board: ChatValue?
  let taskID: String?
  let canWrite: Bool
  /// A ticket this one depends on, or that waits for it, was opened: its id and its project's.
  var onOpenTicket: (String, String) -> Void = { _, _ in }
  /// Opens an address of this app once the sheet has closed.
  var onOpenRoute: ((String) -> Void)?
  /// Opens the sheet for a new ticket of an epic.
  var onCreateInEpic: ((String) -> Void)?
  /// Set while the sheet makes a ticket inside this epic.
  var inEpic = ""
  let onDone: () -> Void

  @EnvironmentObject private var palette: ChatPalette
  @StateObject private var store: TicketStore
  @State private var title = ""
  @State private var detail = ""
  @State private var points = ""
  @State private var adopted: TicketWords?
  @State private var confirmingCancel = false
  @State private var leaving = false
  @State private var toast: NessieToast?
  /// The parts a frame of the event stream named since the last read, and the number of frames.
  @State private var liveParts: Set<String> = []
  @State private var liveFrames = 0
  /// Whether a new ticket's kept draft has been put back, so it may be written again.
  @State private var restored = false

  init(
    api: ChatAPI, projectID: String, board: ChatValue?, taskID: String?, canWrite: Bool,
    onOpenTicket: @escaping (String, String) -> Void = { _, _ in },
    onOpenRoute: ((String) -> Void)? = nil, onCreateInEpic: ((String) -> Void)? = nil,
    inEpic: String = "", onDone: @escaping () -> Void
  ) {
    self.api = api
    self.projectID = projectID
    self.board = board
    self.taskID = taskID
    self.canWrite = canWrite
    self.onOpenTicket = onOpenTicket
    self.onOpenRoute = onOpenRoute
    self.onCreateInEpic = onCreateInEpic
    self.inEpic = inEpic
    self.onDone = onDone
    _store = StateObject(wrappedValue: TicketStore(api: api, projectID: projectID, board: board, taskID: taskID,
                                                   canWrite: canWrite, inEpic: inEpic))
  }

  private var held: ChatValue { store.held }
  private var submittingDraft: Bool { store.isCreate && store.writing }
  private var trimmedTitle: String { title.trimmingCharacters(in: .whitespacesAndNewlines) }
  private var canSave: Bool {
    store.editable && !trimmedTitle.isEmpty && !store.writing && !(store.isCreate && !store.loaded)
  }

  /// Where the ticket is on its board: what the server placed, else what the record names.
  private var columnID: String {
    let placed = held["boardPlacement"]["columnId"].text
    return placed.isEmpty ? held["columnId"].text : placed
  }

  var body: some View {
    NessieSheetScaffold(
      store.isCreate ? projectsText("boardView.newTask")
        : (held["key"].text.isEmpty ? ticketsText("taskDialog.details") : held["key"].text),
      subtitle: store.isCreate || held["key"].text.isEmpty ? nil : projectsTicketTitle(held),
      confirm: store.editable
        ? NessieSheetAction(projectsText("common.save"), disabled: !canSave, isLoading: store.writing) {
            Task { await save() }
          }
        : nil,
      onClose: { leave(onDone) }
    ) {
      if store.failed {
        NessieErrorState(ticketsText("boardView.ticketLoadFailed")) { Task { await store.load() } }
      } else if !store.loaded {
        NessieSpinner()
      } else {
        fields.disabled(submittingDraft)
      }
    }
    .task {
      store.openTicket = { id, project in leave { onOpenTicket(id, project) } }
      store.onOpenRoute = { path in
        leave {
          onDone()
          onOpenRoute?(path)
        }
      }
      restore()
      await store.load()
      restored = true
      adopt()
      await follow()
    }
    .task(id: heldWords) { adopt() }
    .task(id: store.loaded) { adopt() }
    .task(id: liveFrames) {
      // A burst of frames lands as one read: the next frame cancels this wait and starts its own.
      guard liveFrames > 0 else { return }
      do { try await Task.sleep(for: .milliseconds(400)) } catch { return }
      let parts = liveParts.isEmpty ? nil : liveParts
      liveParts = []
      await store.refreshLive(parts)
    }
    .onDisappear {
      // They hold this sheet, which holds the store.
      store.openTicket = nil
      store.onOpenRoute = nil
    }
    .nessieToast($toast)
    .onChange(of: newDraft) { _, next in
      if restored { draftFile?.write(next) }
    }
    // Typed words are saved by the header's buttons, so a swipe may not throw them away. A new ticket's
    // are kept as its draft.
    .interactiveDismissDisabled(store.writing || (!store.isCreate && unsavedWords))
  }

  private var draftFile: TicketDraftFile? {
    guard taskID == nil else { return nil }
    return TicketDraftFile(api: api, destination: [projectID, board?.id ?? "", inEpic].joined(separator: "/"))
  }

  private var newDraft: TicketNewDraft {
    TicketNewDraft(title: title, detail: detail, points: points, choices: TicketNewDraft.encoded(store.draft))
  }

  private func restore() {
    guard !restored, let kept = draftFile?.read() else { return }
    title = kept.title
    detail = kept.detail
    points = kept.points
    if let choices = kept.choiceValue { store.draft = choices }
  }

  private var unsavedWords: Bool {
    guard store.editable, store.loaded, adopted != nil else { return false }
    let heldPoints = ticketsNumber(held["storyPoints"]).flatMap { Int(exactly: $0) }
    return trimmedTitle != held["title"].text
      || detail.trimmingCharacters(in: .whitespacesAndNewlines) != held["detail"].text
      || typedPoints != heldPoints || !store.typedFields.isEmpty || store.typedChecklistTitle != nil
  }

  /// What a colleague, an agent or a connected board changes reaches the open ticket without a reload
  /// (docs/standards/ticket-activity.md). The frames name a ticket and the parts that changed and
  /// carry no content: each part is read again through its own entitled read.
  private func follow() async {
    guard !store.isCreate, store.loaded, !store.failed else { return }
    await api.followChannels(after: "", connected: {
      // A reconnect cannot replay every change.
      liveParts = []
      liveFrames += 1
    }) { event, _, data in
      switch event {
      case "task.updated":
        guard data["taskId"].text == taskID else { return }
        liveParts.formUnion(["checklist", "grouping", "dependencies", "rules"])
      case "task.activity":
        guard data["taskId"].text == taskID else { return }
        let changes = data["changes"].items.map(\.text)
        liveParts.formUnion(changes.isEmpty ? TicketStore.liveParts : changes)
      case "board.updated":
        guard data["projectId"].text == projectID else { return }
        liveParts.formUnion(["comments", "evals", "grouping", "dependencies", "rules"])
      default:
        return
      }
      liveFrames += 1
    }
  }

  private var heldWords: TicketWords {
    TicketWords(
      title: held["title"].text, detail: held["detail"].text,
      points: ticketsNumber(held["storyPoints"]).flatMap { Int(exactly: $0) }.map(String.init) ?? "")
  }

  /// A field follows the ticket until the person types in it; what is typed is theirs.
  private func adopt() {
    guard store.loaded, !store.isCreate else { return }
    let words = heldWords
    if adopted == nil || title == adopted?.title { title = words.title }
    if adopted == nil || detail == adopted?.detail { detail = words.detail }
    if adopted == nil || points == adopted?.points { points = words.points }
    adopted = words
  }

  @ViewBuilder private var fields: some View {
    if let refusal = store.refusal { NessieNotice(refusal, tone: .danger).nessiePageMargin() }
    if held["externalLink"]["writeMode"].text == "read_only" {
      NessieNotice(
        ticketsText("taskDialog.readOnlySource", ["provider": ticketsProvider(held["externalLink"]["provider"].text)]),
        tone: .info
      ).nessiePageMargin()
    }
    NessieFormField(projectsText("taskDialog.title"), isRequired: true) {
      NessieTextField(projectsText("taskDialog.titlePlaceholder"), text: $title)
        .disabled(!store.editable)
        .accessibilityIdentifier("nessie.native.ticket.title")
    }
    .nessiePageMargin()

    if store.editable && !submittingDraft {
      NessieRichTextEditor(projectsText("taskDescription.title"), text: $detail, labels: .reach)
        .nessieAppearance(palette)
        .accessibilityIdentifier("nessie.native.ticket.description")
        .nessiePageMargin()
    } else if detail.isEmpty {
      NessieListRow(ticketsText("taskDescription.empty"), leading: .icon(.document))
        .padding(.horizontal, NessieSpace.s16)
    } else {
      VStack(alignment: .leading, spacing: NessieSpace.s8) {
        NessieSectionHeader(projectsText("taskDescription.title"))
        TicketMarkdown(api: store.api, markdown: detail)
      }
      .padding(.horizontal, NessieSpace.s32)
    }

    if !store.isCreate, !store.columns.isEmpty {
      // A connected source's board takes only the states the ticket's own workflow allows.
      let managed = store.board?["managedSourceId"].text ?? ""
      let allowed = ticketsTargets(store.columns, for: held, managedSourceID: managed)
      NessieFormField(
        projectsText("taskFields.column"),
        help: ticketsText(managed.isEmpty ? "taskFields.columnHelp" : "linearBoards.moveHelp")
      ) {
        if managed.isEmpty {
          NessieSelect(
            projectsText("taskFields.column"),
            selection: Binding<String?>(
              get: { columnID.isEmpty ? nil : columnID },
              set: { chosen in Task { await store.move(to: chosen ?? "") } }),
            options: store.columns.map { NessieOption($0.id, projectsColumnName($0)) }
          )
          .disabled(!store.editable || store.writing || TicketBoardModel.isArchived(held))
        } else {
          // A state the ticket cannot take stays listed, switched off, as on the web. The select has no such option.
          NessieMenu(items: store.columns.map { column in
            let blocked = column.id != columnID && !allowed.contains { $0.id == column.id }
            return NessieMenuItem(
              id: column.id, projectsColumnName(column), disabled: blocked,
              selected: column.id == columnID) { Task { await store.move(to: column.id) } }
          }) {
            NessieListRow(
              store.columns.first { $0.id == columnID }.map(projectsColumnName) ?? projectsText("taskFields.column"),
              accessory: .chevron)
          }
          .disabled(!store.editable || store.writing || !held["archivedAt"].text.isEmpty)
        }
      }
      .nessiePageMargin()
    }

    NessieFormField(projectsText("taskDialog.priority.label")) {
      NessieSegmentedControl(
        projectsText("taskDialog.priority.label"),
        selection: Binding<String>(
          get: { held["priority"].text.isEmpty ? "medium" : held["priority"].text },
          set: { priority in Task { await store.setPriority(priority) } }),
        options: ["low", "medium", "high", "urgent"].map { NessieOption($0, projectsPriorityLabel($0)) }
      )
      .disabled(!store.editable || store.writing)
      .accessibilityIdentifier("nessie.native.ticket.priority")
    }
    .nessiePageMargin()

    NessieFormField(projectsText("backlog.storyPoints")) {
      NessieTextField("0", text: $points)
        .keyboardType(.numberPad)
        .disabled(!store.editable)
    }
    .nessiePageMargin()

    // A ticket outside every board carries no type, epic or labels.
    if store.isCreate || !store.boardID.isEmpty {
      TicketChoiceFields(store: store)
      TicketLabelField(store: store)
    }
    if !store.isCreate {
      TicketCustomFields(store: store)
      TicketOrigin(store: store)
      TicketWorkSection(store: store)
      TicketLiveVerification(store: store)
      ProjectTicketDocuments(
        api: api, projectID: projectID, taskID: store.taskID ?? "", canEdit: store.editable,
        navigate: store.onOpenRoute)
      TicketPresentedIn(store: store)
      if store.heldIsEpic {
        TicketEpicChildren(store: store, epic: held) { leave { onCreateInEpic?(held.id) } }
      }
      TicketEvalsSection(store: store)
      ProjectTicketDependencies(
        api: api, taskID: store.taskID ?? "", projectID: projectID, boardID: store.boardID, canWrite: store.editable,
        onOpen: { store.openTicket?($0, $1) })
        .id(store.dependenciesRevision)
      PlannedEvents(
        api: api, key: "task", value: store.taskID ?? "", own: true, navigate: { store.onOpenRoute?($0) }
      ) { form, _ in
        var next = form
        next.title = held["title"].text
        next.ticket = PlanTicket(id: held.id, title: next.title)
        next.project = held["projectId"].text.isEmpty ? projectID : held["projectId"].text
        return next
      }
      TicketAttachmentsSection(store: store)
      TicketChecklistSection(store: store)
      TicketCommentsSection(store: store)
      TicketActivitySection(store: store)
      actions
    }
  }

  /// What can be done with the ticket as a whole.
  @ViewBuilder private var actions: some View {
    let archived = !held["archivedAt"].text.isEmpty
    let status = held["status"].text
    let sourceManaged = store.board?["managedSourceId"] != .null
    let canChange = store.editable && !sourceManaged && held["externalLink"]["writeMode"].text != "read_only"
    NessieSection {
      NessieListRow(ticketsText("taskDialog.openInDev"), leading: .icon(.code), accessory: .chevron) {
        store.onOpenRoute?(devPath)
      }
      if store.editable, archived {
        NessieListRow(ticketsText("taskDialog.unarchive"), leading: .icon(.archive, tone: .accent)) {
          Task { await store.setArchived(false) }
        }
        .disabled(store.writing)
      } else if canChange, let target = TicketBoardModel.restoreStatus(status) {
        let restore = status == "failed" ? ticketsText("taskDialog.restoreFailed")
          : ticketsText("taskDialog.restoreStatus", ["status": projectsStatusLabel(status)])
        NessieListRow(restore, leading: .icon(.refresh, tone: .accent)) {
          Task { await closeAfter { await store.setStatus(target) } }
        }
        .disabled(store.writing)
      } else if canChange, status != "done" {
        NessieListRow(ticketsText("taskDialog.cancelTask"), leading: .icon(.closeCircle, tone: .danger),
                      destructive: true) { confirmingCancel = true }
          .disabled(store.writing)
      }
      NessieListRow(ticketsText("channels.child.call.copyLink"), leading: .icon(.link)) {
        UIPasteboard.general.string = link
        toast = NessieToast(ticketsText("channels.child.call.linkCopied"))
      }
      .accessibilityIdentifier("nessie.native.ticket.copyLink")
    }
    .nessieConfirm(
      ticketsText("taskDialog.cancelNamed", ["title": projectsTicketTitle(held)]),
      isPresented: $confirmingCancel, message: ticketsText("taskDialog.cancelBody"),
      confirmTitle: ticketsText("taskDialog.cancelTask"), cancelTitle: projectsText("common.cancel")
    ) { Task { await closeAfter { await store.setStatus("cancelled") } } }
  }

  private var devPath: String { "/dev/work/" + ClientsLink.segment(store.taskID ?? "") }

  /// Where the ticket opens on the web: its board, or its own page in Dev for a ticket in no project.
  private var link: String {
    let origin = String((api.adminOrigin ?? api.endpoint).absoluteString.dropTrailingSlash())
    if !projectID.isEmpty {
      return origin + ProjectsRoute.project(projectID, tab: "board")
        + "?task=" + ClientsLink.segment(store.taskID ?? "")
    }
    return origin + devPath
  }

  private var typedPoints: Int? { Int(points.trimmingCharacters(in: .whitespaces)) }

  private func save() async {
    guard canSave else { return }
    guard await store.saveText(title: title, detail: detail, points: typedPoints) != nil,
      await store.renameChecklist() else { return }
    restored = false
    draftFile?.clear()
    onDone()
  }

  /// The words as they stand go first, so neither closing nor following a link loses what was typed. An
  /// emptied title is held, and the ticket keeps its own.
  private func leave(_ then: @escaping () -> Void) {
    // A failed creation must stay open with the draft and its refusal.
    guard !leaving, !submittingDraft else { return }
    leaving = true
    Task {
      defer { leaving = false }
      await store.settled()
      if !store.isCreate, store.editable, store.loaded {
        if unsavedWords {
          let name = trimmedTitle.isEmpty ? held["title"].text : title
          guard await store.saveText(title: name, detail: detail, points: typedPoints) != nil else { return }
        }
        guard await store.renameChecklist() else { return }
      }
      then()
    }
  }

  /// A lifecycle change closes the sheet once it landed; a refusal keeps it open and is said.
  private func closeAfter(_ change: () async -> Void) async {
    await change()
    if store.refusal == nil { onDone() }
  }
}

private extension String {
  func dropTrailingSlash() -> Substring {
    var end = endIndex
    while end > startIndex, self[index(before: end)] == "/" { end = index(before: end) }
    return self[..<end]
  }
}
