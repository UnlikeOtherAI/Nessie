import NessieUI
import SwiftUI

/// The item whose text is open in a sheet.
struct StoreItemTarget: Equatable {
  let id: String
  let title: String
}

/// `/admin/agent-store/:slug`: one listing, what it carries, and adding it to the team.
struct StoreListingScreen: View {
  let session: AdminSession
  let slug: String
  @State private var tab: String
  @State private var group: String
  @State private var item: StoreItemTarget?
  @State private var installing: Bool
  @State private var listing: ChatValue?
  @State private var missing = false
  @State private var failure: String?
  @State private var revision = 0

  init(session: AdminSession, slug: String) {
    self.session = session
    self.slug = slug
    _tab = State(initialValue: session.query["tab"] ?? "about")
    _group = State(initialValue: session.query["group"] ?? "")
    _installing = State(initialValue: session.query["install"] == slug || session.query["add"] == "true")
  }

  private var path: String { StoreText.listings + "/" + adminSegment(slug) }

  var body: some View {
    AdminScreen(
      title: listing?["name"].text ?? adminText("agentStore.listing.fallbackTitle"), path: session.route.path
    ) {
      VStack(alignment: .leading, spacing: NessieSpace.s16) {
        if missing {
          NessieEmptyState(adminText("agentStore.listing.notFound")) {}
        } else if let listing {
          if let failure { NessieNotice(failure, tone: .danger).nessiePageMargin() }
          content(listing)
        } else if let failure {
          NessieErrorState(failure, retry: { revision += 1 })
        } else {
          NessieSpinner()
        }
      }
      .task(id: revision) { await read() }
    }
    .nessieSheet(
      item?.title ?? "", isPresented: Binding(get: { item != nil }, set: { if !$0 { item = nil } }), size: .large
    ) {
      if let item { StoreItemText(session: session, slug: slug, itemID: item.id) }
    }
    .nessieSheet(
      StoreInstallTarget(slug: slug, name: listing?["name"].text ?? "").title(team: session.viewer.teamName),
      isPresented: $installing, size: .large
    ) {
      if let listing, listing["status"].text == "listed", listing["viewer"]["canInstall"].yes {
        StoreInstallForm(session: session, slug: slug, close: { installing = false })
      } else if listing != nil {
        NessieNotice(adminText("agentStore.listing.cannotCreate"), tone: .warning) {}.nessiePageMargin()
      } else {
        NessieSpinner()
      }
    }
  }

  private var tabs: [NessieTab<String>] {
    var tabs = [
      NessieTab("about", adminText("agentStore.listing.tabAbout")),
      NessieTab("inside", adminText("agentStore.listing.tabInside")),
      NessieTab("checks", adminText("agentStore.listing.tabChecks")),
      NessieTab("versions", adminText("agentStore.listing.tabVersions"))
    ]
    if let listing, listing["manage"] != .null {
      tabs.append(NessieTab("manage", adminText("agentStore.listing.tabManage")))
    }
    return tabs
  }

  private var shownTab: String { tabs.contains { $0.value == tab } ? tab : "about" }

  @ViewBuilder private func content(_ listing: ChatValue) -> some View {
    StoreListingHeader(session: session, listing: listing)
    byline(listing)
    adding(listing)
    NessieTabStrip(
      selection: Binding(
        get: { shownTab },
        set: {
          tab = $0
          group = ""
        }),
      tabs: tabs)
    switch shownTab {
    case "inside": inside
    case "checks":
      StoreChecksSection(
        listing: listing,
        showItem: { item = StoreItemTarget(id: $0, title: $1) },
        showInstructions: { open(group: "instructions") })
    case "versions": versions(listing)
    case "manage":
      StoreListingManage(session: session, listing: listing, changed: { revision += 1 })
    default:
      StoreAboutSection(session: session, listing: listing, showGroup: { open(group: $0) })
    }
  }

  private func open(group: String) {
    self.group = group
    tab = "inside"
  }

