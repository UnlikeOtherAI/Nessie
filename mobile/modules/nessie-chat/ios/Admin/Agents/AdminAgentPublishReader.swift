import NessieUI
import SwiftUI

/// Saves the newest words after a short rest, one write at a time.
@MainActor private final class AdminAgentWordSave: ObservableObject {
  enum State { case idle, saving, saved, failed }

  @Published private(set) var state: State = .idle
  @Published private(set) var problem = ""
  private var waiting: (() async throws -> Void)?
  private var rest: Task<Void, Never>?
  private var writing: Task<Void, Never>?

  func soon(_ work: @escaping () async throws -> Void) {
    waiting = work
    rest?.cancel()
    rest = Task { [weak self] in
      try? await Task.sleep(for: .milliseconds(800))
      if !Task.isCancelled { await self?.settle() }
    }
  }

  /// Writes what is waiting, and says whether everything is kept.
  @discardableResult func settle() async -> Bool {
    if let writing { await writing.value }
    guard let work = waiting else { return state != .failed }
    waiting = nil
    state = .saving
    let task = Task {
      do {
        try await work()
        state = .saved
      } catch {
        problem = (error as? ChatFailure)?.message ?? adminText("common.autosave.failed")
        state = .failed
        // Newer words replace the ones that were refused.
        if waiting == nil { waiting = work }
      }
    }
    writing = task
    await task.value
    writing = nil
    return state != .failed
  }
}

private struct AdminAgentWordSaveStatus: View {
  @ObservedObject var save: AdminAgentWordSave

  var body: some View {
    switch save.state {
    case .idle: AdminAgentLine(adminText("common.autosave.automatic"))
    case .saving: AdminAgentLine(adminText("common.autosave.saving"))
    case .saved: AdminAgentLine(adminText("common.autosave.saved"))
    case .failed:
      AdminAgentNote(save.problem, tone: .danger) {
        NessieButton(adminText("common.autosave.retry"), size: .compact) { Task { await save.settle() } }
      }
    }
  }
}

/// One part of a version: the text as it will be published, what the check found in it, and how to change it.
struct AdminAgentPublishReader: View {
  private enum Show { case prepared, changes }
  private enum Mode { case reading, writing, listing }

  let session: AdminSession
  /// Where the version is read and written.
  let path: String
  let version: ChatValue
  let item: ChatValue
  let changed: () -> Void
  let close: () -> Void
  @StateObject private var actions = AdminAgentActions()
  @StateObject private var save = AdminAgentWordSave()
  @State private var detail: ChatValue?
  @State private var problem: String?
  @State private var attempt = 0
  @State private var show: Show
  @State private var mode: Mode = .reading
  @State private var draft = ""
  @State private var listing: AdminAgentListing
  @State private var restarting = false

  init(
    session: AdminSession, path: String, version: ChatValue, item: ChatValue, changed: @escaping () -> Void,
    close: @escaping () -> Void
  ) {
    self.session = session
    self.path = path
    self.version = version
    self.item = item
    self.changed = changed
    self.close = close
    _show = State(initialValue: session.query["show"] == "changes" ? .changes : .prepared)
    _listing = State(initialValue: AdminAgentListing(version["listing"]))
  }

