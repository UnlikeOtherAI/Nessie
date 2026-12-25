import NessieUI
import SwiftUI

/// One page by id, shown as what it is: a folder's contents, a document, or a kind this app cannot open yet.
struct DocsPageScreen: View {
  let api: ChatAPI
  let pageID: String
  var owner: DocsOwner?
  var pin: DocsPin?
  /// The page of a wireframe the address opens.
  var file: String?
  let navigate: (String) -> Void

  @State private var page: DocsPage?
  @State private var failure: String?
  @State private var revision = 0
  /// The title of an unwritten wikilink that was tapped.
  @State private var creating: String?

  var body: some View {
    Group {
      if let page {
        shown(page)
      } else {
        NessieScreen {
          if let failure {
            NessieErrorState(failure, retry: { revision += 1 })
          } else {
            NessieSkeleton(.detail)
          }
        }
      }
    }
    .modifier(DocsWikilinkCreate(api: api, spaceID: page?.spaceID ?? "", title: $creating, navigate: navigate))
    .task(id: revision) { await reload() }
  }

  @ViewBuilder private func shown(_ page: DocsPage) -> some View {
    switch page.kind {
    case "folder":
      DocsBrowser(api: api, owner: owner ?? .space(page.spaceID), folder: page, navigate: navigate)
    case "document":
      DocsDocumentScreen(api: api, pageID: page.id, open: follow)
    case "file":
      DocsFileScreen(api: api, page: page, pin: pin, navigate: navigate, changed: {
        api.noteMutation()
        revision += 1
      }, create: { creating = $0 })
      .modifier(ClientsInboxLive(
        api: api, key: "docs-file:" + pageID, interval: 60, events: ["directory.updated"]
      ) { await reload() })
    case "spreadsheet":
      DocsSheetScreen(api: api, page: page, navigate: navigate, changed: {
        api.noteMutation()
        revision += 1
      })
      .id(page.id)
    case "package":
      DocsWireframeScreen(api: api, page: page, file: file, navigate: navigate, changed: {
        api.noteMutation()
        revision += 1
      })
      .id(page.id)
      .modifier(ClientsInboxLive(
        api: api, key: "docs-package:" + pageID, interval: 60, events: ["directory.updated"]
      ) { await reload() })
    default:
      DocsUnopenedScreen(api: api, page: page, navigate: navigate, changed: {
        api.noteMutation()
        revision += 1
      })
      .id(page.id)
    }
  }

  private func follow(_ destination: DocsDestination) {
    switch destination {
    case .address(let address): navigate(address)
    case .createPage(let title): creating = title
    }
  }

  @MainActor private func reload() async {
    failure = nil
    if page == nil { page = DocsAPI.cachedPage(api, id: pageID) }
    do {
      let loaded = try await DocsAPI.page(api, id: pageID)
      guard !Task.isCancelled, api.isActive else { return }
      page = loaded
      if let projectID = owner?.projectID {
        await projectsClearAttention(api: api, projectID: projectID, kind: .knowledge)
      }
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      if DocsAPI.withdrawn(error) { page = nil }
      failure = (error as? ChatFailure)?.message ?? docsText("error.documentLoad")
    }
  }
}
