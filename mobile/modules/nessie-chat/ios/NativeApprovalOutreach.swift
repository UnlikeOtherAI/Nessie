import SwiftUI

/// An outreach batch's Send. The audience is read as the person who presses (`POST …/batches/:id/review`),
/// again until the server has rendered and priced it, and Send is offered only for that exact reading: the
/// press carries the batch's revision, and the server refuses it when the batch moved since.
struct NativeOutreachApproval: View {
  enum Phase: Equatable {
    case reading(looked: Int, total: Int)
    case ready(NativeOutreachReview)
    case failed(String)
  }

  @EnvironmentObject private var palette: ChatPalette
  let env: NativeApprovalEnv
  @State private var phase: Phase = .reading(looked: 0, total: 0)
  @State private var attempt = 0

  private var batchID: String? {
    let id = env.context["batchId"].text
    return UUID(uuidString: id) != nil ? id : nil
  }

  private var reviewed: NativeOutreachReview? {
    if case .ready(let review) = phase { return review }
    return nil
  }

  @MainActor private func review(_ batch: String) async {
    phase = .reading(looked: 0, total: 0)
    var restart = true
    for _ in 0..<1200 {
      do {
        let body: [String: Any] = restart ? ["restart": true] : [:]
        let result = try await env.api.get("/api/v1/comms/outreach/batches/" + batch + "/review", "POST", body)
        guard let read = NativeOutreachReview(result, batchID: batch) else {
          phase = .failed(L("The batch could not be reviewed."))
          return
        }
        restart = false
        if read.preview != nil {
          phase = .ready(read)
          return
        }
        phase = .reading(looked: read.looked, total: read.total)
      } catch {
        if !Task.isCancelled { phase = .failed(error.localizedDescription) }
        return
      }
      do { try await Task.sleep(nanoseconds: 250_000_000) } catch { return }
    }
    phase = .failed(L("The batch could not be reviewed."))
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 10) {
      if let batch = batchID {
        if env.active { liveReview } else { recorded }
        if !env.active || reviewed != nil { openBatch(batch) }
      } else {
        Text(L("This request could not be read.")).font(.caption).foregroundStyle(palette.danger)
        NativeCardHandoff(openInWeb: env.openInWeb)
      }
    }
    .task(id: env.id + "#\(attempt)#\(env.refusals)" + (env.active ? "#live" : "#closed")) {
      if env.active, let batch = batchID { await review(batch) }
    }
  }

  @ViewBuilder private var liveReview: some View {
    switch phase {
    case .reading(let looked, let total):
      VStack(alignment: .leading, spacing: 6) {
        if total > 0 {
          let label = String(format: L("Reading the list: %1$@ of %2$@"), String(looked), String(total))
          Text(label).font(.caption).foregroundStyle(palette.textMuted)
          ProgressView(value: Double(min(looked, total)), total: Double(total))
        } else {
          HStack { ProgressView(); Text(L("Reading the list…")).font(.caption) }
        }
      }
    case .failed(let message):
      Text(message).font(.caption).foregroundStyle(palette.danger)
      HStack {
        NativeCardButton(title: L("Try again")) { attempt += 1 }
        NativeCardHandoff(openInWeb: env.openInWeb)
      }
    case .ready(let review):
      if let preview = review.preview {
        NativeOutreachPreviewView(preview: preview, recorded: false)
        Text(review.sendable ? L("Messages can't be taken back once they are sent.")
          : L("Nobody on the list can be sent this message.")).font(.caption).foregroundStyle(palette.textMuted)
      }
    }
    HStack {
      NativeCardButton(title: L("Send"), prominent: true, disabled: !(reviewed?.sendable ?? false) || env.busy) {
        if let reviewed { env.decide("approved", nil, reviewed.revision) }
      }
      NativeCardButton(title: L("Cancel"), disabled: env.busy) { env.decide("rejected", nil, nil) }
      if env.busy { ProgressView() }
    }
  }

  /// What was decided, with the batch as it was recorded when the request was made.
  @ViewBuilder private var recorded: some View {
    if let preview = NativeOutreachPreview(env.context["preview"]) {
      NativeOutreachPreviewView(preview: preview, recorded: true)
    }
    switch env.approval["status"].text {
    case "approved": Text(L("Approved. Open the batch to check delivery.")).font(.caption)
    case "rejected": Text(L("Not approved. Nothing will be sent.")).font(.caption)
    case "cancelled": Text(L("Cancelled. Nothing will be sent.")).font(.caption)
    default: Text(L("Approval expired. Nothing will be sent.")).font(.caption)
    }
  }

  private func openBatch(_ batch: String) -> some View {
    let name = reviewed?.preview?.name ?? NativeOutreachPreview(env.context["preview"])?.name ?? L("Outreach")
    return NativeCardButton(title: String(format: L("Open %@"), name)) {
      env.navigate("/comms/outreach/batches/" + batch)
    }
  }
}
