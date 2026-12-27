import SwiftUI
import UIKit

/// An agent's comment on its way to a ticket in Linear. Only the person the draft belongs to can read it, and
/// Approve stays off until the exact comment and every screenshot that goes with it have been read and drawn.
struct NativeTicketApproval: View {
  enum Phase: Equatable {
    case loading
    case unavailable
    case ready(NativeTicketDraft)
  }

  @EnvironmentObject private var palette: ChatPalette
  let env: NativeApprovalEnv
  @State private var phase: Phase = .loading
  @State private var pictures: [String: UIImage] = [:]
  @State private var missing: Set<String> = []
  @State private var attempt = 0

  private var draft: NativeTicketDraft? {
    if case .ready(let draft) = phase { return draft }
    return nil
  }

  /// Every screenshot of the comment has been drawn, so nothing it posts is unseen.
  private var seen: Bool {
    guard let draft else { return false }
    return draft.reviewed(pictures: Set(pictures.keys), missing: missing)
  }

  private var canApprove: Bool {
    guard env.active, !env.busy, let draft else { return false }
    return draft.state == "pending" && seen
  }

  @MainActor private func read() async {
    pictures = [:]
    missing = []
    let status = env.approval["status"].text
    guard status == "pending" || status == "approved" else {
      phase = .unavailable
      return
    }
    phase = .loading
    do {
      let value = try await env.api.get("/api/v1/workflows/approvals/" + env.id + "/ticket-comment", forceNetwork: true)
      guard !Task.isCancelled, env.api.isActive else { return }
      guard let parsed = NativeTicketDraft(value, approvalID: env.id) else {
        phase = .unavailable
        return
      }
      phase = .ready(parsed)
      for file in parsed.files {
        do {
          let data = try await env.api.bytes(file.path)
          guard !Task.isCancelled, env.api.isActive else { return }
          if let picture = UIImage(data: data) { pictures[file.id] = picture } else { missing.insert(file.id) }
        } catch {
          if Task.isCancelled || !env.api.isActive { return }
          missing.insert(file.id)
        }
      }
    } catch {
      if !Task.isCancelled { phase = .unavailable }
    }
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 10) {
      switch phase {
      case .loading:
        HStack { ProgressView(); Text(L("Loading the exact comment…")).font(.caption) }
      case .unavailable:
        unavailable
      case .ready(let draft):
        comment(draft)
        if env.active && draft.state == "pending" && !missing.isEmpty {
          NativeCardButton(title: L("Try again"), disabled: env.busy) { attempt += 1 }
        }
      }
      if env.active {
        HStack {
          NativeCardButton(title: L("Approve"), prominent: true, disabled: !canApprove) {
            env.decide("approved", nil, nil)
          }
          NativeCardButton(title: L("Cancel"), disabled: env.busy) { env.decide("rejected", nil, nil) }
          if env.busy { ProgressView() }
        }
      }
    }
    .task(id: env.id + (env.active ? "#live" : "#closed") + env.approval["status"].text + "#\(attempt)") {
      await read()
    }
  }

  /// The draft cannot be read: what the request itself says about it, never a guess.
  @ViewBuilder private var unavailable: some View {
    let context = env.context
    if env.active {
      Text(L("This draft is unavailable or its work access ended. Prepare a new draft."))
        .font(.caption).foregroundStyle(palette.danger)
    }
    if context["publicationUnconfirmed"].yes {
      Text(L("Could not confirm whether the comment was posted. Check Linear before retrying."))
        .font(.caption).foregroundStyle(palette.danger)
    }
    if context["publicationPosted"].yes {
      Text(context["publicationNotCopied"].yes
        ? L("The comment was posted to Linear. It was not added to this ticket in Nessie. Check Linear to view it.")
        : L("The comment was posted to Linear.")).font(.caption).foregroundStyle(palette.textMuted)
    }
  }

  @ViewBuilder private func comment(_ draft: NativeTicketDraft) -> some View {
    let place = draft.key.isEmpty ? draft.title : draft.key + " · " + draft.title
    Text(L("Comment to publish")).font(.subheadline.weight(.semibold))
    Text("Linear · " + place).font(.caption).foregroundStyle(palette.textMuted)
    ChatMarkdown(text: draft.shownBody(screenshot: L("[Screenshot: %@]"), image: L("[Picture not shown: %@]")))
    ForEach(draft.files, id: \.id) { file in
      VStack(alignment: .leading, spacing: 2) {
        if let picture = pictures[file.id] {
          Image(uiImage: picture).resizable().scaledToFit().frame(maxHeight: 320)
            .clipShape(RoundedRectangle(cornerRadius: 6)).accessibilityLabel(file.name)
        } else if missing.contains(file.id) {
          Text(L("Screenshot unavailable. The comment cannot be approved."))
            .font(.caption).foregroundStyle(palette.danger)
        } else {
          HStack { ProgressView(); Text(L("Loading screenshot…")).font(.caption) }
        }
        Text(file.name).font(.caption).foregroundStyle(palette.textMuted)
      }
    }
    if draft.awaitsAnswer {
      Text(L("This comment asks for an answer.")).font(.caption).foregroundStyle(palette.textMuted)
    }
    if draft.state == "unknown" {
      Text(L("Could not confirm whether the comment was posted. Check Linear before retrying."))
        .font(.caption).foregroundStyle(palette.danger)
    }
  }
}
