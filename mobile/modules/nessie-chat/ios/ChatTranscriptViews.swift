import SwiftUI

/// Who wrote a message, or who a reply summary names, with where their picture can be fetched.
struct ChatIdentity: Hashable {
  var name: String
  var userID = ""
  var agentID = ""
  var attachment = ""
  var remote = ""
  var background = ""
  var role = ""
  var webhook = false
  var channelIDs: [String] = []

  var isAgent: Bool { !agentID.isEmpty }
  /// The relay holding the picture the profile service has, then the person's own upload.
  var paths: [String] {
    var result: [String] = []
    if !userID.isEmpty { result.append("/api/users/" + userID + "/avatar") }
    if !attachment.isEmpty { result.append("/api/attachments/" + attachment) }
    return result
  }

  static func person(_ entry: ChatValue, fallbackName: String = "") -> Self {
    Self(
      name: entry["displayName"].text.isEmpty ? fallbackName : entry["displayName"].text,
      userID: entry.id, attachment: entry["avatarAttachmentId"].text,
      remote: entry["avatarUrl"].text.hasPrefix("https://") ? entry["avatarUrl"].text : "")
  }

  static func agent(_ entry: ChatValue, name: String, withoutPortrait hidden: Bool = false) -> Self {
    Self(
      name: name, agentID: entry.id.isEmpty ? "agent" : entry.id,
      attachment: hidden ? "" : entry["avatarAttachmentId"].text,
      remote: hidden || !entry["avatarUrl"].text.hasPrefix("https://") ? "" : entry["avatarUrl"].text,
      background: entry["avatarBackgroundColor"].text, role: entry["role"].text,
      channelIDs: entry["channelIds"].items.map(\.text))
  }
}

struct ChatAuthorAvatar: View {
  @EnvironmentObject private var palette: ChatPalette
  let api: ChatAPI
  let identity: ChatIdentity
  var size: CGFloat = 34
  @State private var image: UIImage?

  var body: some View {
    ChatAvatar(
      name: identity.name, photo: image == nil ? identity.remote : "",
      glyph: identity.isAgent ? "⚡" : "", size: size,
      background: identity.isAgent
        ? ChatPalette.css(identity.background, default: palette.controlSurface) : palette.controlSurface,
      foreground: identity.isAgent && !identity.background.isEmpty ? nil : palette.text, image: image
    )
    .task(id: identity.paths.joined(separator: "|")) {
      image = identity.paths.isEmpty ? nil : await ChatAvatarStore.shared.image(api, paths: identity.paths)
    }
  }
}

struct ChatDayDivider: View {
  @EnvironmentObject private var palette: ChatPalette
  let label: String

  var body: some View {
    HStack(spacing: 10) {
      Rectangle().fill(palette.divider).frame(height: 0.5)
      Text(label).font(.caption.bold()).foregroundStyle(palette.textMuted)
        .padding(.horizontal, 10).padding(.vertical, 4)
        .background(palette.controlSurface, in: Capsule())
      Rectangle().fill(palette.divider).frame(height: 0.5)
    }.padding(.horizontal, 14).padding(.vertical, 8).accessibilityElement(children: .combine)
      .accessibilityAddTraits(.isHeader)
  }
}

struct ChatUnreadDivider: View {
  @EnvironmentObject private var palette: ChatPalette

  var body: some View {
    HStack(spacing: 8) {
      Rectangle().fill(palette.contentAccent).frame(height: 1)
      Text(L("New messages")).font(.caption.bold()).foregroundStyle(palette.contentAccent)
      Rectangle().fill(palette.contentAccent).frame(height: 1)
    }.padding(.horizontal, 14).padding(.vertical, 6).accessibilityElement(children: .combine)
  }
}

struct ChatTombstone: View {
  @EnvironmentObject private var palette: ChatPalette

