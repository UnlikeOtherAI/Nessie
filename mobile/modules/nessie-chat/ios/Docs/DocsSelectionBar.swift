import NessieUI
import SwiftUI

/// What can be done with several pages at once, above the list they are picked from.
struct DocsSelectionBar: View {
  let rows: [DocsPage]
  @Binding var selection: Set<String>
  let writable: Bool
  let ask: (DocsRequest) -> Void
  let done: () -> Void

  private var chosen: [DocsPage] { rows.filter { selection.contains($0.id) } }

  var body: some View {
    VStack(spacing: NessieSpace.s8) {
      NessieNotice(docsText("selection.count", ["count": String(chosen.count)]), tone: .info)
      NessieButton(docsText("action.selectAll"), fullWidth: true) { selection = Set(rows.map(\.id)) }
      if writable, chosen.count == 1, let page = chosen.first {
        NessieButton(docsText("action.rename"), icon: .pencil, fullWidth: true) { ask(.rename(page)) }
      }
      if chosen.count == 1, let page = chosen.first {
        NessieButton(docsText("info.title"), icon: .info, fullWidth: true) { ask(.info(page)) }
      }
      if !chosen.isEmpty {
        NessieButton(docsText("action.download"), icon: .download, fullWidth: true) { ask(.download(chosen)) }
        NessieButton(docsText("action.moveOrCopy"), icon: .folder, fullWidth: true) { ask(.move(chosen)) }
        if writable {
          NessieButton(docsText("action.delete"), icon: .trash, destructive: true, fullWidth: true) {
            ask(.delete(chosen))
          }
        }
      }
      NessieButton(docsText("action.done"), variant: .primary, fullWidth: true, action: done)
    }
    .nessiePageMargin()
  }
}
