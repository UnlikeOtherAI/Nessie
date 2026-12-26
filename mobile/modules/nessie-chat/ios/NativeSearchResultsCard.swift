import SwiftUI

private extension ChatValue {
  /// The value as it goes back to the server, numbers staying numbers.
  var investigationWire: Any {
    switch self {
    case .object(let values): return values.mapValues(\.investigationWire)
    case .array(let values): return values.map(\.investigationWire)
    case .string(let value): return value
    case .number(let value): return Int(exactly: value).map { $0 as Any } ?? value
    case .flag(let value): return value
    case .null: return NSNull()
    }
  }
}

private struct SearchView: Equatable {
  let page: Int
  let query: String
  var navigationReceipt: String?

  var key: String { String(page) + "\n" + query }
}

/// A page of web results. The posted page is in the message; other pages and related searches are searches
/// the reader asks for, run and attributed to them.
struct SearchResultsCard: View {
  @EnvironmentObject private var palette: ChatPalette
  let card: ChatCardContext

  @State private var view: SearchView?
  @State private var pages: [String: ChatValue] = [:]
  @State private var loading = false
  @State private var failed = false
  @State private var selected: String?
  @State private var evidence: ChatValue?
  @State private var question = ""
  @State private var refreshing = false
  @State private var refreshFailed = false

  private static let lastPage = 10

  private var posted: ChatValue { card.metadata["webSearch"] }

  private var isPosted: Bool {
    view.map { $0.page == posted["page"].count && $0.query == posted["query"].text } ?? true
  }

  private var shown: ChatValue? { isPosted ? posted : view.flatMap { pages[$0.key] } }
  private var page: Int { view?.page ?? posted["page"].count }
  private var query: String { view?.query ?? posted["query"].text }
  private var canAsk: Bool { !card.message["requiresConfirmation"].yes }

  var body: some View {
    ChatCardShell {
      ChatCardHeader(eyebrow: L("Web search"), title: query, pill: (shown ?? posted)["provider"].text)
      if let shown {
        results(shown)
      } else if failed {
        Text(String(format: L("That page could not be loaded. Try again, or go back to page %@."),
          String(posted["page"].count)))
          .font(.caption).foregroundStyle(palette.danger)
        ChatCardLink(title: posted["query"].text + " · " + pageName(posted["page"].count)) {
          show(SearchView(page: posted["page"].count, query: posted["query"].text))
        }
      } else {
        Text(L("Searching…")).font(.caption).foregroundStyle(palette.textMuted)
      }
      pager
    }
  }

  private var pager: some View {
    HStack {
      Button(L("‹ Previous")) { show(SearchView(page: page - 1, query: query)) }
        .disabled(shown == nil || page <= 1 || loading)
      Spacer()
      Text(pageName(page)).font(.caption).foregroundStyle(palette.textMuted)
      Spacer()
      Button(L("Next ›")) { show(SearchView(page: page + 1, query: query)) }
        .disabled(shown?["hasMore"].yes != true || page >= Self.lastPage || loading)
    }
    .font(.subheadline).tint(palette.link).frame(minHeight: 44)
  }

  private func pageName(_ number: Int) -> String { String(format: L("Page %lld"), Int64(number)) }

  @ViewBuilder private func results(_ search: ChatValue) -> some View {
    answer(search)
    let rows = search["results"].items
    ForEach(Array(rows.enumerated()), id: \.offset) { index, result in
      resultRow(result)
      let receipt = search["pageReceipts"]["results"].items.dropFirst(index).first?.text ?? ""
      if canAsk && (isPosted || !receipt.isEmpty) {
        ChatCardLink(title: L("Ask about this result")) { toggle(result, receipt: receipt) }
          .accessibilityLabel(String(format: L("Ask about %@"), result["title"].text))
          .disabled(refreshing)
      }
      if selected == result["url"].text { editor(search, index: index) }
    }
    if rows.isEmpty {
      Text(L("No results on this page.")).font(.caption).foregroundStyle(palette.textMuted)
    }
    if let selected, !rows.contains(where: { $0["url"].text == selected }) { editor(search, index: nil) }
    let related = search["related"].items.map(\.text).filter { !$0.isEmpty }
    if !related.isEmpty {
      Text(L("Related searches")).font(.caption.weight(.semibold)).foregroundStyle(palette.textMuted)
      ForEach(related, id: \.self) { next in
        ChatCardLink(title: next) { show(SearchView(page: 1, query: next)) }.disabled(loading)
      }
    }
  }

