import SwiftUI

func inboxAgentStatus(_ agent: ChatValue, email: Bool) -> String {
  let key: String
  switch agent["state"].text {
  case "on":
    if email { key = agent["mode"].text == "draft" ? "emailOnDraft" : "emailOnRequest" }
    else { key = agent["mode"].text == "draft" ? "onDraft" : "on" }
  case "working": key = email ? "emailWorking" : "working"
  case "awaiting_approval": key = email ? "emailAwaitingApproval" : "awaitingApproval"
  case "paused_by_person": key = email ? "emailPausedByPerson" : "pausedByPerson"
  case "paused_by_agent": key = agent["detail"].text.isEmpty ? "pausedByAgentNoDetail" : "pausedByAgent"
  case "paused_limit": key = email ? "emailPausedLimit" : "pausedLimit"
  default: key = email ? "emailPausedAuthority" : "pausedAuthority"
  }
  let name = agent["agent"]["name"].text
  return inboxFormat("agentLine." + key, ["agent": name.isEmpty ? inboxText("agents.anAgent") : name, "detail": agent["detail"].text])
}

struct ClientsInboxMailApproval: View {
  let api: ChatAPI
  let base: String
  let refresh: () async -> Void
  @State private var open = false
  @State private var draft = ChatValue.null
  @State private var error = ""
  @State private var busy = false

  var body: some View {
    Button(inboxText("agentLine.review")) { draft = .null; error = ""; open = true }
      .sheet(isPresented: $open) {
        NavigationStack {
          ThemedList {
            if draft == .null && error.isEmpty { ProgressView() }
            if draft != .null {
              LabeledContent(inboxText("newEmail.from"), value: draft["mailboxAddress"].text)
              ForEach(["to", "cc", "bcc"], id: \.self) { key in
                if !draft[key].items.isEmpty {
                  LabeledContent(inboxText("mail." + key), value: draft[key].items.map(\.text).joined(separator: ", "))
                }
              }
              Text(draft["subject"].text).font(.headline)
              Text(draft["text"].text).textSelection(.enabled)
              if !draft["attachments"].items.isEmpty {
                ClientsInboxFiles(api: api, files: draft["attachments"].items, provider: "email")
              }
              ForEach(draft["coveredEmails"].items, id: \.id) { mail in
                Text(mail["subject"].text + " · " + (inboxDate(mail["occurredAt"].text)?.formatted() ?? ""))
              }
              ForEach(draft["externalDisclosureSources"].items, id: \.self) { source in Text(source.text) }
              if draft["status"].text == "pending" {
                Button(inboxText("composer.send")) { decide("approved") }
                Button(inboxText("records.cancel"), role: .destructive) { decide("rejected") }
              }
            }
            if !error.isEmpty { Text(error).foregroundStyle(.red) }
          }.disabled(busy).interactiveDismissDisabled(busy)
          .navigationTitle(inboxText("composer.emailDraft"))
          .toolbar { Button(inboxText("close")) { open = false }.disabled(busy) }
          .task {
            do { draft = try await api.get(base + "/draft-approval") }
            catch { self.error = inboxReason(error) }
          }
        }
      }
  }
  private func decide(_ resolution: String) {
    guard !busy && !draft["approvalId"].text.isEmpty else { return }
    busy = true
    Task {
      defer { busy = false }
      do {
        try await api.get("/api/v1/workflows/approvals/" + inboxSegment(draft["approvalId"].text) + "/resolve", "POST",
          ["resolution": resolution])
        open = false
        await refresh()
      } catch { self.error = inboxReason(error) }
    }
  }
}
