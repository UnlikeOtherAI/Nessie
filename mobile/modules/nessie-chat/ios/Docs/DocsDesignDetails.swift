import NessieUI
import SwiftUI

/// What is known about a website or wireframe besides its drawing, which has the screen: `about` it first, then who
/// is in it, who sees it, what was said about it, its versions and what happened to it.
struct DocsDesignDetails<About: View>: View {
  let api: ChatAPI
  let page: DocsPage
  let peers: [DocsPeer]
  let writable: Bool
  let open: (DocsDestination) -> Void
  let changed: () -> Void
  @ViewBuilder let about: About

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      about
      DocsPresenceSection(peers: peers)
      DocsExtras(api: api, page: page, writable: writable, open: open, changed: changed)
    }
  }
}

/// How a web page stands: its size and version, whether it is published, and the files kept with it.
struct DocsWebAbout: View {
  let api: ChatAPI
  let page: DocsPage
  let version: DocsVersion
  let writable: Bool
  let open: (DocsDestination) -> Void
  /// Called after something changed; true when the page is gone from where it was.
  let changed: (Bool) -> Void

  @State private var request: DocsRequest?

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      NessieSection {
        NessieListRow(
          docsDetails(DocsFiles.size(page.sizeBytes), DevTime.relative(page.updatedAt)),
          subtitle: docsText("versions.number", ["number": String(version.number)]), leading: .icon(page.icon),
          accessory: .pill(docsText("status." + page.status), tone: page.tone))
      }
      DocsReviewNotices(
        api: api, page: page, writable: writable, open: open, publish: { request = .publish(page) })
      NessieNotice(docsText("web.differs"), tone: .info).nessiePageMargin()
      DocsAttachments(api: api, page: page, writable: writable)
    }
    .modifier(DocsActions(api: api, request: $request, changed: changed))
  }
}
