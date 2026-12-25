import NessieUI
import SwiftUI

/// A private conversation the person may not read yet: its name, and the way to ask for access.
struct ChannelAccessDoor: View {
  let api: ChatAPI
  let channel: String
  @State private var entry: ChatValue?
  @State private var requesting = false
  @State private var problem: String?

  private var path: String {
    "/api/v1/messaging/channels/" + (channel.addingPercentEncoding(withAllowedCharacters: .alphanumerics
      .union(CharacterSet(charactersIn: "-_"))) ?? "")
  }

  var body: some View {
    Group {
      if let entry, entry["access"].text == "limited" {
        VStack(spacing: NessieSpace.s12) {
          Text(entry["label"].text).nessieText(.heading, .ink)
          if !entry["description"].text.isEmpty { Text(entry["description"].text).nessieText(.body, .inkMuted) }
          Text(L("This is a private channel")).nessieText(.label, .inkMuted)
          if entry["accessRequestState"].text == "pending" {
            Text(L("Access requested")).nessieText(.label, .ink)
            Text(L("Your request was sent. Any channel member can grant access."))
              .nessieText(.caption, .inkMuted)
          } else if entry["accessRequestState"].text == "available" {
            NessieButton(
              requesting ? L("Requesting access…") : L("Request access"), variant: .primary, isLoading: requesting
            ) { Task { await request() } }
          }
          if let problem { NessieNotice(problem, tone: .danger) }
        }
        .multilineTextAlignment(.center)
        .padding(NessieSpace.s16)
      } else if entry != nil {
        NessieErrorState(L("Conversation unavailable")) { Task { await load() } }
      } else {
        NessieSpinner(L("Loading…"))
      }
    }
    .task(id: channel) { await load() }
  }

  private func load() async {
    do {
      entry = try await api.get(path, forceNetwork: true)
    } catch {
      if !Task.isCancelled { entry = .null }
    }
  }

  private func request() async {
    guard !requesting else { return }
    requesting = true
    problem = nil
    defer { requesting = false }
    do {
      _ = try await api.get(path + "/access-requests", "POST", [:])
      await load()
    } catch {
      problem = chatProblem(error, fallback: L("Could not complete this action. Try again."))
    }
  }
}