  private var itemPath: String { path + "/items/" + AdminAgentPath.part(item.id) }
  private var editable: Bool { AdminAgentPublishItem.editable(version) }
  private var isListing: Bool { item["kind"].text == "listing" }
  private var included: Bool { item["included"].yes }
  private var number: Int { version["number"].count }
  private var original: Bool { detail.map { $0["sourceText"] != .null } ?? false }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      switch editable ? mode : .reading {
      case .reading: reading
      case .writing: writing
      case .listing: rewriting
      }
    }
    .task(id: "\(attempt)|\(AdminAgentPublishItem.revision(item))") { await read() }
    .onDisappear { Task { if await save.settle(), save.state == .saved { changed() } } }
    .nessieConfirm(
      adminText("agentStore.publish.startAgainTitle"), isPresented: $restarting,
      message: adminText("agentStore.publish.startAgainBody"),
      confirmTitle: adminText("agentStore.publish.startAgain"), cancelTitle: adminText("common.cancel")
    ) { patch(["restart": true]) }
  }

  private func read() async {
    problem = nil
    do {
      let next = try await session.get(itemPath)
      if !Task.isCancelled { detail = next }
    } catch {
      if Task.isCancelled { return }
      detail = nil
      problem = AdminAgentStoreWords.refusal(error as? ChatFailure, adminText("agentStore.publish.itemLoadError"))
    }
  }

  // MARK: - Reading

  @ViewBuilder private var reading: some View {
    AdminAgentProblem(actions: actions)
    if !included {
      AdminAgentNote(adminText("agentStore.publish.excludedLine"))
    } else if item["state"].text == "unprepared" {
      AdminAgentNote(adminText("agentStore.publish.unpreparedLine"), tone: .danger)
    }
    if let detail {
      if included { findings(detail) }
      let removed = AdminAgentPublishItem.removed(item)
      if removed > 0 || item["edited"].yes {
        AdminAgentLine(AdminAgentWords.joined([
          removed > 0 ? AdminAgentWords.adminCount("agentStore.publish.removedLine", removed) : nil,
          item["edited"].yes ? adminText("agentStore.publish.editedLine") : nil,
        ], " "))
      }
      text(detail)
    } else if let problem {
      NessieErrorState(problem, layout: .inline) { attempt += 1 }
    } else {
      NessieSkeleton(.detail, count: 4)
    }
    if editable { changes }
  }

  @ViewBuilder private func findings(_ detail: ChatValue) -> some View {
    let findings = AdminAgentPublishItem.findings(detail)
    if findings.isEmpty {
      if item["state"].text == "checked" {
        AdminAgentNote(adminText("agentStore.publish.noFindings"), tone: .success)
      }
    } else {
      ForEach(findings, id: \.id) { finding in
        AdminAgentFinding(
          finding: finding, text: detail["preparedText"].text, editable: editable, busy: actions.busy != nil,
          edit: write, exclude: item["canExclude"].yes ? { patch(["included": false]) } : nil,
          decide: { decide(finding.id, $0) })
      }
    }
  }

  @ViewBuilder private func text(_ detail: ChatValue) -> some View {
    let prepared = detail["preparedText"].text
    let compares = original && !isListing
    if compares {
      NessieSegmentedControl(
        adminText("agentStore.publish.showLabel"), selection: $show,
        options: [
          NessieOption(.prepared, adminText("agentStore.publish.showPrepared")),
          NessieOption(.changes, adminText("agentStore.publish.showChanges")),
        ]
      )
      .nessiePageMargin()
    }
    if compares, show == .changes {
      let lines = AdminAgentPublishItem.changes(detail["sourceText"].text, prepared)
      AdminAgentLine(adminText("agentStore.publish.onlyYou"))
      if lines.contains(where: { $0.kind != .same }) {
        AdminTextDiff(lines: lines).nessiePageMargin()
      } else {
        AdminAgentNote(adminText("agentStore.publish.noChanges"))
      }
    } else {
      NessieCodeBlock(prepared, wraps: true).nessiePageMargin()
    }
  }

  @ViewBuilder private var changes: some View {
    let idle = actions.busy == nil
    if included {
      AdminAgentButton(
        isListing ? adminText("agentStore.publish.editListing") : adminText("agentStore.publish.edit"),
        icon: .pencil, variant: .primary, enabled: idle && detail != nil, action: write)
    }
    if item["canExclude"].yes {
      AdminAgentButton(
        included ? adminText("agentStore.publish.leaveOut") : adminText("agentStore.publish.putBack"),
        busy: actions.busy == "patch", enabled: idle
      ) { patch(["included": !included]) }
    }
    if original, !isListing, included {
      AdminAgentButton(adminText("agentStore.publish.startAgain"), icon: .undo, enabled: idle) { restarting = true }
    }
  }

  private func patch(_ change: [String: Any]) {
    actions.run("patch", session) {
      try await AdminAgentStoreWords.explained(adminText("agentStore.publish.saveError")) {
        try await session.patch(itemPath, change)
      }
      changed()
    }
  }

  private func decide(_ finding: String, _ keep: Bool) {
    actions.run("decide", session) {
      try await AdminAgentStoreWords.explained(adminText("agentStore.publish.saveError")) {
        try await session.put(
          path + "/findings/" + AdminAgentPath.part(finding) + "/decision", ["keep": keep])
      }
      changed()
    }
  }

  // MARK: - Changing

  private func write() {
    guard let detail else { return }
    listing = AdminAgentListing(version["listing"])
    draft = detail["preparedText"].text
    mode = isListing ? .listing : .writing
  }

  @ViewBuilder private var writing: some View {
    AdminAgentField(adminText("agentStore.publish.editLabel")) {
      NessieTextArea(
        "",
        text: Binding(
          get: { draft },
          set: { next in
            guard next != draft else { return }
            draft = String(next.prefix(64 * 1024))
            keep(itemPath, ["preparedText": draft])
          }),
        minLines: 12, maxLines: 24)
    }
    AdminAgentWordSaveStatus(save: save)
    finish(enabled: true)
  }

  @ViewBuilder private var rewriting: some View {
    let problems = listing.problems(number)
    AdminAgentListingFields(
      listing: Binding(
        get: { listing },
        set: { next in
          guard next != listing else { return }
          listing = next
          if next.problems(number).isEmpty { keep(path, ["listing": next.body(number)]) }
        }),
      version: number, problems: problems)
    AdminAgentWordSaveStatus(save: save)
    finish(enabled: problems.isEmpty)
  }

  private func keep(_ path: String, _ change: [String: Any]) {
    save.soon {
      try await AdminAgentStoreWords.explained(adminText("agentStore.publish.saveError")) {
        try await session.patch(path, change)
      }
    }
  }

  private func finish(enabled: Bool) -> some View {
    AdminAgentButton(
      adminText("agentStore.publish.doneEditing"), variant: .primary, busy: save.state == .saving, enabled: enabled
    ) {
      Task {
        guard await save.settle() else { return }
        mode = .reading
        attempt += 1
        changed()
      }
    }
  }
}

