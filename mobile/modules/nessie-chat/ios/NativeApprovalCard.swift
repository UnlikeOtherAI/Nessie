import SwiftUI

/// The in-conversation doorway of a suspended tool gate or a proposed publication
/// (`metadata.approvalGate`). It resolves the opaque approval id through the same viewer-scoped endpoint as
/// the web card and answers it with `POST /api/approvals/:id/resolve`. An email is approved only after its
/// complete frozen draft has been read and shown. Requests that need their own form (customer record
/// changes, outreach batches, DeepCRM continuations, ticket comments and customer replies) stay on the web.
struct NativeApprovalCard: View {
  @EnvironmentObject private var palette: ChatPalette
  @Environment(\.chatCardRevisions) private var revisions
  let api: ChatAPI
  let message: ChatValue
  let navigate: (String) -> Void
  let openInWeb: (() -> Void)?
  @State private var approval: ChatValue = .null
  @State private var draft: ChatValue = .null
  @State private var draftFailed = false
  @State private var problem: String?
  @State private var busy = false
  @State private var settled: String?

  private var gate: ChatValue { message["metadata"]["approvalGate"] }
  private var approvalID: String { gate["approvalId"].text }
  private var tool: String { gate["toolName"].text }
  private var context: ChatValue { approval["context"] }
  private var status: String { settled ?? (approval == .null ? gate["status"].text : approval["status"].text) }
  private var active: Bool {
    gate["status"].text == "pending" && approval["status"].text == "pending" && settled == nil
  }

  /// Kinds whose approval is another feature's own form.
  private static let webActions: Set<String> = [
    "deepcrm.tool.continue", "clients.batch.send", "clients.record.apply"
  ]

  private var needsWeb: Bool {
    Self.webActions.contains(gate["action"].text) || Self.webActions.contains(approval["action"].text)
      || tool == "clients_reply" || (tool == "ticket_comment_add" && context["publicationPreview"].yes)
  }

  private var draftPath: String? {
    switch tool {
    case "gmail_draft_send": "/api/gmail/drafts/approvals/" + approvalID + "/draft"
    case "email_send": "/api/agent-email/approvals/" + approvalID + "/draft"
    case "email_subscribers_send": "/api/agent-email/approvals/" + approvalID + "/subscriber-email"
    case "mailbox_send": "/api/mailbox-connections/approvals/" + approvalID + "/draft"
    default: nil
    }
  }
  private var isMail: Bool { draftPath != nil }
  private var canApprove: Bool { active && !busy && (!isMail || draft != .null) }

