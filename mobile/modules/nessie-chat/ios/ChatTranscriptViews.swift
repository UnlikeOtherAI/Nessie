import NessieUI
import SwiftUI

/// Who wrote a message, or who a reply summary names, with where their picture can be fetched.
struct ChatIdentity: Hashable {
  var name: String
  var userID = ""
  var uoaSub = ""
  var agentID = ""
  var attachment = ""
  var remote = ""
  var background = ""
  var glyph = ""
  var role = ""
  var webhook = false
  var channelIDs: [String] = []
  /// A guest from outside the team, who has only their own projects (docs/standards/project-guests.md).
  var guest = false

  var isAgent: Bool { !agentID.isEmpty }
  /// The relay holding the picture the profile service has, then the person's own upload.
  var paths: [String] {
    var result: [String] = []
    if !userID.isEmpty, let encoded = userID.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) {
      result.append("/api/v1/identity/users/" + encoded + "/avatar")
    } else if !uoaSub.isEmpty, let encoded = uoaSub.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) {
      result.append("/api/v1/identity/team/members/" + encoded + "/avatar")
    }
    if !attachment.isEmpty, let encoded = attachment.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) {
      result.append("/api/attachments/" + encoded)
    }
    return result
  }

  static func person(_ entry: ChatValue, fallbackName: String = "") -> Self {
    Self(
      name: entry["displayName"].text.isEmpty ? fallbackName : entry["displayName"].text,
      userID: entry.id, uoaSub: entry["uoaSub"].text, attachment: entry["avatarAttachmentId"].text,
      remote: entry["avatarUrl"].text.hasPrefix("https://") ? entry["avatarUrl"].text : "",
      guest: entry["guest"].yes)
  }

  static func agent(
    _ entry: ChatValue, name: String, viewerID: String? = nil, withoutPortrait hidden: Bool = false
  ) -> Self {
    let suppressed = ChatIdentityArt.hidesAgentPortrait(entry, viewerID: viewerID, explicit: hidden)
    let id = entry.id.isEmpty ? "agent" : entry.id
    let bg = entry["avatarBackgroundColor"].text
    let resolvedBG = bg.isEmpty ? ChatIdentityArt.fallbackAgentBackground(id) : bg
    let glyph = ChatIdentityArt.agentGlyph(role: entry["role"].text, emoji: entry["avatarEmoji"].text)
    return Self(
      name: name, agentID: id,
      attachment: suppressed ? "" : entry["avatarAttachmentId"].text,
      remote: suppressed || !entry["avatarUrl"].text.hasPrefix("https://") ? "" : entry["avatarUrl"].text,
      background: resolvedBG, glyph: glyph, role: entry["role"].text,
      channelIDs: entry["channelIds"].items.map(\.text))
  }
}

struct ChatAuthorAvatar: View {
  @EnvironmentObject private var palette: ChatPalette
  let api: ChatAPI
  let identity: ChatIdentity
  var size: CGFloat = 34

  /// Where the product draws its people as discs in their own colours (Nessie Family), so does a
  /// conversation: one letter on a wash of the colour, as `NessieAvatar` does.
  private var isDisc: Bool { !identity.isAgent && palette.theme?.look.isOpen == true }
  private var own: Color? { isDisc ? palette.theme?.look.people[identity.name] : nil }

  private var glyph: String {
    if identity.isAgent { return identity.glyph.isEmpty ? "⚡" : identity.glyph }
    return isDisc ? identity.name.first(where: \.isLetter).map { String($0).uppercased() } ?? "" : ""
  }

  private var background: Color {
    if let own { return own.opacity(palette.contentScheme == .dark ? 0.21 : 0.13) }
    return identity.isAgent
      ? ChatPalette.css(identity.background, default: palette.controlSurface) : palette.controlSurface
  }

  var body: some View {
    ChatAvatar(
      name: identity.name, photo: ChatAvatarSpec(paths: identity.paths, remote: identity.remote).encoded ?? "",
      glyph: glyph, size: size, background: background,
      foreground: identity.isAgent && !identity.background.isEmpty ? nil : own ?? palette.text, round: isDisc
    )
    .environment(\.chatAPI, api)
  }
}

/// A role beside a person's name in the people and mention pickers.
struct ChatBadge: View {
  @EnvironmentObject private var palette: ChatPalette
  let text: String

  var body: some View {
    NessiePill(text, outlined: true).nessieTheme(palette.conversationTheme)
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

  private var portraits: some View {
    HStack(spacing: -NessieSpace.s6) {
      ForEach(Array(participants.enumerated()), id: \.offset) { _, identity in
        ChatAuthorAvatar(api: api, identity: identity, size: 22)
          .overlay(RoundedRectangle(cornerRadius: 6).stroke(palette.surface, lineWidth: 2))
      }
    }
  }

  var body: some View {
    let unread = message["unreadReplyCount"].count
    let when = ChatTranscript.relative(message["lastReplyAt"].text)
    NessieReplySummary(
      repliesLabel(message["replyCount"].count), detail: when.map { String(format: L("Last reply %@"), $0) },
      unread: unread, participants: participants.isEmpty ? nil : AnyView(portraits),
      unreadLabel: String(format: L("%lld unread"), Int64(unread)), action: open)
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
  let pause: (() -> Void)?
  let stop: (() -> Void)?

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
        } else if let pause, let stop {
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
    .padding(.leading, palette.bubbles ? 6 : 10).padding(.vertical, 6)
    .overlay {
      if !palette.bubbles {
        RoundedRectangle(cornerRadius: 12)
          .strokeBorder(palette.divider, style: StrokeStyle(lineWidth: 1, dash: [4]))
      }
    }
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

  @ViewBuilder var body: some View {
    if palette.bubbles {
      NessieBubble(isMine: false) { ChatMarkdown(text: run.text, mentions: mentions) }
        .accessibilityElement(children: .contain).accessibilityLabel(identity.name)
        .nessiePageMargin().padding(.vertical, 6).frame(maxWidth: .infinity, alignment: .leading)
    } else {
      row
    }
  }

  private var row: some View {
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
    var path = "/api/v1/agents/threads/" + thread + "/waiting-card?channelId=" + channel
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
    let card = try? await api.get("/api/v1/agents/agent-cards/" + next.card)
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
  let openAgent: (String) -> Void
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
        } else if identity.isAgent, !identity.webhook, UUID(uuidString: identity.agentID) != nil {
          Button(L("Open conversation")) {
            dismiss()
            openAgent(identity.agentID)
          }.buttonStyle(.borderedProminent).tint(palette.contentAccent).frame(minHeight: 44)
        } else if let room = identity.channelIDs.first {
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
