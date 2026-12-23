import SwiftUI

/// A2UI's renderer is not part of a probe app, and no page a probe shows draws its cards.
struct BasicChatSurface {
  let id = ""
  init?(_ envelope: ChatValue) { return nil }
}

struct BasicChatCard: View {
  let surface: BasicChatSurface
  let openInWeb: (() -> Void)?
  var body: some View { EmptyView() }
}