  private func publication(_ listing: ChatValue) -> String {
    let publisher = listing["publisherName"].text
    let published = listing["publishedAt"].text
    guard !published.isEmpty else { return "" }
    let by = publisher.isEmpty ? "" : adminText("agentStore.listing.publishedBy", ["name": publisher])
    guard listing["version"] != .null else { return by }
    let line = adminText(
      "agentStore.listing.versionLine",
      ["date": StoreText.date(published), "number": String(listing["version"].count)])
    return StoreText.joined([by, line])
  }

  @ViewBuilder private func byline(_ listing: ChatValue) -> some View {
    let text = publication(listing)
    if !text.isEmpty {
      StoreBlock { NessieNotice(text, tone: .neutral) {} }
    }
  }

  @ViewBuilder private func adding(_ listing: ChatValue) -> some View {
    let installs = listing["installs"].items
    let canAdd = listing["viewer"]["canInstall"].yes
    if listing["status"].text != "listed" {
      StoreNote(adminText("agentStore.listing.notListedNotice"))
    } else {
      if !installs.isEmpty {
        NessieSection(adminText("agentStore.listing.inTeamAs")) {
          ForEach(installs, id: \.self) { agent in
            NessieListRow(
              agent["agentName"].text, leading: .icon(.bot), accessory: .chevron,
              action: { session.open("/admin/agents/" + adminSegment(agent["agentId"].text)) })
          }
        }
      }
      StoreBlock {
        NessieButton(
          installs.isEmpty ? adminText("agentStore.listing.addToTeam") : adminText("agentStore.listing.addAnother"),
          variant: installs.isEmpty ? .primary : .secondary, fullWidth: true
        ) {
          installing = true
        }
        .disabled(!canAdd)
        if !canAdd { NessieNotice(adminText("agentStore.listing.cannotCreate"), tone: .neutral) {} }
      }
    }
    if listing["installCount"] != .null {
      StoreNote(StoreText.adminPlural("agentStore.card.addedBy", listing["installCount"].count))
    }
  }

  private var inside: some View {
    StoreLoad(
      key: "items",
      load: { try await session.get(path + "/items") },
      failure: { _ in adminText("agentStore.listing.insideLoadError") }
    ) { data in
      StoreInsideSection(items: data["items"].items, group: group) { entry in
        item = StoreItemTarget(id: entry.id, title: entry["title"].text)
      }
    }
  }

  private func versions(_ listing: ChatValue) -> some View {
    NessieSection {
      ForEach(listing["versions"].items.sorted { $0["number"].count > $1["number"].count }, id: \.self) { version in
        let note = version["changeNote"].text
        NessieListRow(
          adminText(
            "agentStore.listing.versionRow",
            ["date": StoreText.date(version["publishedAt"].text), "number": String(version["number"].count)]),
          subtitle: note.isEmpty ? nil : note,
          meta: version["current"].yes
            ? adminText("agentStore.listing.versionCurrent")
            : adminText("agentStore.listing.versionReplaced"),
          subtitleLines: 12)
      }
    }
  }

  @MainActor private func read() async {
    do {
      let answer = try await session.get(path)
      try Task.checkCancellation()
      listing = answer
      failure = nil
      missing = false
    } catch {
      guard !Task.isCancelled else { return }
      if (error as? ChatFailure)?.code == "AGENT_STORE_LISTING_NOT_FOUND" || (error as? ChatFailure)?.status == 404 {
        missing = true
      } else {
        failure = adminText("agentStore.listing.loadError")
      }
    }
  }
}

/// The whole text of one item of a listing.
private struct StoreItemText: View {
  let session: AdminSession
  let slug: String
  let itemID: String

  var body: some View {
    StoreLoad(
      key: itemID,
      load: {
        try await session.get(
          StoreText.listings + "/" + adminSegment(slug) + "/items/" + adminSegment(itemID))
      },
      failure: { _ in adminText("agentStore.listing.itemLoadError") }
    ) { data in
      StoreCodeText(text: data["text"].text)
    }
  }
}
