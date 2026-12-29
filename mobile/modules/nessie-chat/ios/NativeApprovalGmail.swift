import SwiftUI

/// Stopping the asking belongs beside the question: approve this send and add the rule that lets the agent
/// send from this Gmail account without confirming. It never applies to a schedule or an automation.
struct NativeGmailStopAsking: View {
  @EnvironmentObject private var palette: ChatPalette
  let env: NativeApprovalEnv
  let canApprove: Bool
  @Binding var saving: Bool
  @State private var duration = "30d"
  @State private var failed = false

  var body: some View {
    VStack(alignment: .leading, spacing: 6) {
      Picker(L("How long to stop asking"), selection: $duration) {
        Text(L("for today")).tag("today")
        Text(L("for 30 days")).tag("30d")
        Text(L("until I turn it off")).tag("forever")
      }.font(.caption).disabled(!canApprove || saving)
      NativeCardButton(title: L("Approve, and don’t ask again"), disabled: !canApprove || saving) { grant() }
      Text(L("Adds a rule to Connected accounts: this agent may send from this Gmail account without confirming. "
        + "It never applies to a schedule or an automation.")).font(.caption).foregroundStyle(palette.textMuted)
      if failed { Text(L("Could not save that rule")).font(.caption).foregroundStyle(palette.danger) }
    }
  }

  private func grant() {
    guard canApprove, !saving else { return }
    saving = true
    failed = false
    Task {
      defer { saving = false }
      do {
        _ = try await env.api.get("/api/v1/comms/gmail/send-grants/from-approval", "POST",
          ["approvalId": env.id, "duration": duration, "mode": "always"])
        env.decide("approved", nil, nil)
      } catch { failed = true }
    }
  }
}