  var body: some View {
    Text(L("Message deleted")).font(.footnote).foregroundStyle(palette.textMuted)
      .padding(.horizontal, 10).padding(.vertical, 5)
      .overlay(RoundedRectangle(cornerRadius: 12)
        .strokeBorder(palette.divider, style: StrokeStyle(lineWidth: 1, dash: [3])))
      .padding(.leading, 58).padding(.trailing, 14).padding(.vertical, 2)
      .frame(maxWidth: .infinity, alignment: .leading)
  }
}

/// What the transcript shows in place of messages: still reading, nothing said yet, or a read
/// that failed with a way to try again.
struct ChatTranscriptPlaceholder: View {
  @EnvironmentObject private var palette: ChatPalette
  let phase: ChatTranscriptPhase
  let isEmpty: Bool
  let retry: () -> Void

  var body: some View {
    Group {
      switch phase {
      case .loading:
        VStack(spacing: 10) {
          ProgressView().tint(palette.link)
          Text(L("Loading messages…")).font(.footnote).foregroundStyle(palette.textMuted)
        }.accessibilityElement(children: .combine)
      case .failed(let message):
        VStack(spacing: 8) {
          Text(L("Could not load messages.")).foregroundStyle(palette.text)
          Text(message).font(.caption).foregroundStyle(palette.danger).multilineTextAlignment(.center)
          Button(L("Try again"), action: retry).buttonStyle(.bordered).frame(minHeight: 44)
        }
      case .ready:
        if isEmpty {
          Text(L("No messages yet")).foregroundStyle(palette.textMuted)
        }
      }
    }.frame(maxWidth: .infinity).padding(.vertical, phase == .ready && !isEmpty ? 0 : 40)
  }
}

struct ChatReplySummary: View {
  @EnvironmentObject private var palette: ChatPalette
  let api: ChatAPI
  let message: ChatValue
  let participants: [ChatIdentity]
  let open: () -> Void

  var body: some View {
    let unread = message["unreadReplyCount"].count
    Button(action: open) {
      HStack(spacing: 8) {
        if !participants.isEmpty {
          HStack(spacing: -6) {
            ForEach(Array(participants.enumerated()), id: \.offset) { _, identity in
              ChatAuthorAvatar(api: api, identity: identity, size: 22)
                .overlay(RoundedRectangle(cornerRadius: 6).stroke(palette.surface, lineWidth: 2))
            }
          }
        }
        Text(repliesLabel(message["replyCount"].count)).font(.footnote.weight(.semibold))
          .foregroundStyle(palette.link)
        if unread > 0 {
          Text(String(unread)).font(.caption2.bold()).foregroundStyle(palette.contentOnAccent)
            .padding(.horizontal, 6).padding(.vertical, 2)
            .background(palette.contentAccent, in: Capsule())
            .accessibilityLabel(L("New activity"))
        }
        if let when = ChatTranscript.relative(message["lastReplyAt"].text) {
          Text(String(format: L("Last reply %@"), when)).font(.caption).foregroundStyle(palette.textMuted)
            .lineLimit(1)
        }
      }.frame(minHeight: 36).contentShape(Rectangle())
    }.buttonStyle(.plain)
  }
}

/// Continue and Restart under the notice a stopped or failed run left.
struct ChatRunNotice: View {
  @EnvironmentObject private var palette: ChatPalette
  let api: ChatAPI
  let message: ChatValue
  let changed: () -> Void
  @State private var busy = false
  @State private var finished = false
  @State private var outcome: (text: String, failed: Bool)?

  private func act(_ run: String, restart: Bool) {
    guard !busy else { return }
    busy = true
    outcome = nil
    Task {
      defer { busy = false }
      do {
        try await api.get("/api/runs/" + run + (restart ? "/restart" : "/continue"), "POST", [:])
        finished = true
        outcome = (L(restart ? "Run restarted" : "Run continued"), false)
        changed()
      } catch {
        if Task.isCancelled { return }
        let reason = error.localizedDescription
        let fallback = L(restart ? "Could not restart the run" : "Could not continue the run")
        outcome = (reason.isEmpty ? fallback : reason, true)
      }
    }
  }