  private func toggle(_ result: ChatValue, receipt: String) {
    let url = result["url"].text
    refreshFailed = false
    if selected == url {
      selected = nil
      evidence = nil
      question = ""
    } else {
      selected = url
      evidence = receipt.isEmpty ? nil : .object(["result": result, "receipt": .string(receipt)])
    }
  }

  /// The picked result as the page being shown has it, with the receipt that vouches for it.
  private func currentEvidence(_ search: ChatValue, index: Int?) -> ChatValue? {
    guard let index, evidence != nil,
      let receipt = search["pageReceipts"]["results"].items.dropFirst(index).first?.text else { return nil }
    return .object(["result": search["results"].items[index], "receipt": .string(receipt)])
  }

  @ViewBuilder private func editor(_ search: ChatValue, index: Int?) -> some View {
    if let url = selected {
      let current = currentEvidence(search, index: index)
      EvidenceQuestion(
        card: card,
        selection: [
          "kind": "search", "messageId": card.message.id, "url": url, "page": page, "query": query
        ],
        paged: evidence.map { picked in
          PagedQuestion(
            selected: picked, current: current, refreshing: refreshing, refreshFailed: refreshFailed,
            refresh: { if let current { Task { await refresh(current) } } })
        },
        question: $question)
        .id(url)
    }
  }

  private func show(_ next: SearchView) {
    var next = next
    next.navigationReceipt = shown?["pageReceipts"]["navigation"].items.first {
      $0["page"].count == next.page && $0["query"].text == next.query
    }?["receipt"].text
    selected = nil
    evidence = nil
    refreshFailed = false
    view = next
    failed = false
    if !isPosted && pages[next.key] == nil { Task { await load(next) } }
  }

  private func request(_ target: SearchView, source: [String: Any]) async throws -> ChatValue {
    var from: [String: Any] = ["threadId": card.message["threadId"].text, "messageId": card.message.id]
    from.merge(source) { _, new in new }
    let body: [String: Any] = [
      "query": target.query, "page": target.page, "count": posted["count"].count, "source": from
    ]
    return try await card.api.get("/api/v1/integrations/web-search?response=envelope", "POST", body)
  }

  private func load(_ target: SearchView) async {
    loading = true
    defer { loading = false }
    do {
      let source: [String: Any] = target.navigationReceipt.map { ["navigationReceipt": $0] } ?? [:]
      let found = try await request(target, source: source)
      guard card.api.isActive else { return }
      pages[target.key] = found
    } catch {
      guard card.api.isActive, view == target else { return }
      failed = true
    }
  }

  private func refresh(_ current: ChatValue) async {
    guard !refreshing else { return }
    refreshing = true
    refreshFailed = false
    evidence = current
    let target = SearchView(page: page, query: query)
    defer { refreshing = false }
    do {
      let found = try await request(target, source: ["refreshEvidence": current.investigationWire])
      guard card.api.isActive else { return }
      pages[target.key] = found
      view = target
    } catch {
      guard card.api.isActive else { return }
      refreshFailed = true
    }
  }

  @ViewBuilder private func answer(_ search: ChatValue) -> some View {
    let panel = search["knowledgePanel"]
    let text = search["answer"].text.isEmpty ? panel["description"].text : search["answer"].text
    if !text.isEmpty {
      let source = search["answerSource"].isObject ? search["answerSource"] : panel
      VStack(alignment: .leading, spacing: 4) {
        if !panel["title"].text.isEmpty {
          Text(panel["title"].text).font(.caption.weight(.semibold)).foregroundStyle(palette.text)
        }
        Text(text).font(.subheadline).foregroundStyle(palette.text)
        if let url = chatCardWebURL(source["url"].text) {
          Link(source["title"].text.isEmpty ? url.absoluteString : source["title"].text, destination: url)
            .font(.caption).foregroundStyle(palette.link)
        }
      }.padding(8).frame(maxWidth: .infinity, alignment: .leading)
        .background(palette.surface, in: RoundedRectangle(cornerRadius: 8))
    }
  }

