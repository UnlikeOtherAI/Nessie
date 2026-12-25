import NessieUI
import SwiftUI

/// An agent's offer to report a Nessie problem to Nessie Support. The person it was offered to sees the
/// question, then the agent's draft to edit and send, then where the answer will come; everyone else in the
/// conversation sees one quiet line and never the report.
struct NativeSupportReportCard: View {
  @EnvironmentObject private var palette: ChatPalette
  let api: ChatAPI
  /// The viewer's presenter of the card, with its `supportReport`.
  let card: ChatValue
  let navigate: (String) -> Void
  let reload: () async -> Void
  @State private var writing = false
  @State private var text: String?
  @State private var busy = false
  @State private var problem: String?

  private var support: ChatValue { card["supportReport"] }
  private var outcome: String { support["outcome"].text }
  private var isOpen: Bool { card["status"].text == "open" }
  private var agent: String { card["agentName"].text.isEmpty ? L("The agent") : card["agentName"].text }
  private var reporter: String {
    support["reporterName"].text.isEmpty ? L("Someone") : support["reporterName"].text
  }
  private var draft: Binding<String> {
    Binding(get: { text ?? support["draft"].text }, set: { text = $0; problem = nil })
  }

  var body: some View {
    if !support["reporter"].yes {
      if outcome != "declined" {
        quiet(outcome == "open"
          ? String(format: L("%1$@ asked %2$@ whether to report this to the Nessie team."), agent, reporter)
          : String(format: L("%@ reported this to Nessie Support."), reporter))
      }
    } else if outcome == "declined" {
      quiet(String(format: L("Not reported. Ask %@ if you change your mind."), agent))
    } else {
      NativeCardPanel { content }
    }
  }

  private func quiet(_ line: String) -> some View {
    Text(line).font(.subheadline).foregroundStyle(palette.textMuted)
  }

  @ViewBuilder private var content: some View {
    if isOpen {
      Text(writing ? L("Report to Nessie Support")
        : L("Would you like me to report this to the Nessie team for fixing?")).font(.headline)
      if writing { form } else { offer }
    } else {
      sent
    }
    if let problem { NessieNotice(problem, tone: .danger) }
  }

  @ViewBuilder private var offer: some View {
    HStack {
      NativeCardButton(title: L("Yes, report it"), prominent: true, disabled: busy) { writing = true }
      NativeCardButton(title: L("Not now"), disabled: busy) { press("decline") }
    }
  }

  @ViewBuilder private var form: some View {
    Text(String(format: L("Sent with it: your name, email, team and company, %@’s name, and your device and "
      + "Nessie version. Nessie Support keeps these to reply to you. They cannot see this chat, and nobody "
      + "else here sees this report."), agent)).font(.subheadline).foregroundStyle(palette.textMuted)
    NessieFormField(String(format: L("%@ wrote this for you. Change anything you like."), agent)) {
      NessieTextArea(L("Report to Nessie Support"), text: draft)
    }
    HStack {
      NativeCardButton(
        title: L("Send"), prominent: true,
        disabled: busy || draft.wrappedValue.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
      ) { press("send") }
      NativeCardButton(title: L("Don’t send"), disabled: busy) { press("decline") }
    }
  }

  @ViewBuilder private var sent: some View {
    let replied = outcome == "replied"
    Text(L("Reported to Nessie Support")).font(.headline)
    NativeCardStatus(text: replied ? L("They replied") : L("Sent"), warning: false)
    if !replied {
      Text(L("They will reply as soon as possible, in your direct messages."))
        .font(.subheadline).foregroundStyle(palette.textMuted)
    }
    if let line = support["sentText"].text.split(whereSeparator: \.isNewline)
      .map({ $0.trimmingCharacters(in: .whitespaces) }).first(where: { !$0.isEmpty }) {
      Text(line).font(.caption).foregroundStyle(palette.textMuted)
    }
    let channel = support["supportChannelId"].text
    if UUID(uuidString: channel) != nil {
      NativeCardButton(title: replied ? L("Read the reply") : L("Open Nessie Support")) {
        navigate("/channels/" + channel)
      }
    }
  }

  private func press(_ action: String) {
    guard !busy else { return }
    busy = true
    problem = nil
    var body: [String: Any] = ["actionKey": action]
    if action == "send" {
      body["values"] = ["report": draft.wrappedValue.trimmingCharacters(in: .whitespacesAndNewlines)]
    }
    let id = card["cardId"].text
    Task {
      defer { busy = false }
      do {
        _ = try await api.get("/api/v1/agents/agent-cards/" + id + "/respond", "POST", body)
      } catch {
        problem = chatProblem(error,
          fallback: L("Could not complete this action. Check the details and try again."))
      }
      await reload()
    }
  }
}