  private func button(_ title: String, run: String, restart: Bool) -> some View {
    Button {
      act(run, restart: restart)
    } label: {
      Text(busy ? L(restart ? "Restarting…" : "Continuing…") : title)
        .font(.footnote.weight(.semibold)).foregroundStyle(palette.contentOnAccent)
        .padding(.horizontal, 14).frame(minHeight: 44)
        .background(palette.contentAccent, in: RoundedRectangle(cornerRadius: 10))
    }.disabled(busy).opacity(busy ? 0.6 : 1)
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 6) {
      if !finished {
        if let run = message.continuableRun { button(L("Continue"), run: run, restart: false) }
        if let run = message.restartableRun { button(L("Restart"), run: run, restart: true) }
      }
      if let outcome {
        Text(outcome.text).font(.caption).foregroundStyle(outcome.failed ? palette.danger : palette.textMuted)
      }
    }
  }
}

func chatThoughtLabel(_ thought: ChatThought) -> String {
  switch thought.kind {
  case "status":
    switch thought.text {
    case "checking_completion": return L("Checking the answer is complete…")
    case "continuing": return L("Continuing the requested work…")
    default: return L("Thinking…")
    }
  case "message": return L("Reading new messages…")
  case "tool": return "⚙ " + thought.text
  default: return thought.text
  }
}

/// A run that is working: who, the last thing it did, the cards it is preparing, and its controls.
/// It sits where the reply will land.
struct ChatThinkingBubble: View {
  @EnvironmentObject private var palette: ChatPalette
  let api: ChatAPI
  let run: ChatLiveRun
  let identity: ChatIdentity
  let open: () -> Void
  let pause: () -> Void
  let stop: () -> Void

  var body: some View {
    VStack(alignment: .leading, spacing: 6) {
      ForEach(run.previews, id: \.id) { preview in
        VStack(alignment: .leading, spacing: 2) {
          Text(preview.phase == "display" && !preview.title.isEmpty ? preview.title : L("Preparing a card…"))
            .font(.footnote.weight(.semibold)).foregroundStyle(palette.text)
          if !preview.detail.isEmpty {
            Text(preview.detail).font(.caption).foregroundStyle(palette.textMuted)
          }
        }.padding(10).frame(maxWidth: .infinity, alignment: .leading)
          .background(palette.controlSurface, in: RoundedRectangle(cornerRadius: 10))
      }
      HStack(alignment: .top, spacing: 4) {
        Button(action: open) {
          VStack(alignment: .leading, spacing: 4) {
            HStack(spacing: 8) {
              ChatAuthorAvatar(api: api, identity: identity, size: 22)
              Text(identity.name).font(.caption.bold()).foregroundStyle(palette.text)
              ProgressView().controlSize(.mini).tint(palette.link)
            }
            if run.thoughts.isEmpty {
              Text(L("Thinking…")).font(.caption).italic().foregroundStyle(palette.textMuted)
            } else {
              ForEach(Array(run.thoughts.suffix(3).enumerated()), id: \.offset) { _, thought in
                Text(chatThoughtLabel(thought)).font(.caption).foregroundStyle(palette.textMuted)
                  .lineLimit(2).multilineTextAlignment(.leading)
              }
            }
          }.frame(maxWidth: .infinity, alignment: .leading).contentShape(Rectangle())
        }.buttonStyle(.plain)
          .accessibilityLabel(String(format: L("View %@’s thought process"), identity.name))
        if run.stopping {
          Text(L("Stopping…")).font(.caption).foregroundStyle(palette.textMuted).frame(minHeight: 44)
        } else {
          Button(action: pause) {
            Image(systemName: "pause.circle").font(.title3).foregroundStyle(palette.text)
              .frame(width: 44, height: 44)
          }.accessibilityLabel(L("Pause"))
          Button(action: stop) {
            Image(systemName: "stop.circle").font(.title3).foregroundStyle(palette.danger)
              .frame(width: 44, height: 44)
          }.accessibilityLabel(L("Stop"))
        }
      }
    }
    .padding(.leading, 10).padding(.vertical, 6)
    .overlay(RoundedRectangle(cornerRadius: 12)
      .strokeBorder(palette.divider, style: StrokeStyle(lineWidth: 1, dash: [4])))
    .padding(.horizontal, 14).padding(.vertical, 4)
  }
}

