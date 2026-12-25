import NessieUI
import SwiftUI

/// `/projects/:projectId/docs*` — the project's documents: a space, a folder of it, or one page.
struct ProjectDocsPage: View {
  let api: ChatAPI
  let route: ProjectsRoute
  let navigate: (String) -> Void

  var body: some View {
    DocsPlaceScreen(api: api, place: DocsPlace.of(route.path), address: route.path, navigate: navigate)
  }
}

/// The part of Docs both route families share: a space being browsed, or one page.
struct DocsPlaceScreen: View {
  let api: ChatAPI
  let place: DocsPlace?
  /// The whole address: it may name one saved version of a file, or one page of a wireframe.
  let address: String
  let navigate: (String) -> Void

  var body: some View {
    switch place {
    case .browse(let owner): DocsBrowser(api: api, owner: owner, navigate: navigate)
    case .page(let id, let owner):
      DocsPageScreen(
        api: api, pageID: id, owner: owner, pin: DocsPin.of(address), file: DocsPlace.packageFile(in: address, of: id),
        navigate: navigate)
    default:
      NessieScreen {
        NessieEmptyState(docsText("state.cannotOpen"), icon: .document)
      }
      .navigationTitle(projectsText("navigation.tileLabels.docs"))
    }
  }
}