  private var headline: String {
    if !context["headline"].text.isEmpty { return context["headline"].text }
    if !approval["reason"].text.isEmpty { return approval["reason"].text }
    switch gate["action"].text {
    case "knowledge.page.publish": return L("A page is waiting to be published.")
    case "agent.todo_template.publish": return L("A to-do template is waiting for approval.")
    default:
      let named = tool.isEmpty ? gate["action"].text : tool
      return String(format: L("The agent is waiting before it can run %@."), named)
    }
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

  // MARK: Reading and answering

  @MainActor private func load() async {
    guard UUID(uuidString: approvalID) != nil else {
      problem = L("Approval details are no longer available.")
      return
    }
    do {
      let read = try await api.get("/api/approvals/" + approvalID)
      guard read.id == approvalID else { throw ChatFailure(message: L("Approval details are no longer available.")) }
      approval = read
      problem = nil
      if gate["status"].text == "pending", read["status"].text == "pending", let draftPath {
        do {
          draft = try await api.get(draftPath)
          draftFailed = false
        } catch {
          draft = .null
          draftFailed = true
        }
      }
    } catch { problem = L("Approval details are no longer available.") }
  }

  private func resolve(_ resolution: String) {
    guard active, !busy, resolution == "rejected" || canApprove else { return }
    busy = true
    Task {
      defer { busy = false }
      do {
        try await api.get("/api/approvals/" + approvalID + "/resolve", "POST", ["resolution": resolution])
        settled = resolution
        draft = .null
        await load()
      } catch { problem = L("Could not resolve approval") + ": " + error.localizedDescription }
    }
  }

  /// The thing being decided, when it has a page of its own.
  private var subject: (label: String, path: String)? {
    let page = context["pageId"].text
    let space = context["spaceId"].text
    if gate["action"].text == "knowledge.page.publish", UUID(uuidString: page) != nil, UUID(uuidString: space) != nil {
      return (L("Open page"), "/knowledge-base?spaceId=" + space + "&pageId=" + page)
    }
    let agent = approval["agentId"].text
    if gate["action"].text == "agent.todo_template.publish", UUID(uuidString: agent) != nil {
      return (L("Open to-dos"), "/admin/agents/" + agent + "?tab=activity")
    }
    return nil
  }

  // MARK: Drawing

  var body: some View {
    NativeCardPanel {
      if needsWeb {
        Text(L("Needs your approval")).font(.caption.weight(.semibold)).foregroundStyle(palette.warning)
        NativeCardHandoff(openInWeb: openInWeb)
      } else if approval == .null, problem == nil {
        ProgressView()
      } else if approval != .null {
        approvalBody
      }
      if let problem {
        NativeCardProblem(message: problem, retry: { Task { await load() } }, openInWeb: openInWeb)
      }
    }
    .task(id: approvalID + "/" + revisions.revision(approvalID)) { if !needsWeb { await load() } }
  }

  @ViewBuilder private var approvalBody: some View {
    HStack {
      Text(L("Needs your approval")).font(.caption.weight(.semibold)).foregroundStyle(palette.warning)
      Spacer()
      if !active { NativeCardStatus(text: statusLabel) }
    }
    Text(headline).font(.headline)
    if !context["audience"].text.isEmpty { Text(context["audience"].text).font(.subheadline.weight(.semibold)) }
    if !context["boundaryReason"].text.isEmpty {
      let reason = context["boundaryReason"].text
      Text(isMail ? reason : L("Your assistant wasn’t sure this fits your note, so it’s asking.") + " " + reason)
        .font(.caption).foregroundStyle(palette.textMuted)
    }
    details
    mailDraft
    if let subject { NativeCardButton(title: subject.label) { navigate(subject.path) } }
    if active {
      HStack {
        NativeCardButton(title: isMail ? L("Send") : L("Approve"), prominent: true, disabled: !canApprove) {
          resolve("approved")
        }
        NativeCardButton(title: L("Cancel"), disabled: busy) { resolve("rejected") }
        if busy { ProgressView() }
      }
    }
  }

  @ViewBuilder private var details: some View {
    let summary = context["inputSummary"].text
    if !summary.isEmpty, !isMail {
      if context["contentPreview"].yes {
        Text(summary).font(.caption.monospaced()).textSelection(.enabled)
      } else {
        DisclosureGroup(L("Details")) {
          Text(summary).font(.caption.monospaced()).textSelection(.enabled)
            .frame(maxWidth: .infinity, alignment: .leading)
        }.font(.caption)
      }
    }
  }

  /// The complete frozen email, shown before anyone can send it.
  @ViewBuilder private var mailDraft: some View {
    if isMail, active {
      if draft != .null {
        VStack(alignment: .leading, spacing: 4) {
          row(L("From"), draft["mailboxAddress"].text)
          row(L("To"), draft["to"].items.map(\.text).joined(separator: ", "))
          if !draft["cc"].items.isEmpty { row(L("Cc"), draft["cc"].items.map(\.text).joined(separator: ", ")) }
          if !draft["bcc"].items.isEmpty { row(L("Bcc"), draft["bcc"].items.map(\.text).joined(separator: ", ")) }
          row(L("Subject"), draft["subject"].text)
          Divider()
          Text(draft["text"].text).textSelection(.enabled).frame(maxWidth: .infinity, alignment: .leading)
          ForEach(Array(draft["attachments"].items.enumerated()), id: \.offset) { _, file in
            Label(file["filename"].text, systemImage: "paperclip").font(.caption)
          }
        }
      } else if draftFailed {
        Text(L("The complete email can no longer be read. It cannot be approved."))
          .font(.caption).foregroundStyle(palette.danger)
      } else {
        HStack { ProgressView(); Text(L("Loading the full email to send…")).font(.caption) }
      }
    }
  }

  private func row(_ label: String, _ value: String) -> some View {
    HStack(alignment: .firstTextBaseline) {
      Text(label).font(.caption).foregroundStyle(palette.textMuted).frame(width: 64, alignment: .leading)
      Text(value).textSelection(.enabled)
    }
  }
}
