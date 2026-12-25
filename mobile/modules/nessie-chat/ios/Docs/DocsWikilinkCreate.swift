import NessieUI
import SwiftUI

/// An unwritten `[[wikilink]]` offers to create its page in this space, as the web reader does.
struct DocsWikilinkCreate: ViewModifier {
  let api: ChatAPI
  let spaceID: String
  @Binding var title: String?
  let navigate: (String) -> Void

  @State private var toast: NessieToast?

  func body(content: Content) -> some View {
    content
      .nessieConfirm(
        docsText("wikilink.createDocument", ["title": title ?? ""]),
        isPresented: Binding(get: { title != nil }, set: { if !$0 { title = nil } }),
        confirmTitle: docsText("wikilink.create"), cancelTitle: docsText("wikilink.cancel"), destructive: false
      ) {
        if let title { Task { await create(title) } }
      }
      .nessieToast($toast)
  }

  @MainActor private func create(_ title: String) async {
    do {
      let created = try await DocsAPI.createPage(
        api, spaceID: spaceID, parentID: nil, kind: "document", title: title)
      api.noteMutation()
      navigate(DocsLinks.address(created.id))
    } catch {
      toast = NessieToast((error as? ChatFailure)?.message ?? docsText("error.actionFailed"))
    }
  }
}
