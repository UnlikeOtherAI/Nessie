import NessieUI
import SwiftUI

/// A reader without Admin may still open the entitled conversation behind a to-do.
struct ChatTodoSummary: View {
  let api: ChatAPI
  let title: String
  let detail: String
  let thread: String
  let navigate: (String) -> Void
  @State private var room: String?

  var body: some View {
    Group {
      if let room {
        NessieListRow(title, subtitle: detail, accessory: .chevron) {
          navigate("/channels/" + room + "/threads/" + thread + "?tab=messages")
        }
      } else {
        NessieListRow(title, subtitle: detail)
      }
    }
    .task(id: [api.generation, thread]) {
      room = nil
      guard !thread.isEmpty,
        let linked = try? await api.get("/api/v1/agents/threads/" + thread + "/conversation"),
        !Task.isCancelled, linked.id == thread, !linked["channel"].id.isEmpty
      else { return }
      room = linked["channel"].id
    }
  }
}
