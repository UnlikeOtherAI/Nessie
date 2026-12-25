import NessieUI
import SwiftUI

/// One place documents can be picked from: a space, or a folder somebody shared on its own.
private struct DocsPickPlace: Identifiable {
  let id: String
  let name: String
  let spaceID: String
  /// The shared folder's page, when only its subtree may be read.
  var rootID: String?
}

/// Browses to a document or a folder to link, as the web's picker: a place first, then what it holds.
/// With `only` set, just pages of that kind can be chosen.
struct DocsTicketBrowser: View {
  let api: ChatAPI
  let disabled: Bool
  var only: String?
  let link: (ChatValue) -> Void

  @State private var places: [DocsPickPlace] = []
  @State private var place: DocsPickPlace?
  @State private var pages: [DocsPage] = []
  @State private var trail: [DocsPage] = []
  @State private var loading = true
  @State private var failure: String?
  @State private var revision = 0
  /// The question the rows answer.
  @State private var read: [String]?

  var body: some View {
    Group {
      if let failure {
        NessieErrorState(failure, layout: .inline) { revision += 1 }
      }
      if loading {
        NessieSpinner()
      } else if let place {
        contents(place)
      } else {
        ForEach(places) { found in
          NessieListRow(
            found.name, leading: .icon(found.rootID == nil ? .folder : .share, tone: .accent), accessory: .chevron
          ) { place = found }
        }
      }
    }
    // Every row the group grows into starts this again; what is read is read once.
    .task(id: asked) { if read != asked { await load(asked) } }
  }

  @ViewBuilder private func contents(_ place: DocsPickPlace) -> some View {
    let folder = trail.last
    NessieListRow(folder?.title ?? place.name, leading: .icon(.chevronLeft, tone: .neutral)) { back() }
    if let folder, only == nil {
      NessieButton(docsText("ticket.link"), icon: .link, fullWidth: true) { link(folder.value) }
        .disabled(disabled)
        .nessiePageMargin()
    }
    ForEach(choices(in: folder?.id), id: \.id) { page in
      NessieListRow(
        page.title.isEmpty ? projectsText("common.activity.untitled") : page.title,
        leading: .icon(page.icon, tone: page.kind == "folder" ? .accent : .info),
        accessory: page.kind == "folder" ? .chevron : .none
      ) {
        if page.kind == "folder" { trail.append(page) } else if !disabled { link(page.value) }
      }
    }
  }

  /// What lies directly in a folder; nil is the top, which also takes a page whose folder is not listed.
  private func children(of parent: String?) -> [DocsPage] {
    let listing = DocsListing(spaceID: "", name: "", pages: pages, writable: false, manageable: false)
    return listing.children(of: parent)
  }

  private func choices(in folder: String?) -> [DocsPage] {
    children(of: folder).filter { only == nil || $0.kind == only || $0.kind == "folder" }
  }

  private func back() {
    // A shared folder is its own top: leaving it goes back to the places.
    if trail.count > (place?.rootID == nil ? 0 : 1) {
      trail.removeLast()
    } else {
      place = nil
      trail = []
      pages = []
    }
  }

  private var asked: [String] { [place?.id ?? "", String(revision)] }

  @MainActor private func load(_ question: [String]) async {
    loading = true
    defer { loading = false }
    do {
      if let place {
        let path = docsQuery(
          "/api/v1/knowledge/spaces/" + ClientsLink.segment(place.spaceID) + "/page-summaries",
          ["sharedRootPageId": place.rootID ?? ""])
        let found = try await api.get(path).items.compactMap { DocsPage($0) }
        guard !Task.isCancelled, api.isActive else { return }
        pages = found
        if trail.isEmpty, let root = found.first(where: { $0.id == place.rootID }) { trail = [root] }
      } else {
        let spaces = try await DocsAPI.everyRow(api, "/api/v1/knowledge/spaces", ["includePersonal": "true"])
        let shared = try await DocsAPI.everyRow(api, "/api/v1/knowledge/shared-with-me")
        guard !Task.isCancelled, api.isActive else { return }
        places = spaces.map { DocsPickPlace(id: $0.id, name: $0.label, spaceID: $0.id) }
          + shared.map {
            DocsPickPlace(id: "shared:" + $0.id, name: $0.label, spaceID: $0["home"]["spaceId"].text, rootID: $0.id)
          }
      }
      read = question
      failure = nil
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      failure = (error as? ChatFailure)?.message ?? docsText("error.documentLoad")
    }
  }
}
