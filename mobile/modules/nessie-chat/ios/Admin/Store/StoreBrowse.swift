import NessieUI
import SwiftUI

/// The store's shelves: search, audience and category narrowing, one shelf per category the server counted.
struct StoreBrowse: View {
  let session: AdminSession
  let install: (StoreInstallTarget) -> Void
  @State private var search = ""
  @State private var query = ""
  @State private var category = "all"
  @State private var audience = "all"
  @State private var answer: ChatValue?
  @State private var more: [ChatValue] = []
  @State private var applied = ""
  @State private var failure: String?
  @State private var shelfFailure = false
  @State private var loadingMore = false
  @State private var attempt = 0

  private var key: String { [query, category, audience, String(attempt)].joined(separator: "\u{1}") }

  private func path(offset: Int) -> String {
    var parts: [String] = []
    if !query.isEmpty { parts.append("query=" + StoreText.encoded(query)) }
    if category != "all" { parts.append("category=" + StoreText.encoded(category)) }
    if audience != "all" { parts.append("audience=" + StoreText.encoded(audience)) }
    if offset > 0 { parts.append("offset=" + String(offset)) }
    return StoreText.listings + (parts.isEmpty ? "" : "?" + parts.joined(separator: "&"))
  }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      filters
      if let answer {
        results(answer)
      } else if let failure {
        NessieErrorState(failure, retry: { attempt += 1 })
      } else {
        NessieSpinner()
      }
    }
    .task(id: key) { await read() }
  }

  @ViewBuilder private var filters: some View {
    StoreBlock {
      NessieSearchField(
        text: $search, placeholder: adminText("agentStore.store.searchPlaceholder"), onSubmit: submit)
      if !search.isEmpty {
        NessieLink(adminText("agentStore.store.clearSearch")) {
          search = ""
          query = ""
        }
      }
    }
    NessieChipStrip {
      ForEach(["all", "global", "organization", "team"], id: \.self) { value in
        NessieChip(audienceName(value), isSelected: audience == value) { audience = value }
      }
    }
    StoreBlock {
      NessieSelect(
        adminText("agentStore.store.categoryLabel"), selection: $category, options: categoryOptions)
    }
  }

  private var categoryOptions: [NessieOption<String>] {
    var options = [NessieOption("all", adminText("agentStore.store.allCategories"))]
    for row in answer?["categories"].items ?? [] where row["count"].count > 0 {
      let name = categoryName(row["category"].text)
      options.append(NessieOption(row["category"].text, name + " (" + String(row["count"].count) + ")"))
    }
    if category != "all" && !options.contains(where: { $0.value == category }) {
      options.append(NessieOption(category, categoryName(category)))
    }
    return options
  }

  private func categoryName(_ category: String) -> String {
    adminText("agentStore.category." + category)
  }

  private func audienceName(_ value: String) -> String {
    let name: String
    switch value {
    case "global": name = adminText("agentStore.store.audienceGlobal")
    case "organization": name = adminText("agentStore.store.audienceOrganization")
    case "team": name = adminText("agentStore.store.audienceTeam")
    default: name = adminText("agentStore.store.audienceAll")
    }
    let count = answer?["audienceCounts"][value]
    guard let count, count != .null else { return name }
    return name + " (" + String(count.count) + ")"
  }

  private func submit() {
    let value = StoreText.trimmed(search)
    query = value.count >= 2 ? value : ""
  }

  @ViewBuilder private func results(_ answer: ChatValue) -> some View {
    let listings = answer["listings"].items
    let categories = answer["categories"].items.filter { $0["count"].count > 0 }
    let shelves = category == "all" ? categories : categories.filter { $0["category"].text == category }
    let searching = !applied.isEmpty
    let empty = searching ? listings.isEmpty : shelves.isEmpty
    if searching {
      StoreRecruits(session: session, query: applied)
      if !listings.isEmpty {
        let total = categories.reduce(0) { $0 + $1["count"].count }
        NessieSection(StoreText.adminPlural("agentStore.store.results", total, ["query": applied])) {
          ForEach(listings, id: \.id) { entry in card(entry) }
        }
        if listings.count < total {
          StoreNote(adminText("agentStore.store.truncated", ["shown": String(listings.count)]))
        }
      }
    } else {
      ForEach(shelves, id: \.self) { shelf in shelfSection(shelf, listings) }
      StoreRecruits(session: session, query: "")
    }
    if empty { emptyState(answer["audienceCounts"]["all"].count, searching: searching) }
    if !searching { StoreBuiltInAgents(session: session) }
  }

  @ViewBuilder private func shelfSection(_ shelf: ChatValue, _ listings: [ChatValue]) -> some View {
    let name = shelf["category"].text
    let total = shelf["count"].count
    let focused = category == name
    let rows = listings.filter { $0["category"].text == name } + (focused ? more : [])
    NessieSection(categoryName(name) + " (" + String(total) + ")") {
      ForEach(rows, id: \.id) { entry in card(entry) }
    }
    StoreBlock {
      if focused {
        if shelfFailure {
          NessieNotice(
            adminText("agentStore.store.loadShelfError", ["category": categoryName(name)]), tone: .danger
          ) {}
        }
        if total > rows.count {
          NessieButton(
            adminText("agentStore.store.loadMore", ["count": String(total - rows.count)]), fullWidth: true,
            isLoading: loadingMore
          ) {
            Task { await loadMore(rows.count) }
          }
        }
        NessieLink(adminText("agentStore.store.showLess")) { category = "all" }
      } else if total > rows.count {
        NessieLink(adminText("agentStore.store.showAll", ["count": String(total)])) { category = name }
      }
    }
  }

  @ViewBuilder private func card(_ entry: ChatValue) -> some View {
    StorePortraitRow(
      api: session.api, name: entry["name"].text, picture: entry["avatarUrl"].text,
      subtitle: cardDetail(entry), accessory: .chevron,
      action: { session.open("/admin/agent-store/" + adminSegment(entry["slug"].text)) })
    if !entry["installedHere"].yes {
      StoreBlock {
        NessieLink(adminText("agentStore.card.add"), icon: .plus) {
          install(StoreInstallTarget(slug: entry["slug"].text, name: entry["name"].text))
        }
      }
    }
  }

  private func cardDetail(_ entry: ChatValue) -> String {
    let counts = entry["counts"]
    let parts = ["procedures", "examples", "lessons", "documents"].compactMap { kind -> String? in
      let count = counts[kind].count
      guard count > 0 else { return nil }
      return StoreText.adminPlural("agentStore.card." + kind, count)
    }
    let knows = parts.isEmpty ? adminText("agentStore.card.instructionsOnly") : parts.joined(separator: " · ")
    var added = ""
    if entry["installedHere"].yes {
      added = adminText("agentStore.card.inThisTeam")
    } else if entry["installCount"] != .null {
      added = StoreText.adminPlural("agentStore.card.addedBy", entry["installCount"].count)
    }
    return StoreText.joined(
      [entry["role"].text, entry["summary"].text, knows, storeTrust(entry["audience"].text), added], "\n")
  }

  private func emptyKind(_ visible: Int, searching: Bool) -> String {
    if visible == 0 { return "nothing" }
    if searching { return "query" }
    if category != "all" { return "category" }
    return audience == "all" ? "nothing" : audience
  }

  @ViewBuilder private func emptyState(_ visible: Int, searching: Bool) -> some View {
    let kind = emptyKind(visible, searching: searching)
    NessieEmptyState(emptyTitle(kind)) {
      if kind != "nothing" {
        NessieButton(adminText("agentStore.store.showEverything"), variant: .secondary) {
          search = ""
          query = ""
          category = "all"
          audience = "all"
        }
      }
    }
  }

  private func emptyTitle(_ kind: String) -> String {
    switch kind {
    case "query": return adminText("agentStore.store.emptyQuery", ["query": applied])
    case "category": return adminText("agentStore.store.emptyCategory")
    case "global": return adminText("agentStore.store.emptyGlobal")
    case "organization": return adminText("agentStore.store.emptyOrganization")
    case "team": return adminText("agentStore.store.emptyTeam")
    default: return adminText("agentStore.store.emptyNothing")
    }
  }

  @MainActor private func read() async {
    let asked = query
    failure = nil
    do {
      let value = try await session.get(path(offset: 0))
      try Task.checkCancellation()
      answer = value
      applied = asked
      more = []
      failure = nil
      shelfFailure = false
    } catch {
      guard !Task.isCancelled else { return }
      // A previous result belongs to different filters. Offer the same retry
      // as on first entry, keeping the current filters above it.
      answer = nil
      failure = adminText("agentStore.store.loadError")
    }
  }

  @MainActor private func loadMore(_ offset: Int) async {
    guard !loadingMore else { return }
    loadingMore = true
    defer { loadingMore = false }
    let asked = key
    do {
      let value = try await session.get(path(offset: offset))
      guard asked == key else { return }
      more += value["listings"].items
      shelfFailure = false
    } catch {
      if asked == key { shelfFailure = true }
    }
  }
}

/// What stands behind a listing, from its audience alone.
func storeTrust(_ audience: String) -> String {
  switch audience {
  case "global": return adminText("agentStore.trust.reviewed")
  case "organization": return adminText("agentStore.trust.organization")
  case "team": return adminText("agentStore.trust.team")
  default: return adminText("agentStore.trust.notListed")
  }
}
