import NessieUI
import SwiftUI

/// The doorways under a page: who can see it, its discussion, its versions and its history.
struct DocsExtras: View {
  let api: ChatAPI
  let page: DocsPage
  let writable: Bool
  var open: (DocsDestination) -> Void = { _ in }
  /// Called after a comment was written.
  var discussed: () -> Void = {}
  /// Called after an older version was brought back.
  let changed: () -> Void

  private enum Shown { case sharing, comments, versions, activity }

  @State private var shown: Shown?

  var body: some View {
    NessieSection {
      NessieListRow(docsText("share.menu"), leading: .icon(.share), accessory: .chevron) { shown = .sharing }
      NessieListRow(docsText("comments.title"), leading: .icon(.message), accessory: .chevron) { shown = .comments }
      NessieListRow(docsText("versions.title"), leading: .icon(.history), accessory: .chevron) { shown = .versions }
      NessieListRow(docsText("activity.title"), leading: .icon(.list), accessory: .chevron) { shown = .activity }
    }
    .nessieSheet(docsText("share.title", ["title": page.title]), isPresented: presented(.sharing), size: .large) {
      DocsSharingSheet(api: api, page: page) { follow(.address($0)) }
    }
    .nessieSheet(docsText("comments.title"), isPresented: presented(.comments), size: .large) {
      DocsCommentsSheet(api: api, page: page, writable: writable, changed: discussed)
    }
    .nessieSheet(docsText("versions.title"), isPresented: presented(.versions), size: .large) {
      DocsVersionsSheet(api: api, page: page, writable: writable) {
        shown = nil
        changed()
      }
    }
    .nessieSheet(docsText("activity.title"), isPresented: presented(.activity), size: .large) {
      DocsActivitySheet(api: api, pageID: page.id)
    }
  }

  private func presented(_ kind: Shown) -> Binding<Bool> {
    Binding(get: { shown == kind }, set: { if !$0, shown == kind { shown = nil } })
  }

  private func follow(_ destination: DocsDestination) {
    shown = nil
    open(destination)
  }
}
