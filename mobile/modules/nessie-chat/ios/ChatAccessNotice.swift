import NessieUI
import SwiftUI

/// The line a private channel writes when an agent or a person asks for access to it, and when it
/// is given. Any member of a protected channel can give it, as on the web.
struct ChatAccessNotice: View {
  static let events: Set<String> = ["requested", "requestClosed", "granted"]

  @EnvironmentObject private var palette: ChatPalette
  let api: ChatAPI
  let channelID: String
  let message: ChatValue
  let canGrant: Bool
  let granted: () -> Void

  @State private var busy = false
  @State private var done = false
  @State private var failure: String?

  private var event: String { message["metadata"]["channelAccess"].text }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s6) {
      Text(line).font(.footnote).foregroundStyle(palette.textMuted)
      if event == "requested" && canGrant {
        NessieButton(L("Grant access"), size: .compact, isLoading: busy) { Task { await grant() } }
          .disabled(done)
      }
      if let failure { Text(failure).font(.caption).foregroundStyle(palette.danger) }
    }
    .frame(maxWidth: .infinity, alignment: .leading)
    .padding(.horizontal, 18).padding(.vertical, 6)
  }

  private var line: String {
    let actor = message["author"]["displayName"].text
    let name = actor.isEmpty ? L("Member") : actor
    let said: String
    switch event {
    case "granted":
      let requester = message["metadata"]["requesterName"].text
      said = String(
        format: L("%1$@ granted %2$@ access to this channel."), name, requester.isEmpty ? L("Member") : requester)
    case "requested":
      said = String(format: L("%@ requested access to this channel. Any channel member can grant access."), name)
    default:
      said = String(format: L("%@ requested access to this channel."), name)
    }
    guard let date = chatDate(message.transcriptTime) else { return said }
    return said + " " + ChatTranscript.clock(date)
  }

  private func grant() async {
    guard !busy else { return }
    busy = true
    failure = nil
    defer { busy = false }
    do {
      _ = try await api.get(
        "/api/v1/messaging/channels/" + ClientsLink.segment(channelID) + "/access-requests/"
          + ClientsLink.segment(message.id) + "/grant", "POST", [:])
      done = true
      granted()
    } catch {
      failure = L("Something went wrong. Try again.")
    }
  }
}
