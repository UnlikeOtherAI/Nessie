import NessieUI
import SwiftUI

/// Live progress: whether agents may show it on this person's phones, and what is there now, each with
/// Stop. It is started by asking an agent, so the words say how (docs/standards/live-progress.md).
struct AdminNotificationsLive: View {
  let session: AdminSession
  /// Moves when the preferences change: switching it off takes away what is there.
  let version: Int
  let allowed: Binding<Bool>
  let isBusy: Bool
  let pushOn: Bool
  @StateObject var runner = AdminPersonalRunner()

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s12) {
      NessieSection(
        adminText("settings.notifications.live.title"),
        footer: adminText("settings.notifications.live.description")
      ) {
        NessieSwitchRow(
          adminText("settings.notifications.live.allow"),
          detail: adminText("settings.notifications.live.allowDescription"), isOn: allowed,
          isBusy: isBusy || !pushOn)
      }
      AdvancedRead(
        key: "live-progress", version: version + runner.version,
        failure: adminText("settings.notifications.live.loadFailed"), every: 10,
        load: { try await session.get("/api/v1/messaging/live-progress").items }, content: { list($0) })
      AdminPersonalProblem(message: runner.error)
    }
  }

  @ViewBuilder private func list(_ records: [ChatValue]) -> some View {
    if records.isEmpty {
      AdminPersonalHint(text: adminText("settings.notifications.live.empty"))
    } else {
      NessieSection(adminText("settings.notifications.live.now")) {
        ForEach(records, id: \.id) { record in
          HStack(spacing: NessieSpace.s0) {
            NessieListRow(name(record), subtitle: standing(record)) { session.open(record["path"].text) }
            NessieButton(
              adminText("settings.notifications.live.stop"), size: .compact, isLoading: runner.busy == record.id
            ) { stop(record) }
            .disabled(runner.isBusy)
            .accessibilityLabel(adminText("settings.notifications.live.stopLabel", ["name": name(record)]))
            .padding(.trailing, NessieSpace.s16)
          }
        }
      }
    }
  }

  /// What a person calls it by: the work's own name, or how many tickets it is.
  private func name(_ record: ChatValue) -> String {
    let title = record["content"]["title"].text
    if !title.isEmpty { return title }
    let tickets = record["ticketCount"].count
    return tickets > 0
      ? AdvancedCopy.adminCount("settings.notifications.live.ticketCount", tickets)
      : adminText("settings.notifications.live.checklist")
  }

  /// Whose work it is and how it stands.
  private func standing(_ record: ChatValue) -> String {
    let content = record["content"]
    let agent = record["agentName"].text
    if content == .null { return agent + " · " + adminText("settings.notifications.live.starting") }
    var parts = [agent, adminText("settings.notifications.live.state." + content["state"].text)]
    if content["total"].count > 0 {
      let counted = [
        "done": AdvancedCopy.number(Double(content["done"].count)),
        "total": AdvancedCopy.number(Double(content["total"].count)),
      ]
      parts.append(
        content["parts"].text == "tickets"
          ? adminText("settings.notifications.live.tickets", counted)
          : adminText("settings.notifications.live.steps", counted))
    }
    parts.append(step(content))
    return parts.filter { !$0.isEmpty }.joined(separator: " · ")
  }

  /// The step or board column the work is at; a built-in column is named in the app's language.
  private func step(_ content: ChatValue) -> String {
    let key = content["detailKey"].text
    return key.isEmpty ? content["detail"].text : adminText("projects.boardNames.column." + key)
  }

  private func stop(_ record: ChatValue) {
    runner.run(record.id, failure: adminText("settings.notifications.live.stopFailed")) {
      try await session.post("/api/v1/messaging/live-progress/" + adminSegment(record.id) + "/stop")
    }
  }
}