  private func resultRow(_ result: ChatValue) -> some View {
    VStack(alignment: .leading, spacing: 2) {
      if !result["source"].text.isEmpty {
        Text(result["source"].text).font(.caption2).foregroundStyle(palette.textMuted).lineLimit(1)
      }
      if let url = chatCardWebURL(result["url"].text) {
        Link(result["title"].text, destination: url).font(.subheadline.weight(.medium))
          .foregroundStyle(palette.link).multilineTextAlignment(.leading)
      } else {
        Text(result["title"].text).font(.subheadline.weight(.medium)).foregroundStyle(palette.text)
      }
      let line = [result["date"].text, result["snippet"].text].filter { !$0.isEmpty }.joined(separator: " — ")
      if !line.isEmpty { Text(line).font(.caption).foregroundStyle(palette.textMuted) }
    }
  }
}

/// The evidence behind a question about a paged result: what was picked and what that page says now.
struct PagedQuestion {
  let selected: ChatValue
  let current: ChatValue?
  let refreshing: Bool
  let refreshFailed: Bool
  let refresh: () -> Void
}

/// A question about one selected result or chart period. Picking never sends; only Ask does, into the thread.
struct EvidenceQuestion: View {
  @EnvironmentObject private var palette: ChatPalette
  let card: ChatCardContext
  let selection: [String: Any]
  var paged: PagedQuestion?
  @Binding var question: String

  @State private var attempt = (id: "", content: "")
  @State private var sending = false
  @State private var sent = false
  /// The receipt the server called expired: a refreshed one is not.
  @State private var expiredReceipt: String?
  @State private var failed = false

  private var receipt: String { paged?.current?["receipt"].text ?? "" }

  /// A receipt starts with the millisecond it runs out; the server still verifies it.
  private var deadline: Date? {
    receipt.split(separator: ".").first.flatMap { Double($0) }.map { Date(timeIntervalSince1970: $0 / 1000) }
  }

  var body: some View {
    if sent {
      Text(L("Question sent to the thread.")).font(.caption).foregroundStyle(palette.textMuted)
    } else {
      TimelineView(.periodic(from: .now, by: 30)) { tick in
        form(stale: expiredReceipt == receipt || deadline.map { $0 <= tick.date } == true)
      }
    }
  }

  private func form(stale: Bool) -> some View {
    VStack(alignment: .leading, spacing: 6) {
      Text(L("Your question")).font(.caption).foregroundStyle(palette.textMuted)
      TextField(L("Why this one?"), text: $question, axis: .vertical)
        .textFieldStyle(.roundedBorder).disabled(sending)
        .onChange(of: question) { _, next in if next.count > 1000 { question = String(next.prefix(1000)) } }
      if let paged, paged.current == nil {
        note(String(
          format: L("“%@” is no longer on this page. Choose another result to use your question."),
          paged.selected["result"]["title"].text))
      } else if let paged, stale {
        note(L("These results have expired. Refreshing runs another paid web search."))
        ChatCardLink(title: L("Refresh search"), action: paged.refresh).disabled(paged.refreshing || sending)
        if paged.refreshFailed { note(L("Couldn’t refresh the results. Your question is still here.")) }
      } else {
        let refreshed = paged.map { $0.current?["receipt"].text != $0.selected["receipt"].text } == true
        if refreshed, let paged {
          note(L(paged.current?["result"] == paged.selected["result"]
            ? "This result is still on the page."
            : "This result has changed. Review it before sending your question."))
        }
        ChatCardLink(title: L(refreshed ? "Confirm and ask" : "Ask")) { Task { await ask() } }
          .disabled(sending || paged?.refreshing == true)
      }
      if failed && !stale {
        Text(L("Couldn’t send your question. Reopen the source and try again."))
          .font(.caption).foregroundStyle(palette.danger)
      }
    }
  }

  private func note(_ text: String) -> some View {
    Text(text).font(.caption).foregroundStyle(palette.textMuted)
  }