/// Something the check stopped at, where it is, and what the publisher may do about it.
private struct AdminAgentFinding: View {
  let finding: ChatValue
  let text: String
  let editable: Bool
  let busy: Bool
  let edit: () -> Void
  let exclude: (() -> Void)?
  let decide: (Bool) -> Void
  @State private var passage = false
  @State private var reason = false
  /// Something is only kept once the words it is about were looked at.
  @State private var seen = false

  private var requirement: String { finding["requirement"].text }
  private var kept: Bool { finding["decision"] != .null }

  private var facts: String {
    var parts = [
      requirement == "fix"
        ? adminText("agentStore.publish.requirementFix")
        : requirement == "decide"
          ? adminText("agentStore.publish.requirementDecide") : adminText("agentStore.publish.requirementNote"),
      adminText("agentStore.publish.line", ["line": AdminAgentWords.number(finding["line"].count)]),
    ]
    if kept {
      let date = AdminAgentWords.day(finding["decision"]["keptAt"].text)
      parts.append(
        finding["decision"]["byViewer"].yes
          ? adminText("agentStore.publish.keptByYou", ["date": date])
          : adminText("agentStore.publish.keptBySomeone", ["date": date]))
    }
    return AdminAgentWords.joined(parts)
  }

  var body: some View {
    AdminAgentNote(
      AdminAgentStoreWords.finding(finding), title: facts,
      tone: requirement == "fix" ? .danger : requirement == "decide" && !kept ? .warning : .info
    ) {
      if editable, requirement == "fix" {
        NessieButton(adminText("agentStore.publish.editText"), size: .compact, action: edit).disabled(busy)
        if let exclude {
          NessieButton(adminText("agentStore.publish.leaveItemOut"), size: .compact, action: exclude).disabled(busy)
        }
      }
      if editable, kept || requirement == "decide" {
        NessieButton(
          kept ? adminText("agentStore.publish.undo") : adminText("agentStore.publish.keep"),
          variant: kept ? .secondary : .primary, size: .compact
        ) { decide(!kept) }
        .disabled(busy || (!kept && !seen))
      }
    }
    if editable, requirement == "decide", !kept, !seen {
      AdminAgentLine(adminText("agentStore.publish.keepHelp"), role: .caption)
    }
    NessieDisclosure(
      passage ? adminText("agentStore.publish.hidePassage") : adminText("agentStore.publish.showPassage"),
      isExpanded: $passage
    ) {
      NessieCodeBlock(AdminAgentPublishItem.passage(text, finding), wraps: true).nessiePageMargin()
    }
    .onChange(of: passage) { if passage { seen = true } }
    if !finding["rationale"].text.isEmpty {
      NessieDisclosure(adminText("agentStore.publish.whyFlagged"), isExpanded: $reason) {
        AdminAgentLine(finding["rationale"].text)
      }
    }
  }
}
