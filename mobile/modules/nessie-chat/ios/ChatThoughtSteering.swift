import NessieUI
import SwiftUI

/// Somebody who wrote to a run: a chat message it read, or a steer it has not read yet.
struct ThoughtPersonRow: View {
  @EnvironmentObject private var palette: ChatPalette
  let api: ChatAPI
  let identity: ChatIdentity
  /// Empty while the full log has not been read.
  let content: String
  var status: String? = nil
  var waiting = false
  var jump: (() -> Void)? = nil

  var body: some View {
    HStack(alignment: .top, spacing: NessieSpace.s8) {
      ChatAuthorAvatar(api: api, identity: identity, size: 24)
      VStack(alignment: .leading, spacing: NessieSpace.s4) {
        HStack {
          Text(identity.name).font(.caption.weight(.semibold)).foregroundStyle(palette.text)
          Spacer()
          if let jump {
            Button(L("Jump to message"), action: jump).font(.caption).tint(palette.link).buttonStyle(.borderless)
          }
        }
        Text(content.isEmpty ? L("Reading new messages…") : content).foregroundStyle(palette.text)
        if let status {
          HStack(spacing: NessieSpace.s4) {
            if waiting { ProgressView().controlSize(.mini).tint(palette.link) }
            Text(status).font(.caption).foregroundStyle(palette.textMuted)
          }
        }
      }
    }
  }
}

/// The viewer's thought steers: those the run has not read, and the field that writes one. A steer is words for
/// this one run, kept in its thought process and never in the chat.
struct ThoughtSteering: View {
  private struct Sent: Identifiable {
    let id: String
    let content: String
    let createdAt: Date
    var refused = false
  }

  @EnvironmentObject private var palette: ChatPalette
  let api: ChatAPI
  let run: String
  let record: ChatValue
  let identity: (_ userID: String, _ agentID: String) -> ChatIdentity
  let canSteer: Bool
  @State private var text = ""
  @State private var key = UUID().uuidString
  @State private var sent: [Sent] = []
  @State private var sending = false
  @State private var problem: String?
  @State private var tooLong = false

  private static let limit = 4000
  private var agentName: String { identity("", record["run"]["agentId"].text).name }

  /// What the run has not read, oldest first: the server's own list, then what was sent from here and is not
  /// listed yet.
  private var unread: [(id: String, content: String, at: Date, waiting: Bool)] {
    let listed = record["steeringInputs"].items
    let known = Set(listed.map(\.id))
    let stored = listed.filter { $0["state"].text != "taken" }.map {
      (id: $0.id, content: $0["content"].text, at: chatDate($0["createdAt"].text) ?? .distantPast,
       waiting: $0["state"].text == "waiting")
    }
    let local = sent.filter { !known.contains($0.id) }.map {
      (id: $0.id, content: $0.content, at: $0.createdAt, waiting: !$0.refused)
    }
    return (stored + local).sorted { $0.at < $1.at }
  }

  var body: some View {
    ForEach(unread, id: \.id) { steer in
      ThoughtPersonRow(
        api: api, identity: identity(api.userID, ""), content: steer.content,
        status: String(
          format: L(steer.waiting ? "%@ reads this at its next step" : "%@ didn’t read this"), agentName),
        waiting: steer.waiting
      ).listRowBackground(palette.surface)
    }
    if canSteer {
      VStack(alignment: .leading, spacing: NessieSpace.s8) {
        TextField(
          String(format: L("Message %@"), agentName), text: $text,
          prompt: Text(String(format: L("Message %@"), agentName)).foregroundColor(palette.textMuted),
          axis: .vertical
        ).foregroundStyle(palette.text)
        if let problem { Text(problem).font(.caption).foregroundStyle(palette.danger) }
        HStack {
          Text(String(format: L("%@ reads this at its next step · kept in its thought process"), agentName))
            .font(.caption).foregroundStyle(palette.textMuted)
          Spacer()
          Button(L("Send")) { Task { await send() } }
            .buttonStyle(.borderless).tint(palette.link)
            .disabled(text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || sending)
        }
      }
      .listRowBackground(palette.controlSurface)
      .onChange(of: text) { _, _ in
        problem = nil
        // New words are a new steer; only an unchanged retry keeps the key.
        if !sending { key = UUID().uuidString }
      }
      .confirmationDialog(L("That's too long for chat"), isPresented: $tooLong, titleVisibility: .visible) {
        Button(String(format: L("Insert first %@ characters"), Self.limit.formatted())) {
          text = String(text.prefix(Self.limit))
        }
      }
    }
  }

  private func send() async {
    let content = text.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !sending, !content.isEmpty else { return }
    // A password or key never goes into a run's record.
    guard ChatSecretScan.detect(content).isEmpty else {
      problem = L("That looks like it contains a password or key. Remove it, then send again.")
      return
    }
    guard content.count <= Self.limit else {
      tooLong = true
      return
    }
    sending = true
    problem = nil
    defer { sending = false }
    let id = key
    let steer = Sent(id: id, content: content, createdAt: Date())
    sent.removeAll { $0.id == id }
    sent.append(steer)
    let encoded = run.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? run
    do {
      _ = try await api.get("/api/v1/agents/runs/" + encoded + "/steer", "POST", ["content": content, "id": id])
      text = ""
      key = UUID().uuidString
    } catch {
      sent.removeAll { $0.id == id }
      guard (error as? ChatFailure)?.code == "RUN_NOT_STEERABLE" else {
        problem = chatProblem(error, fallback: L("Could not complete this action. Try again."))
        return
      }
      // The run stopped before the steer reached it: the words stay, marked as not read.
      var refused = steer
      refused.refused = true
      sent.append(refused)
      text = ""
      key = UUID().uuidString
    }
  }
}
