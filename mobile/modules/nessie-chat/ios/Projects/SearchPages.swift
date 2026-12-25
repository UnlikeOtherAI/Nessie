import Foundation
import NessieUI
import SwiftUI

/// `/search` — one search across every kind, grouped, with what was not searched said plainly.
struct GlobalSearchNativePage: View {
  let api: ChatAPI
  let navigate: (String) -> Void

  @State private var query: String
  @State private var mode: String
  @State private var found = SearchFound()
  @State private var failed = false
  @State private var searching = false
  @State private var more: [String: SearchKindMore] = [:]
  @State private var generation = 0
  @State private var attempt = 0

  /// The order the web lists kinds in (`SEARCH_KINDS`).
  private static let kinds = [
    "ticket", "message", "document", "channel", "project", "person", "agent", "app", "memory",
    "mail_message", "mail_thread", "crm_record"
  ]
  private static let modeKey = "nessie.search.mode"

  init(api: ChatAPI, initialQuery: String, initialMode: String?, navigate: @escaping (String) -> Void) {
    self.api = api
    self.navigate = navigate
    _query = State(initialValue: initialQuery)
    let asked = initialMode ?? UserDefaults.standard.string(forKey: Self.modeKey) ?? "fulltext"
    _mode = State(initialValue: asked == "semantic" ? "semantic" : "fulltext")
  }

  private var term: String { String(query.trimmingCharacters(in: .whitespacesAndNewlines).prefix(200)) }

  var body: some View {
    NessieScreen(surface: .grouped) {
      NessieSearchField(text: $query, placeholder: projectsText("search.placeholder"))
        .nessiePageMargin()
      NessieSegmentedControl(
        projectsText("search.modeLabel"),
        selection: $mode,
        options: [
          NessieOption("fulltext", projectsText("search.fulltext")),
          NessieOption("semantic", projectsText("search.semantic"))
        ]
      )
      .nessiePageMargin()
      Text(L(mode == "semantic"
        ? "Hybrid search keeps full-text matches and adds meaning-based results where content has embeddings."
        : "Full text finds the words you entered, without meaning-based expansion."))
        .nessieText(.footnote, .inkMuted)
        .nessiePageMargin()
      results
    }
    .navigationTitle(projectsText("search.title"))
    .onChange(of: mode) { _, value in UserDefaults.standard.set(value, forKey: Self.modeKey) }
    .task(id: term + "|" + mode + "|" + String(attempt)) {
      try? await Task.sleep(nanoseconds: 250_000_000)
      if !Task.isCancelled { await search() }
    }
  }

  @ViewBuilder private var results: some View {
    if term.count < 2 {
      NessieEmptyState(projectsText("search.enterQuery"), icon: .search)
    } else if failed {
      NessieErrorState(projectsText("search.searchFailed")) { attempt += 1 }
    } else if found.query != term || found.mode != mode || (searching && found.hits.isEmpty) {
      NessieSpinner(L("Searching…"))
    } else {
      ForEach(coverageLines, id: \.kind) { line in
        Text(line.text)
          .nessieText(.footnote, line.warning ? .warningText : .inkMuted)
          .nessiePageMargin()
      }
      if found.hits.isEmpty { NessieEmptyState(projectsText("search.noResults"), icon: .search) }
      ForEach(Self.kinds.filter { !hits($0).isEmpty }, id: \.self) { kind in group(kind) }
    }
  }

  @ViewBuilder private func group(_ kind: String) -> some View {
    let label = kindLabel(kind)
    let extra = more[kind]
    NessieSectionHeader(label)
    ForEach(hits(kind) + (extra?.hits ?? []), id: \.self) { hit in
      SearchHitCard(hit: hit, query: found.query, navigate: navigate)
    }
    if extra?.expired == true {
      NessieNotice(L("These more-results have expired."), tone: .warning).nessiePageMargin()
      NessieButton(L("Start again"), variant: .secondary) { more[kind] = nil }.nessiePageMargin()
    } else if extra?.failed == true {
      NessieErrorState(projectsText("search.searchFailed")) { Task { await loadMore(kind) } }
    } else if extra.map({ !$0.opened || $0.next != nil }) ?? hasMore(kind) {
      NessieButton(
        String(format: L("More %@"), label), variant: .secondary, isLoading: extra?.loading == true
      ) { Task { await loadMore(kind) } }
      .nessiePageMargin()
    }
  }

  private func hits(_ kind: String) -> [ChatValue] {
    found.hits.filter { $0["card"]["ref"]["kind"].text == kind }
  }

  private func kindLabel(_ kind: String) -> String { projectsText("search.kinds." + kind) }

  private func hasMore(_ kind: String) -> Bool {
    found.coverage.contains { $0["kind"].text == kind && $0["more"].yes }
  }

  private var coverageLines: [SearchCoverageLine] {
    found.coverage.compactMap { entry in
      let kind = entry["kind"].text
      let name = kindLabel(kind)
      switch entry["state"].text {
      case "partial":
        let silent = entry["sources"].items.filter { $0["state"].text != "searched" }.map { $0["label"].text }
        let text = silent.isEmpty
          ? String(format: L("Showing partial results from %@: some matches could not be checked."), name)
          : String(
            format: L("Showing partial results from %1$@: %2$@ did not answer."), name,
            silent.joined(separator: ", "))
        return SearchCoverageLine(kind: kind, text: text, warning: true)
      case "timed_out":
        let text = String(format: L("%@ took too long to answer and was left out."), name)
        return SearchCoverageLine(kind: kind, text: text, warning: true)
      case "unavailable":
        return SearchCoverageLine(kind: kind, text: String(format: L("%@ could not be reached."), name), warning: true)
      case "not_connected":
        let text = String(format: L("%@ is not connected yet."), name)
        return SearchCoverageLine(kind: kind, text: text, warning: false)
      case "not_offered" where entry["reason"].text == "section_disabled":
        let text = String(format: L("%@ is not searched because its section is turned off for you."), name)
        return SearchCoverageLine(kind: kind, text: text, warning: false)
      default:
        return nil
      }
    }
  }