/// The reply a run has written so far, drawn as the message it is about to become.
struct ChatStreamingRow: View {
  @EnvironmentObject private var palette: ChatPalette
  let api: ChatAPI
  let run: ChatLiveRun
  let identity: ChatIdentity
  let mentions: ChatMentions

  var body: some View {
    HStack(alignment: .top, spacing: 10) {
      ChatAuthorAvatar(api: api, identity: identity, size: 34)
      VStack(alignment: .leading, spacing: 5) {
        HStack(alignment: .firstTextBaseline, spacing: 6) {
          Text(identity.name).font(.subheadline.bold()).foregroundStyle(palette.text)
          Text(L("Running")).font(.caption2.weight(.semibold)).foregroundStyle(palette.contentAccent)
            .padding(.horizontal, 6).padding(.vertical, 2)
            .background(palette.controlSurface, in: Capsule())
        }
        ChatMarkdown(text: run.text, mentions: mentions)
          .padding(.leading, 10)
          .overlay(alignment: .leading) { Rectangle().fill(palette.contentAccent).frame(width: 2) }
      }
      Spacer(minLength: 0)
    }.padding(.horizontal, 14).padding(.vertical, 7)
  }
}

/// The quiet line between sending a message and the first sign that an agent took it.
struct ChatLivenessRow: View {
  @EnvironmentObject private var palette: ChatPalette

  var body: some View {
    HStack(spacing: 8) {
      Text(L("Waiting for a reply")).font(.caption).foregroundStyle(palette.textMuted)
      ProgressView().controlSize(.mini).tint(palette.textMuted)
    }.padding(.leading, 58).padding(.vertical, 4).frame(maxWidth: .infinity, alignment: .leading)
      .accessibilityElement(children: .combine)
  }
}

struct ChatDocumentRow: View {
  @EnvironmentObject private var palette: ChatPalette
  let title: String

  var body: some View {
    HStack(spacing: 8) {
      Image(systemName: "doc.text").foregroundStyle(palette.textMuted)
      Text(title.isEmpty ? L("Writing document…") : String(format: L("Writing “%@”…"), title))
        .font(.footnote).foregroundStyle(palette.textMuted).lineLimit(1)
      ProgressView().controlSize(.mini).tint(palette.textMuted)
    }.padding(10).frame(maxWidth: .infinity, alignment: .leading)
      .background(palette.controlSurface, in: RoundedRectangle(cornerRadius: 10))
      .padding(.horizontal, 14).padding(.vertical, 4).accessibilityElement(children: .combine)
  }
}

struct ChatWaitingCard: Hashable {
  let card: String
  let message: String
  let root: String

  func messageReference(channel: String, thread: String) -> ChatValue {
    .object(["id": .string(message), "channelId": .string(channel), "threadId": .string(thread),
      "rootMessageId": root.isEmpty ? .null : .string(root)])
  }
}

/// An agent is waiting on this person's answer: say so above the composer, and let them answer
/// in place or go to the message.
struct ChatWaitingBanner: View {
  @EnvironmentObject private var palette: ChatPalette
  @Environment(\.openMessagePresenter) private var openMessage
  let api: ChatAPI
  let channel: String
  let thread: String
  let root: String?
  /// Moves when a message or a card changed, so the banner reads again.
  let revision: String
  let jump: (ChatWaitingCard) -> Void
  let navigate: (String) -> Void
  @State private var waiting: ChatWaitingCard?
  @State private var presenter: ChatValue = .null
  @State private var expanded = false

