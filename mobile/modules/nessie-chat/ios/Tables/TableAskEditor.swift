import NessieUI
import SwiftUI

/// The inside of Ask a question (`AskPanel`). The server drafts a query from the words; the person
/// reads what it will do, then runs it. Nothing here touches the list until Run. A count or a total
/// with no grouping answers in the sheet.
struct TableAskEditor: View {
  @ObservedObject var model: TablePageModel
  let client: TablesClient
  let tableID: String
  /// Opens the bar's sheet a person builds the question in by hand.
  let buildByHand: () -> Void
  /// Opens the same sheet on the drafted query's filter.
  let changeIt: (TableQueryDocument) -> Void
  /// Export the rows an answer counted.
  let exportRows: (TableExportTarget) -> Void
  let onClose: () -> Void

  private enum Phase {
    case idle, working, drafted, cannot, unavailable, failed
  }

  @State private var text = ""
  @State private var phase: Phase = .idle
  /// What Run will run: the query the model drafted.
  @State private var plan: TableQueryDocument?
  /// Why the model could not answer, or why the request failed.
  @State private var reason: String?
  /// The answer a count or a total left in the sheet, with the filter and search it counted.
  @State private var answer: [String] = []
  @State private var counted: TableQueryDocument?
  @State private var countedRows: Int?

  private var question: String { text.trimmingCharacters(in: .whitespacesAndNewlines) }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      NessieFormField(tablesText("query.ask.question"), isRequired: true) {
        NessieTextArea(tablesText("query.ask.placeholder"), text: $text, minLines: 3, maxLines: 6)
          .onChange(of: text) { _, _ in
            // Editing the question brings back the unasked state.
            if phase != .idle { phase = .idle }
            answer = []
            counted = nil
          }
      }
      if phase == .working {
        NessieSpinner(tablesText("query.ask.working"))
      } else {
        NessieButton(tablesText("query.ask.ask"), icon: .sparkles, variant: .primary) {
          Task { await ask() }
        }
        .disabled(question.isEmpty)
      }
      result
    }
    .nessiePageMargin()
  }

  @ViewBuilder private var result: some View {
    if !answer.isEmpty {
      ForEach(Array(answer.enumerated()), id: \.offset) { _, line in
        Text(line).nessieText(.body, .ink)
      }
      NessieButtonRow {
        if let counted {
          NessieButton(tablesText("transfer.export.theseRows")) {
            exportRows(.query(counted, count: countedRows))
          }
        }
        NessieButton(tablesText("query.ask.showRows")) { showRows() }
        if let counted {
          NessieButton(tablesText("query.ask.changeIt")) { changeIt(counted) }
        }
      }
    } else if phase == .drafted, let plan {
      ForEach(Array(tablesReadBack(plan, model.fields).enumerated()), id: \.offset) { _, line in
        Text(line).nessieText(.body, .ink)
      }
      NessieButtonRow {
        NessieButton(tablesText("query.ask.run"), variant: .primary) { Task { await run(plan) } }
        NessieButton(tablesText("query.ask.changeIt")) { changeIt(plan) }
        NessieButton(tablesText("query.ask.buildByHand"), action: buildByHand)
      }
    } else if phase == .cannot {
      Text(reason ?? "").nessieText(.body, .ink)
      NessieButton(tablesText("query.ask.buildByHand"), action: buildByHand)
    } else if phase == .unavailable {
      Text(tablesText("query.ask.unavailable")).nessieText(.body, .inkMuted)
      NessieButton(tablesText("query.ask.buildByHand"), action: buildByHand)
    } else if phase == .failed {
      NessieErrorState(reason ?? tablesText("refusals.generic"), layout: .inline, retry: { Task { await ask() } })
    }
  }

  /// Plain language in, a query document out; nothing is run.
  private func ask() async {
    guard !question.isEmpty else { return }
    phase = .working
    answer = []
    counted = nil
    do {
      let draft = try await client.draft(tableID, question)
      guard !Task.isCancelled, client.api.isActive else { return }
      switch draft {
      case .drafted(let query):
        plan = query
        phase = .drafted
      case .cannot(let why):
        reason = why
        phase = .cannot
      case .unavailable:
        phase = .unavailable
      }
    } catch {
      guard !Task.isCancelled, client.api.isActive else { return }
      reason = tablesRefusalMessage(tablesRefusalRead(of: error))
      phase = .failed
    }
  }

  /// Run: a count or a total answers here; anything else is what the list shows.
  private func run(_ query: TableQueryDocument) async {
    if tablesAnswersInPanel(query) {
      do {
        let result = try await client.query(tableID, query)
        guard !Task.isCancelled, client.api.isActive else { return }
        if case .aggregate(let groups, _, _, _) = result, let group = groups.first {
          answer = tablesAnswerLines(query, group: group, model.fields)
          countedRows = Self.rows(query, group)
          counted = query
        } else {
          answer = [tablesCount("query.answer.count", 0, ["formatted": "0"])]
          countedRows = 0
          counted = query
        }
      } catch {
        guard !Task.isCancelled, client.api.isActive else { return }
        reason = tablesRefusalMessage(tablesRefusalRead(of: error))
        phase = .failed
      }
      return
    }
    model.parts = tablePartsFromQuery(query, hidden: model.parts.hidden)
    onClose()
  }

  /// How many rows a count counted; nil when the answer is a figure of another kind (`answeredCount`).
  private static func rows(_ query: TableQueryDocument, _ group: [String: TableCellValue]) -> Int? {
    guard case .aggregate(let aggregate) = query, let metric = aggregate.metrics.first,
      metric.operation == "count", case .number(let value)? = group[metric.id]
    else { return nil }
    return Int(value)
  }

  /// The rows a count counted: its filter and its search, and nothing else.
  private func showRows() {
    guard let counted else { return }
    model.parts = TableQueryParts(
      filter: counted.filter, order: [], hidden: model.parts.hidden, summary: nil,
      search: counted.search ?? "")
    onClose()
  }
}