  private func path(_ term: String, _ extra: String) -> String {
    let wire = mode == "semantic" ? "hybrid" : "lexical"
    return "/api/v1/messaging/search?query=" + ClientsLink.segment(term) + "&mode=" + wire + extra
  }

  private func search() async {
    generation += 1
    let current = generation
    more = [:]
    failed = false
    let asked = term
    guard asked.count >= 2 else {
      found = SearchFound()
      searching = false
      return
    }
    searching = true
    do {
      let response = try await api.get(path(asked, ""))
      guard current == generation, api.isActive else { return }
      found = SearchFound(
        query: asked, mode: mode, hits: response["hits"].items, coverage: response["coverage"].items)
    } catch {
      guard current == generation, !Task.isCancelled, api.isActive else { return }
      failed = true
    }
    searching = false
  }

  private func loadMore(_ kind: String) async {
    var state = more[kind] ?? SearchKindMore()
    guard !state.loading else { return }
    let current = generation
    state.loading = true
    state.failed = false
    more[kind] = state
    var extra = "&kinds=" + kind + "&perKind=20"
    if let next = state.next { extra += "&cursor=" + ClientsLink.segment(next) }
    do {
      let response = try await api.get(path(found.query, extra))
      guard current == generation, api.isActive else { return }
      let known = Set((hits(kind) + state.hits).map { $0["card"]["ref"]["id"].text })
      state.hits += response["hits"].items.filter { !known.contains($0["card"]["ref"]["id"].text) }
      let next = response["next"].text
      state.next = next.isEmpty ? nil : next
      state.opened = true
    } catch {
      guard current == generation, api.isActive else { return }
      if (error as? ChatFailure)?.code == "SEARCH_CURSOR_INVALID" {
        state.expired = true
      } else {
        state.failed = true
      }
    }
    state.loading = false
    more[kind] = state
  }
}

private struct SearchFound {
  var query = ""
  var mode = ""
  var hits: [ChatValue] = []
  var coverage: [ChatValue] = []
}

private struct SearchKindMore {
  var hits: [ChatValue] = []
  var next: String?
  var opened = false
  var loading = false
  var failed = false
  var expired = false
}

private struct SearchCoverageLine {
  let kind: String
  let text: String
  let warning: Bool
}

/// One admitted card with the words that were typed set bold.
private struct SearchHitCard: View {
  let hit: ChatValue
  let query: String
  let navigate: (String) -> Void

  private var icon: NessieIconName {
    switch hit["card"]["ref"]["kind"].text {
    case "ticket": return .squareCheck
    case "message": return .message
    case "document": return .fileText
    case "channel": return .channel
    case "project": return .folder
    case "person": return .person
    case "agent": return .bot
    case "app": return .apps
    case "memory": return .note
    case "mail_message": return .mailboxes
    case "mail_thread": return .mail
    case "crm_record": return .contacts
    default: return .search
    }
  }

  var body: some View {
    let card = hit["card"]
    let destination = card["destination"].text
    let title = card["title"].text
    let passage = hit["passage"]["text"].text
    let context = card["context"].text
    Button {
      navigate(destination)
    } label: {
      NessieCard {
        HStack(alignment: .top, spacing: NessieSpace.s12) {
          NessieIcon(icon, size: .lg, role: .link)
          VStack(alignment: .leading, spacing: NessieSpace.s2) {
            NessieRichText(highlighted(title))
            if repeats(passage, title) == false {
              NessieRichText(highlighted(passage))
            }
            if !context.isEmpty { Text(context).nessieText(.footnote, .inkMuted) }
          }
          .multilineTextAlignment(.leading)
          Spacer(minLength: NessieSpace.s0)
        }
      }
    }
    .buttonStyle(.plain)
    .disabled(destination.isEmpty)
    .nessiePageMargin()
  }

  /// A lexical hit on a title often quotes the title back; that second line adds nothing.
  private func repeats(_ passage: String, _ title: String) -> Bool {
    let line = { (text: String) in
      text.split(whereSeparator: \.isWhitespace).joined(separator: " ").lowercased()
    }
    return passage.isEmpty || line(passage) == line(title)
  }

  /// Literal, case-insensitive marks on the typed words, as the web draws them.
  private func highlighted(_ text: String) -> [NessieRichRun] {
    let terms = query.split(whereSeparator: \.isWhitespace).map(String.init).filter { $0.count >= 2 }
    var runs: [NessieRichRun] = []
    var rest = text[...]
    while !rest.isEmpty {
      let matches = terms.compactMap { rest.range(of: $0, options: .caseInsensitive) }
      guard let first = matches.min(by: { $0.lowerBound < $1.lowerBound }) else { break }
      if first.lowerBound > rest.startIndex { runs.append(NessieRichRun(String(rest[..<first.lowerBound]))) }
      runs.append(NessieRichRun(String(rest[first]), bold: true))
      rest = rest[first.upperBound...]
    }
    if !rest.isEmpty { runs.append(NessieRichRun(String(rest))) }
    return runs
  }
}