  private func load() async {
    var path = "/api/threads/" + thread + "/waiting-card?channelId=" + channel
    if let root { path += "&rootMessageId=" + root }
    guard let found = try? await api.get(path)["card"], found["cardId"].isUUID, found["messageId"].isUUID,
      found["rootMessageId"].text.isEmpty || found["rootMessageId"].isUUID,
      api.isActive, !Task.isCancelled
    else {
      if api.isActive, !Task.isCancelled { waiting = nil }
      return
    }
    let next = ChatWaitingCard(
      card: found["cardId"].text, message: found["messageId"].text, root: found["rootMessageId"].text)
    if waiting != next {
      presenter = .null
      waiting = next
      expanded = false
    }
    let card = try? await api.get("/api/agent-cards/" + next.card)
    guard api.isActive, !Task.isCancelled, waiting == next else { return }
    if let card, NativeAgentCardModel(card: card).matches(id: next.card, message: next.messageReference(channel: channel, thread: thread)) {
      presenter = card
    } else { presenter = .null }
  }

  var body: some View {
    Group {
      if let waiting, presenter["action"].text == "respond" {
        VStack(alignment: .leading, spacing: 6) {
          HStack(spacing: 10) {
            VStack(alignment: .leading, spacing: 1) {
              Text(L("Waiting on you")).font(.footnote.bold()).foregroundStyle(palette.text)
              Text(presenter["title"].text).font(.footnote).foregroundStyle(palette.textMuted).lineLimit(1)
            }
            Spacer(minLength: 0)
            Button(L(expanded ? "Hide form" : "Answer here")) { expanded.toggle() }
              .font(.footnote.weight(.semibold)).frame(minHeight: 44)
            Button(L("Go to message")) { jump(waiting) }
              .font(.footnote.weight(.semibold)).frame(minHeight: 44)
          }
          if expanded {
            ScrollView {
              let message = waiting.messageReference(channel: channel, thread: thread)
              NativeAgentCard(api: api, id: waiting.card, message: message, navigate: navigate,
                openInWeb: chatMessageReference(channelID: channel, message: message).map { target in
                  { openMessage(target) }
                })
            }.frame(maxHeight: 320)
          }
        }
        .padding(.horizontal, 14).padding(.vertical, 6)
        .background(palette.controlSurface)
      }
    }
    .task(id: [api.owner, thread, root ?? "", revision]) {
      while !Task.isCancelled {
        await load()
        guard waiting != nil else { return }
        // A card can close or expire without an event this client sees.
        do { try await Task.sleep(nanoseconds: 30_000_000_000) } catch { return }
      }
    }
  }
}

/// Who wrote a message, with what is known about them and a way to talk to them.
struct ChatAuthorSheet: View {
  @EnvironmentObject private var palette: ChatPalette
  @Environment(\.dismiss) private var dismiss
  let api: ChatAPI
  let identity: ChatIdentity
  let message: () -> Void
  let openRoom: (String) -> Void

  var body: some View {
    NavigationStack {
      VStack(spacing: 14) {
        ChatAuthorAvatar(api: api, identity: identity, size: 96)
        Text(identity.name).font(.title3.bold()).foregroundStyle(palette.text)
        if identity.webhook {
          Text(L("webhook")).font(.caption.weight(.semibold)).foregroundStyle(palette.textMuted)
        } else if identity.isAgent {
          Text(identity.role.isEmpty ? L("agent") : identity.role).font(.subheadline)
            .foregroundStyle(palette.textMuted)
        }
        if !identity.userID.isEmpty, identity.userID != api.userID {
          Button(L("Message")) {
            dismiss()
            message()
          }.buttonStyle(.borderedProminent).tint(palette.contentAccent).frame(minHeight: 44)
        }
        if let room = identity.channelIDs.first {
          Button(L("Open conversation")) {
            dismiss()
            openRoom(room)
          }.buttonStyle(.borderedProminent).tint(palette.contentAccent).frame(minHeight: 44)
        }
        Spacer()
      }.padding(.top, 24).frame(maxWidth: .infinity)
        .background(palette.surface).toolbar { Button(L("Done")) { dismiss() } }
        .navigationBarTitleDisplayMode(.inline)
    }.tint(palette.link).presentationDetents([.medium])
  }
}
