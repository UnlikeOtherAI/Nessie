// Stands in for BasicChatSurface.swift, whose A2UI packages only the app's own build resolves.
import SwiftUI

struct BasicChatSurface {
  let id: String
  init?(_ envelope: ChatValue) { return nil }
}

struct BasicChatCard: View {
  let surface: BasicChatSurface
  var body: some View { EmptyView() }
}
