import NessieUI
import SwiftUI

/// A page of a kind this app does not know. What can be done with it from a list is here too.
struct DocsUnopenedScreen: View {
  let api: ChatAPI
  let page: DocsPage
  let navigate: (String) -> Void
  let changed: () -> Void

  @State private var writable = false
  @State private var mayTell = false
  @State private var request: DocsRequest?
  @Environment(\.dismiss) private var dismiss

  var body: some View {
    NessieScreen {
      NessieEmptyState(docsText("state.cannotOpen"), icon: page.icon)
    }
    .navigationTitle(page.title)
    .toolbar {
      NessieBarItems {
        NessieMoreButton(items: actions)
      }
    }
    .modifier(DocsActions(api: api, request: $request) { gone in
      if gone { dismiss() } else { changed() }
    })
    // Not knowing is not permission: the menu stays a reader's.
    .task(id: page.id) { writable = (try? await DocsAPI.canEdit(api, page: page)) ?? false }
    .task(id: page.spaceID) { mayTell = await DocsAPI.mayTellAgents(api, spaceID: page.spaceID) }
  }

  private var actions: [NessieMenuItem] {
    let tell = { navigate(DocsAPI.tellAgentAddress(page)) }
    return page.rowActions(writable: writable, tell: mayTell ? tell : nil) { request = $0 }
  }
}
