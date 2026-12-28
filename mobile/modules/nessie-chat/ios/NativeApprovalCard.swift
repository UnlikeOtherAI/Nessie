import SwiftUI

/// What a decision view needs from the card around it.
struct NativeApprovalEnv {
  let api: ChatAPI
  let id: String
  let gate: ChatValue
  let messageText: String
  let approval: ChatValue
  /// The card and the request both say pending, nobody has answered it here and it has not run out.
  let active: Bool
  let busy: Bool
  /// Counts refused presses, so a view that read something before the press reads it again.
  let refusals: Int
  let navigate: (String) -> Void
  let decide: (_ resolution: String, _ note: String?, _ revision: Int?) -> Void

  var context: ChatValue { approval["context"] }
}

/// The in-conversation doorway of a suspended tool gate or a proposed publication
/// (`metadata.approvalGate`). It resolves the opaque approval id through the same viewer-scoped endpoint as
/// the web card and answers it with `POST /api/v1/workflows/approvals/:id/resolve`. Each kind shows exactly
/// what the person authorises before a press is offered: an email's complete frozen draft, a ticket comment
/// and its screenshots, an outreach batch as the person reads it, a customer record change as the viewer reads
/// it, and DeepCRM's request with the viewer's standing. A kind whose authority sits elsewhere is read-only
/// here and says where it is answered.
struct NativeApprovalCard: View {
  @EnvironmentObject private var palette: ChatPalette
  @Environment(\.chatCardRevisions) private var revisions
  let api: ChatAPI
  let message: ChatValue
  let navigate: (String) -> Void
  @State private var approval: ChatValue = .null
  @State private var problem: String?
  @State private var busy = false
  @State private var settled: String?
  @State private var refusals = 0

  private var gate: ChatValue { message["metadata"]["approvalGate"] }
  private var approvalID: String { gate["approvalId"].text }
  private var kind: NativeApprovalKind { .of(gate: gate, approval: approval) }
  private var active: Bool { NativeApprovalModel.isLive(gate: gate, approval: approval, settled: settled) }

  private var status: String {
    if let settled { return settled }
    let read = approval == .null ? gate["status"].text : approval["status"].text
    return read == "pending" && NativeApprovalModel.isExpired(approval) ? "expired" : read
  }

  private var statusLabel: String {
    switch status {
    case "approved": L("Approved")
    case "rejected": L("Rejected")
    case "expired": L("Expired")
    case "cancelled": L("Cancelled")
    default: L("Pending")
    }
  }

  private var title: String {
    if status == "approved" { return L("Action approved") }
    if status != "pending" { return statusLabel }
    guard kind == .deepCrm, let deep = NativeDeepCrmContext(approval["context"]["deepCrm"]) else {
      return L("Needs your approval")
    }
    return L(deep.kind == .confirm ? "Confirmation needed · DeepCRM" : "Approval needed · DeepCRM")
  }

  private var env: NativeApprovalEnv {
    NativeApprovalEnv(api: api, id: approvalID, gate: gate, messageText: message["content"].text,
      approval: approval, active: active, busy: busy,
      refusals: refusals, navigate: navigate, decide: resolve)
  }

  // MARK: Reading and answering

  @MainActor private func load(clearProblem: Bool = true) async {
    guard UUID(uuidString: approvalID) != nil else {
      problem = L("Approval details are no longer available.")
      return
    }
    do {
      let read = try await api.get("/api/v1/workflows/approvals/" + approvalID, forceNetwork: true)
      guard NativeApprovalModel.bound(gate: gate, approval: read) else {
        throw ChatFailure(message: L("Approval details are no longer available."))
      }
      approval = read
      if clearProblem { problem = nil }
    } catch {
      if Task.isCancelled { return }
      approval = .null
      problem = L("Approval details are no longer available.")
    }
  }

  private func deepCrmRefusal(_ error: Error) -> String? {
    guard kind == .deepCrm, let deep = NativeDeepCrmContext(approval["context"]["deepCrm"]) else { return nil }
    return nativeDeepCrmRefusal((error as? ChatFailure)?.code ?? "", deep)
  }

  /// One answer, sent once. The server decides whether this person may give it and whether the request still
  /// stands; a refusal is said in the reader's language and the request is read again.
  private func resolve(_ resolution: String, _ note: String?, _ revision: Int?) {
    guard active, !busy, resolution == "approved" || resolution == "rejected" else { return }
    var body: [String: Any] = ["resolution": resolution]
    if let note = note?.trimmingCharacters(in: .whitespacesAndNewlines), !note.isEmpty {
      body["note"] = String(note.prefix(2000))
    }
    if resolution == "approved", let revision, revision > 0 { body["outreachReview"] = ["expectedRevision": revision] }
    busy = true
    problem = nil
    Task {
      defer { busy = false }
      do {
        let answer = try await api.get("/api/v1/workflows/approvals/" + approvalID + "/resolve", "POST", body)
        if NativeApprovalModel.bound(gate: gate, approval: answer) {
          approval = answer
          settled = answer["status"].text
        }
        await load()
      } catch {
        let answered = (error as? ChatFailure)?.details["status"].text ?? ""
        if ["expired", "approved", "rejected", "cancelled"].contains(answered) {
          settled = answered
        }
        let failed = L("Could not resolve approval")
        if (error as? ChatFailure)?.code == "DOCUMENT_REVIEW_REQUIRED" {
          problem = L("Check the document and request a fresh review.")
        } else if (error as? ChatFailure)?.code == "PLATFORM_SKILL_CHANGED" {
          problem = L("This skill changed. Check the current version and request publication again.")
        } else if let words = deepCrmRefusal(error) {
          problem = words
        } else {
          problem = kind == .outreach ? reachRefusal(error, failed) : failed
        }
        refusals += 1
        await load(clearProblem: false)
      }
    }
  }

  // MARK: Drawing

  var body: some View {
    NativeCardPanel {
      if approval == .null, problem == nil {
        ProgressView()
      } else if approval != .null {
        HStack {
          Text(title).font(.caption.weight(.semibold)).foregroundStyle(palette.warning)
          Spacer()
          if !active && statusLabel != title { NativeCardStatus(text: statusLabel) }
        }
        decision
      }
      if let problem {
        NativeCardProblem(message: problem, retry: { Task { await load() } })
      }
    }
    .task(id: approvalID + "/" + revisions.revision(approvalID)) { await load() }
    .task(id: approvalID + "/" + approval["documentPublicationOutcome"].text) {
      while approval["documentPublicationOutcome"].text == "processing" {
        do { try await Task.sleep(nanoseconds: 10_000_000_000) } catch { return }
        await load()
      }
    }
  }

  @ViewBuilder private var decision: some View {
    switch kind {
    case .deepCrm: NativeDeepCrmApproval(env: env)
    case .outreach: NativeOutreachApproval(env: env)
    case .record: NativeRecordApproval(env: env)
    case .ticketPublication: NativeTicketApproval(env: env)
    case .clientsReply: NativeClientsReplyApproval(env: env)
    case .tool: NativeToolApproval(env: env, mail: NativeMailSource.of(tool: gate["toolName"].text))
    }
  }
}
