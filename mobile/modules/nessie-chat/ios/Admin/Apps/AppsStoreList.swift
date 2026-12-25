import NessieUI
import SwiftUI

/// The public store: search, the installed filter, a category, and the shelves.
struct AppsStoreList: View {
  let session: AdminSession
  let query: String
  @Binding var search: String
  let onAddCustom: () -> Void
  @AppStorage("nessie.admin.apps.filter") private var filter = "all"
  @State private var category = ""

  private var path: String {
    var parts: [String] = []
    if !query.isEmpty { parts.append("query=\(adminQuery(query))") }
    if !category.isEmpty { parts.append("category=\(adminQuery(category))") }
    if filter == "installed" { parts.append("installed=true") }
    return "/api/v1/integrations/apps" + (parts.isEmpty ? "" : "?" + parts.joined(separator: "&"))
  }

  var body: some View {
    AppsRead(
      session, key: path, fallback: adminText("apps.catalogue.loadError"), read: { try await session.get(path) }
    ) { answer, _ in
      VStack(alignment: .leading, spacing: NessieSpace.s16) {
        AppsAction(title: adminText("apps.catalogue.addCustom"), variant: .primary, action: onAddCustom)
        chips(answer)
        categorySelect(answer)
        results(answer)
        AppsAction(title: adminText("apps.catalogue.addCustom"), action: onAddCustom)
      }
    }
  }

  private func chips(_ answer: ChatValue) -> some View {
    NessieChipStrip {
      NessieChip(
        adminText("apps.catalogue.all"), isSelected: filter != "installed", count: answer["totalCount"].count
      ) { filter = "all" }
      NessieChip(
        adminText("apps.catalogue.installed"), isSelected: filter == "installed",
        count: answer["installedCount"].count
      ) { filter = "installed" }
    }
  }

  private func categorySelect(_ answer: ChatValue) -> some View {
    let options = [NessieOption("", adminText("apps.catalogue.allCategories"))]
      + answer["categories"].items.map {
        NessieOption($0["category"].text, "\(AppsCard.category($0["category"].text)) (\($0["count"].count))")
      }
    return NessieSelect(
      adminText("apps.catalogue.filterCategory"), selection: $category, options: options
    )
    .nessiePageMargin()
  }

  @ViewBuilder private func results(_ answer: ChatValue) -> some View {
    let apps = answer["apps"].items
    if !query.isEmpty {
      let matched = answer["categories"].items.reduce(0) { $0 + $1["count"].count }
      if apps.isEmpty {
        empty(answer)
      } else {
        NessieSectionHeader(
          AppsText.adminPlural("apps.catalogue.searchResults", matched, ["query": query]))
        NessieSection(
          footer: apps.count < matched
            ? adminText("apps.catalogue.truncation", ["shown": String(apps.count)]) : nil
        ) {
          ForEach(apps, id: \.id) { app in
            AppsCard.Row(session: session, app: app, provenance: provenance(app)) { connect(app) }
          }
        }
      }
    } else {
      let featured = category.isEmpty && filter != "installed" ? answer["featured"].items : []
      if !featured.isEmpty {
        NessieSection(adminText("apps.app.featured")) {
          ForEach(featured, id: \.id) { app in
            AppsCard.Row(session: session, app: app) { connect(app) }
          }
        }
      }
      if filter == "installed" && category.isEmpty {
        if apps.isEmpty {
          empty(answer)
        } else {
          AppsShelf(
            session: session, title: adminText("apps.catalogue.installed"), category: "", installed: true,
            first: apps, total: answer["installedCount"].count
          )
        }
      } else {
        let shelves = shelfList(answer)
        if shelves.isEmpty {
          empty(answer)
        } else {
          ForEach(shelves, id: \.category) { shelf in
            AppsShelf(
              session: session, title: AppsCard.category(shelf.category), category: shelf.category,
              installed: filter == "installed", first: shelf.apps, total: shelf.total
            )
            .id("\(shelf.category):\(filter)")
          }
        }
      }
    }
  }

  private struct Shelf {
    let category: String
    let apps: [ChatValue]
    let total: Int
  }

  private func shelfList(_ answer: ChatValue) -> [Shelf] {
    let apps = answer["apps"].items
    return answer["categories"].items.compactMap { entry -> Shelf? in
      let key = entry["category"].text
      if !category.isEmpty && key != category { return nil }
      let members = apps.filter { $0["primaryCategory"].text == key }
      if members.isEmpty { return nil }
      return Shelf(category: key, apps: members, total: max(entry["count"].count, members.count))
    }
  }

