import NessieUI
import SwiftUI

/// A room whose administrators' posts always reach everybody says so above the conversation, as the web does.
struct ChatAnnouncementNote: View {
  let channel: ChatValue

  var body: some View {
    if channel["type"].text == "standard", channel["mandatoryAnnouncements"].yes {
      NessieNotice(
        L("Admin announcements alert the team, except guests and the author. These alerts are always on."), tone: .info)
        .padding(.horizontal, NessieSpace.s12)
    }
  }
}

/// Whether the post whose replies are open asks for confirmation. The page's bar is named after it.
struct ChatAnnouncementRoot: PreferenceKey {
  static let defaultValue = false
  static func reduce(value: inout Bool, nextValue: () -> Bool) { value = value || nextValue() }
}
