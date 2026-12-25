import NessieUI
import SwiftUI
import UIKit

// MARK: - What a person can read

/// The part of the window a transcript occupies, so a card can tell whether a person can read it.
/// It is `.null` where that is not known.
struct ChatVisibleRegionKey: EnvironmentKey {
  static let defaultValue = CGRect.null
}

extension EnvironmentValues {
  var chatVisibleRegion: CGRect {
    get { self[ChatVisibleRegionKey.self] }
    set { self[ChatVisibleRegionKey.self] = newValue }
  }
}

/// The share of `frame` that lies inside `region`, from 0 to 1.
func chatVisibleFraction(_ frame: CGRect, in region: CGRect) -> CGFloat {
  guard !frame.isNull, !region.isNull, frame.width > 0, frame.height > 0 else { return 0 }
  let overlap = frame.intersection(region)
  guard !overlap.isNull, overlap.width > 0, overlap.height > 0 else { return 0 }
  return min(1, overlap.width * overlap.height / (frame.width * frame.height))
}

/// What a failed read says: the server's own sentence, or the screen's when it left none.
func chatProblem(_ error: Error, fallback: String) -> String {
  error.localizedDescription.isEmpty ? fallback : error.localizedDescription
}

/// The sentence a refused request leaves on a card: what the status means, in the web form's words,
/// or the card's own sentence for anything the status does not explain.
func chatFormRefusal(_ error: Error, fallback: String) -> String {
  guard let failure = error as? ChatFailure, let status = failure.status else { return fallback }
  switch status {
  case 401: return L("Your session has expired. Sign in again.")
  case 403: return L("You do not have permission to do that.")
  case 502, 503, 504: return L("The service is temporarily unavailable. Try again in a moment.")
  default: return fallback
  }
}

// MARK: - A reply that used restricted sources

enum ChatRestrictedMode {
  /// The reader cannot reach the reply's sources, so the reply is not shown and cannot be shared by them.
  case withheld
  /// The reader reads the reply normally and may lift the restriction for others.
  case shareable
}

/// A reply built from sources not everyone can reach. Whoever cannot reach them reads why the reply
/// is missing. Whoever can may share this one reply, or stand up a rule for this agent in this
/// channel when the material is not private. The server alone decides whether either does anything.
struct ChatRestrictedMessageCard: View {
  @EnvironmentObject private var palette: ChatPalette
  let card: ChatCardContext
  let mode: ChatRestrictedMode
  /// Re-reads the conversation, where the reply now stands without its restriction.
  let changed: () -> Void
  @State private var duration: String? = "10m"
  @State private var busy = false
  @State private var shared = false
  @State private var problem: String?

  private static let durations = ["10m", "today", "30d", "forever"]

  private static func durationTitle(_ value: String) -> String {
    switch value {
    case "10m": return L("for 10 minutes")
    case "today": return L("for the rest of today")
    case "30d": return L("for 30 days")
    default: return L("until I revoke it")
    }
  }

  private var standing: Bool { card.message["canShareStanding"].yes }

  var body: some View {
    ChatCardShell {
      Text(L(mode == .withheld
        ? "This reply used sources you don’t have access to, so it isn’t shown."
        : "This reply used sources that aren’t available to everyone who can read this channel."))
        .font(.subheadline).foregroundStyle(palette.text).fixedSize(horizontal: false, vertical: true)
      if mode == .withheld {
        Text(L("Ask someone with access to share it.")).font(.caption).foregroundStyle(palette.textMuted)
      } else if !shared {
        controls
      }
    }
  }

  private var controls: some View {
    let shareButton = NessieButton(L("Share this reply"), isLoading: busy) { Task { await share(standing: false) } }
    let rule = HStack(spacing: 8) {
      if standing {
        NessieSelect(L("How long to allow this"), selection: $duration,
                     options: Self.durations.map { NessieOption($0, Self.durationTitle($0)) })
          .disabled(busy)
        NessieButton(L("Always allow here")) { Task { await share(standing: true) } }.disabled(busy)
      }
    }
    return VStack(alignment: .leading, spacing: 8) {
      ViewThatFits(in: .horizontal) {
        HStack(spacing: 8) { shareButton; rule }
        VStack(alignment: .leading, spacing: 8) { shareButton; rule }
      }
      if !standing {
        Text(L("This material is private, so it can only be shared one reply at a time."))
          .font(.caption).foregroundStyle(palette.textMuted).fixedSize(horizontal: false, vertical: true)
      }
      if let problem { Text(problem).font(.caption).foregroundStyle(palette.danger) }
    }
  }

  /// One press, one grant: the reply's exact words for a single share, or the chosen duration for a rule.
  @MainActor private func share(standing rule: Bool) async {
    guard busy == false, !messageID.isEmpty else { return }
    busy = true
    defer { busy = false }
    do {
      let body: [String: Any] = rule
        ? ["duration": duration ?? "10m", "kind": "scope"]
        : ["expectedContent": card.message["content"].text, "kind": "message"]
      _ = try await card.api.get(
        "/api/v1/workflows/messages/" + messageID + "/disclosure-grants", "POST", body)
      guard card.api.isActive, !Task.isCancelled else { return }
      shared = true
      problem = nil
      changed()
    } catch where !Task.isCancelled && card.api.isActive {
      problem = chatFormRefusal(error, fallback: L("Could not share this reply."))
    } catch {}
  }

  private var messageID: String { card.message.id }
}

// MARK: - Out of credits

/// Why an agent could not answer for lack of credits, and the one thing this person can do about it.
/// A billing manager is offered support, because this app sells nothing; everyone else is told to ask
/// their team admin. What the person may do comes from the server, never from their role here.
struct ChatCreditRecoveryNotice: View {
  @EnvironmentObject private var palette: ChatPalette
  @Environment(\.scenePhase) private var scenePhase
  let api: ChatAPI
  @State private var access = Access.loading
  @State private var attempt = 0

  private enum Access { case loading, failed, manager, member }

  /// Where the app's support address is, once validated.
  private static let support = URL(string: "mailto:support@nessie.works")

  /// Only the server's own notice identifies a credit refusal (`isCreditRefusalMessage`).
  static func isCreditRefusal(_ message: ChatValue) -> Bool {
    message["role"].text == "assistant"
      && message["metadata"]["orchestrationNotice"]["kind"].text == "credits_exhausted"
  }

  var body: some View {
    NessieNotice(
      L("We’ve run out of tokens, so we can’t process AI requests right now. Please top up to continue."),
      tone: .warning
    ) {
      switch access {
      case .loading: EmptyView()
      case .failed:
        Text(L("We can’t check billing access right now.")).font(.subheadline).foregroundStyle(palette.text)
        NessieLink(L("Try again")) { attempt += 1 }
      case .manager:
        NessieLink(L("Contact support")) {
          if let address = Self.support { UIApplication.shared.open(address) }
        }
      case .member:
        Text(L("Please contact your team admin to resolve the issue."))
          .font(.subheadline).foregroundStyle(palette.text)
      }
    }
    .task(id: attempt) { await load() }
    .onChange(of: scenePhase) { _, phase in
      // Coming back from support or settings: the person's role may have changed meanwhile.
      if phase == .active { Task { await load() } }
    }
  }

  @MainActor private func load() async {
    access = .loading
    do {
      let capability = try await api.get("/api/v1/billing-platform/billing/capability")
      guard api.isActive, !Task.isCancelled else { return }
      access = capability["canManageBilling"].yes ? .manager : .member
    } catch where !Task.isCancelled && api.isActive {
      access = .failed
    } catch {}
  }
}
