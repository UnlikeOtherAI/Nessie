import NessieUI
import SwiftUI

/// The conversations the person has muted, each with the one thing to do about it.
struct AdminNotificationsMuted: View {
  let session: AdminSession
  @StateObject var runner = AdminPersonalRunner()
  @State var unmuted: String?

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s12) {
      NessieSectionHeader(adminText("settings.notifications.mutedLabel"))
      AdminPersonalLoad(
        key: "muted-\(runner.version)", failure: adminText("settings.notifications.mutedLoadFailed"),
        load: { try await session.get("/api/v1/messaging/channels") }
      ) { data in
        list(data.items.filter { $0["muted"].yes })
      }
      if let unmuted {
        AdminPersonalHint(text: adminText("settings.notifications.unmutedSuccess", ["name": unmuted]))
      }
      AdminPersonalProblem(message: runner.error)
    }
  }

  @ViewBuilder private func list(_ muted: [ChatValue]) -> some View {
    if muted.isEmpty {
      AdminPersonalHint(text: adminText("settings.notifications.mutedEmpty"))
    } else {
      NessieSection {
        ForEach(muted.sorted { $0["label"].text < $1["label"].text }, id: \.id) { channel in
          NessieListRow(
            adminText("settings.notifications.unmuteLabel", ["name": name(channel)]),
            accessory: runner.busy == channel.id ? .value(adminText("settings.notifications.unmuting")) : .none
          ) { unmute(channel) }
        }
      }
    }
  }

  private func name(_ channel: ChatValue) -> String {
    channel["type"].text == "dm" ? channel["label"].text : "#" + channel["label"].text
  }

  private func unmute(_ channel: ChatValue) {
    let label = name(channel)
    unmuted = nil
    runner.run(channel.id, failure: adminText("settings.notifications.unmuteFailed", ["name": label])) {
      try await session.patch(
        "/api/v1/messaging/channels/" + adminSegment(channel.id) + "/notifications", ["muted": false])
      unmuted = label
    }
  }
}