  private func connect(_ app: ChatValue) {
    session.open(AppsCard.path(app) + "?connect=true")
  }

  /// Why a result is in the list when its card does not show the words.
  private func provenance(_ app: ChatValue) -> String? {
    let needle = query.lowercased()
    func has(_ text: String) -> Bool { text.lowercased().contains(needle) }
    if has(app["displayName"].text) || has(app["name"].text) { return nil }
    if app["aliases"].appsStrings.contains(where: has) {
      return adminText("apps.catalogue.alsoKnownAs", ["query": query])
    }
    if has(app["vendor"].text) {
      if case .null = app["toolCount"] { return nil }
      return adminText("apps.catalogue.matchesPublisher", ["query": query])
    }
    if app["tags"].appsStrings.contains(where: has) {
      return adminText("apps.catalogue.matchesTags", ["query": query])
    }
    let categories = app["categories"].appsStrings + [app["primaryCategory"].text]
    if categories.map(AppsCard.category).contains(where: has) || has(app["shortDescription"].text) { return nil }
    return adminText("apps.catalogue.closeMatch", ["query": query])
  }

  @ViewBuilder private func empty(_ answer: ChatValue) -> some View {
    if answer["totalCount"].count == 0 {
      NessieEmptyState(adminText("apps.catalogue.catalogueEmpty"))
    } else if !query.isEmpty && filter == "installed" {
      NessieEmptyState(adminText("apps.catalogue.noInstalledMatches", ["query": query])) {
        NessieButton(adminText("apps.catalogue.searchAll")) { filter = "all" }
      }
    } else if !query.isEmpty {
      NessieEmptyState(adminText("apps.catalogue.noMatches", ["query": query])) {
        NessieButton(adminText("apps.catalogue.clearSearch")) { search = "" }
      }
    } else if filter == "installed" {
      NessieEmptyState(adminText("apps.catalogue.noneInstalled")) {
        NessieButton(adminText("apps.catalogue.browseAll")) { filter = "all" }
      }
    } else {
      NessieEmptyState(adminText("apps.catalogue.footerNudge"))
    }
  }
}

/// One shelf: four cards until it is opened, then the rest a page at a time.
struct AppsShelf: View {
  let session: AdminSession
  let title: String
  let category: String
  let installed: Bool
  let first: [ChatValue]
  let total: Int
  @State private var expanded = false
  @State private var more: [ChatValue] = []
  @State private var loading = false
  @State private var failed = false

  var body: some View {
    let all = first + more
    let shown = expanded ? all : Array(all.prefix(4))
    VStack(alignment: .leading, spacing: NessieSpace.s8) {
      NessieSection("\(title) · \(total)") {
        ForEach(shown, id: \.id) { app in
          AppsCard.Row(session: session, app: app) {
            session.open(AppsCard.path(app) + "?connect=true")
          }
        }
      }
      if failed {
        NessieErrorState(
          adminText("apps.catalogue.loadShelfError", ["category": title]), layout: .inline
        ) { load() }
      }
      if total > min(4, all.count) {
        AppsAction(
          title: expanded
            ? adminText("apps.catalogue.showLess")
            : adminText("apps.catalogue.showAll", ["count": String(total)])
        ) {
          expanded.toggle()
          if expanded && all.count < total { load() }
        }
      }
      if expanded && all.count < total && !failed {
        AppsAction(
          title: loading
            ? adminText("apps.catalogue.loading")
            : adminText("apps.catalogue.loadMore", ["count": String(total - all.count)]),
          loading: loading, action: load)
      }
    }
  }

  private func load() {
    guard !loading else { return }
    loading = true
    failed = false
    var parts = ["offset=\(first.count + more.count)"]
    if !category.isEmpty { parts.append("category=\(adminQuery(category))") }
    if installed { parts.append("installed=true") }
    Task {
      do {
        let answer = try await session.get("/api/v1/integrations/apps?" + parts.joined(separator: "&"))
        let known = Set((first + more).map(\.id))
        more += answer["apps"].items.filter { !known.contains($0.id) }
      } catch is CancellationError {
        loading = false
        return
      } catch {
        failed = true
      }
      loading = false
    }
  }
}