  private func ask() async {
    guard !sending else { return }
    if let deadline, deadline <= Date() {
      expiredReceipt = receipt
      return
    }
    let typed = question.trimmingCharacters(in: .whitespacesAndNewlines)
    let content = typed.isEmpty ? L("Why this one?") : typed
    if attempt.content != content { attempt = (UUID().uuidString.lowercased(), content) }
    sending = true
    failed = false
    defer { sending = false }
    let root = card.message["rootMessageId"].text.isEmpty ? card.message.id : card.message["rootMessageId"].text
    var body: [String: Any] = [
      "content": content, "investigation": selection, "rootMessageId": root, "clientMessageId": attempt.id
    ]
    if let current = paged?.current { body["pagedEvidence"] = current.investigationWire }
    let agent = card.message["agentId"].text
    if !agent.isEmpty {
      var mention: [String: Any] = ["type": "agent", "agentId": agent]
      let principal = card.message["onBehalfOfUserId"].text
      if !principal.isEmpty { mention["principalUserId"] = principal }
      body["agentMentions"] = [mention]
    }
    do {
      _ = try await card.api.get(
        "/api/v1/messaging/threads/" + card.message["threadId"].text + "/messages", "POST", body)
      guard card.api.isActive else { return }
      sent = true
      question = ""
      card.navigate(card.threadPath + "/replies/" + root)
    } catch {
      guard card.api.isActive else { return }
      if (error as? ChatFailure)?.code == "SEARCH_EVIDENCE_EXPIRED" {
        expiredReceipt = receipt
      } else {
        failed = true
      }
    }
  }
}

/// Picks up to seven consecutive plotted periods of a chart to ask about.
struct ChartPeriodQuestion: View {
  @EnvironmentObject private var palette: ChatPalette
  let card: ChatCardContext
  let embedID: String
  let projection: ChatValue

  @State private var start: ChatValue?
  @State private var end: ChatValue?
  @State private var question = ""

  private struct Period {
    let index: Int
    let value: ChatValue
  }

  /// Distinct periods that have something plotted; a period drawn twice cannot name one point.
  private var periods: [Period] {
    let binding = projection["definition"]["binding"]
    let series = binding["series"].items.map { $0["key"].text }
    var seen: [ChatValue: Int] = [:]
    var found: [(period: Period, plotted: Bool)] = []
    for (index, row) in projection["dataset"]["rows"].items.enumerated() {
      let value = row[binding["x"].text]
      let text = value.scalarText
      guard !text.isEmpty, text.count <= 128 else { continue }
      seen[value, default: 0] += 1
      let plotted = series.contains { if case .number = row[$0] { return true } else { return false } }
      found.append((Period(index: index, value: value), plotted))
    }
    return found.filter { $0.plotted && seen[$0.period.value] == 1 }.map(\.period)
  }

  private func interval(from value: ChatValue, in periods: [Period]) -> [Period] {
    guard let first = periods.firstIndex(where: { $0.value == value }) else { return [] }
    let candidates = Array(periods[first...].prefix(7))
    let gap = candidates.enumerated().first { $0.element.index != candidates[0].index + $0.offset }
    return Array(candidates.prefix(gap?.offset ?? candidates.count))
  }

  var body: some View {
    let periods = periods
    let fetchedAt = projection["dataset"]["fetchedAt"].text
    if !periods.isEmpty, !fetchedAt.isEmpty, projection["definition"]["kind"].text == "timeseries" {
      Picker(L("Ask about a chart period"), selection: $start) {
        Text(L("Ask about a chart period")).tag(ChatValue?.none)
        ForEach(periods, id: \.index) { Text($0.value.scalarText).tag(ChatValue?.some($0.value)) }
      }
      .tint(palette.link)
      .onChange(of: start) { _, _ in end = nil }
      if let start {
        let options = interval(from: start, in: periods)
        let chosen = options.first { $0.value == end }?.value ?? start
        if options.count > 1 {
          Picker(L("Through"), selection: Binding(get: { chosen }, set: { end = $0 })) {
            ForEach(options, id: \.index) { Text($0.value.scalarText).tag($0.value) }
          }
          .tint(palette.link)
        }
        EvidenceQuestion(card: card, selection: selection(start, chosen, fetchedAt), question: $question)
          .id(start.scalarText + "\n" + chosen.scalarText)
      }
    }
  }

  private func selection(_ start: ChatValue, _ end: ChatValue, _ fetchedAt: String) -> [String: Any] {
    var selection: [String: Any] = [
      "kind": "chart", "messageId": card.message.id, "embedId": embedID, "fetchedAt": fetchedAt,
      "period": start.investigationWire
    ]
    if end != start { selection["endPeriod"] = end.investigationWire }
    return selection
  }
}
