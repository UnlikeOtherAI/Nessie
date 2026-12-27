import NessieUI
import OSLog
import SwiftUI

/// Epics named before the rest are only counted.
private let epicsShown = 5

/// Making tickets of findings: which epics they go into, seen before anything is made, and which board. The
/// server makes them in batches, worst first, so the count moves while it works; when it stops half way, what
/// was made stays and carrying on makes the rest.
struct ReviewImportSheet: View {
  let store: ReviewStore
  let findings: [ReviewFinding]
  /// Holds the sheet open while tickets are being made.
  @Binding var busy: Bool
  let close: () -> Void
  let openBoard: (String) -> Void

  private struct Made {
    let boardPath: String
    let tickets: Int
    let epics: Int
  }

  @State private var groupBy = ReviewGrouping.severity
  /// Nil until read, and when they cannot be; the server then uses the project's own default.
  @State private var boards: [ChatValue]?
  @State private var chosenBoard = ""
  @State private var count = 0
  @State private var failure = ""
  @State private var made: Made?

  private var boardID: String {
    if !chosenBoard.isEmpty { return chosenBoard }
    let board = boards?.first { $0["isDefault"].yes } ?? boards?.first
    return board?.id ?? ""
  }

  private var noBoard: Bool { boards?.isEmpty == true }
  private var started: Bool { busy || count > 0 }

  var body: some View {
    Group {
      if let made { done(made) } else { form }
    }
  }

  @ViewBuilder private func done(_ made: Made) -> some View {
    NessieEmptyState(
      projectsCount("deepTest.import.doneTitle", made.tickets),
      message: made.epics > 0
        ? projectsCount("deepTest.import.doneInEpics", made.epics)
        : deepText("import.doneText"),
      icon: .check)
    NessieButton(deepText("import.openBoard"), variant: .primary, fullWidth: true) { openBoard(made.boardPath) }
      .nessiePageMargin()
    NessieButton(deepText("import.close"), variant: .plain, fullWidth: true, action: close).nessiePageMargin()
  }

  @ViewBuilder private var form: some View {
    let epics = reviewGroups(findings, by: groupBy)
    preview
    NessieSection(deepText("import.epics")) {
      ForEach(ReviewGrouping.epicChoices, id: \.self) { each in
        NessieChoiceRow(deepText("import.by." + each.rawValue), isSelected: groupBy == each) { groupBy = each }
          .disabled(started)
      }
    }
    named(epics)
    boardChoice
    if noBoard { NessieNotice(deepText("import.noBoard"), tone: .warning).nessiePageMargin() }
    if started { progress }
    if !failure.isEmpty { NessieNotice(failure, tone: .danger).nessiePageMargin() }
    NessieButton(
      !failure.isEmpty && count > 0
        ? deepText("import.carryOn")
        : projectsCount("deepTest.triage.createSelected", findings.count),
      variant: .primary, fullWidth: true, isLoading: busy
    ) { Task { await run(epics) } }
      .disabled(noBoard)
      .nessiePageMargin()
      .interactiveDismissDisabled(busy)
  }

  @ViewBuilder private var preview: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s4) {
      Text(deepText("import.what")).nessieText(.heading, .ink)
      Text(deepText("import.text")).nessieText(.footnote, .inkMuted)
      HStack(spacing: NessieSpace.s8) {
        ForEach(reviewSeverityCounts(findings)) { each in
          NessiePill(
            deepText("projects.openCount", [
              "count": String(each.count), "severity": deepText("severity." + each.severity)
            ]), tone: deepSeverityTone(each.severity))
        }
      }
    }
    .nessiePageMargin()
    .task { await readBoards() }
  }

  @ViewBuilder private func named(_ epics: [ReviewGroup]) -> some View {
    if epics.isEmpty {
      Text(deepText("import.noEpics")).nessieText(.footnote, .inkMuted).nessiePageMargin()
    } else {
      NessieSection(
        projectsCount("deepTest.import.epicCount", epics.count),
        footer: epics.count > epicsShown
          ? projectsCount("deepTest.import.moreEpics", epics.count - epicsShown) : nil
      ) {
        ForEach(epics.prefix(epicsShown)) { epic in
          NessieValueRow(
            reviewEpicTitle(epic), value: projectsCount("deepTest.import.ticketCount", epic.findings.count))
        }
      }
    }
  }

  @ViewBuilder private var boardChoice: some View {
    if let boards, boards.count > 1 {
      let selection = Binding(get: { boardID }, set: { chosenBoard = $0 })
      NessieFormField(deepText("import.board")) {
        NessieSelect(
          deepText("import.board"), selection: selection,
          options: boards.map { NessieOption($0.id, projectsBoardName($0)) })
      }
      .nessiePageMargin()
      .disabled(started)
    }
  }

  private var progress: some View {
    let said = deepText("import.progress", ["done": String(count), "total": String(findings.count)])
    return VStack(alignment: .leading, spacing: NessieSpace.s4) {
      NessieProgressBar(value: Double(count) / Double(max(findings.count, 1)), label: said)
      Text(said).nessieText(.footnote, .inkMuted)
    }
    .nessiePageMargin()
  }

  @MainActor private func readBoards() async {
    do {
      let path = "/api/v1/tasks/projects/" + ClientsLink.segment(store.projectID) + "/boards"
      boards = try await store.api.get(path, forceNetwork: true).items
        .filter { $0["managedSourceId"].text.isEmpty && $0["archivedAt"].text.isEmpty }
    } catch {
      ProjectWriter.log.notice("The boards were not read: \(error.localizedDescription, privacy: .public)")
    }
  }

  @MainActor private func run(_ epics: [ReviewGroup]) async {
    guard !busy, !noBoard else { return }
    busy = true
    failure = ""
    defer { busy = false }
    // What an earlier try made is counted with this one's: the server does not make those again.
    let before = count
    let titles = Dictionary(epics.map { ($0.key, reviewEpicTitle($0)) }) { first, _ in first }
    var body: [String: Any] = ["epicTitles": titles, "groupBy": groupBy.rawValue]
    if !boardID.isEmpty { body["boardId"] = boardID }
    do {
      var tickets = 0
      var epicTasks: Set<String> = []
      var boardPath = ""
      for start in stride(from: 0, to: findings.count, by: 2000) {
        body["findingIds"] = findings[start..<min(start + 2000, findings.count)].map(\.id)
        var left = Int.max
        while left > 0 {
          let answer = try await store.api.get(store.path + "/findings/import", "POST", body)
          // The same request is repeated until none is left, so it has to get somewhere each time.
          guard answer["remaining"].count < left else { throw ChatFailure(message: deepText("import.failed")) }
          left = answer["remaining"].count
          tickets += answer["tickets"].items.count
          epicTasks.formUnion(answer["epics"].items.map { $0["taskId"].text })
          boardPath = answer["boardPath"].text
          count = before + tickets
        }
      }
      made = Made(boardPath: boardPath, tickets: count, epics: epicTasks.count)
    } catch {
      ProjectWriter.log.notice("Tickets were not created: \(error.localizedDescription, privacy: .public)")
      failure = (error as? ChatFailure)?.message ?? deepText("import.failed")
    }
  }
}
