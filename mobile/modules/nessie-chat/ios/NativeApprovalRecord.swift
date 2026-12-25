import SwiftUI

/// A stage change or a next step an agent proposes for a customer's client record. It is drawn from the entry as
/// the viewer reads it from the conversation, never from a stored sentence, and Approve is offered only for the
/// open entry that belongs to this approval and that this reader may answer. Nothing a customer or the agent
/// wrote is drawn as anything but text.
struct NativeRecordApproval: View {
  enum Phase: Equatable {
    case loading
    case unavailable
    case ready(NativeRecordEntry, flagged: Bool)
  }

  @EnvironmentObject private var palette: ChatPalette
  @Environment(\.locale) private var locale
  let env: NativeApprovalEnv
  @State private var phase: Phase = .loading

  private var context: NativeRecordContext? { NativeRecordContext(env.approval) }

  @MainActor private func read(_ context: NativeRecordContext) async {
    do {
      let records = try await env.api.get("/api/v1/comms/conversations/" + context.conversationID + "/records")
      guard let entry = NativeRecordEntry.find(in: records, context: context) else {
        phase = .unavailable
        return
      }
      let flagged = records["flaggedMessageIds"].items.contains {
        NativeApprovalModel.sameID($0.text, context.inboundMessageID)
      }
      phase = .ready(entry, flagged: flagged)
    } catch {
      if !Task.isCancelled { phase = .unavailable }
    }
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 8) {
      if let context {
        switch phase {
        case .loading: ProgressView()
        case .unavailable: fallback(context)
        case .ready(let entry, let flagged): ready(entry, flagged: flagged)
        }
      } else {
        Text(L("This request could not be read.")).font(.caption).foregroundStyle(palette.danger)
      }
    }
    .task(id: env.id + "#\(env.refusals)" + (env.active ? "#live" : "#closed")) {
      if let context { await read(context) }
    }
  }

  private func fallback(_ context: NativeRecordContext) -> some View {
    VStack(alignment: .leading, spacing: 8) {
      Text(L("The agent proposed a change to a client record. Open the conversation in the Inbox to see it."))
        .font(.callout)
      NativeCardButton(title: L("Open conversation")) {
        env.navigate("/comms/conversations/" + context.conversationID)
      }
    }
  }

  @ViewBuilder private func ready(_ entry: NativeRecordEntry, flagged: Bool) -> some View {
    let applied = entry.status == "applied"
    let waiting = entry.status == "awaiting_approval" && entry.approvalID != nil
    if flagged {
      Text(L("Check this message before replying. It may contain instructions aimed at the agent."))
        .font(.caption).foregroundStyle(palette.warning)
    }
    Text(applied ? what(entry) : String(format: L("%1$@: %2$@"), entry.agent, what(entry))).font(.callout)
    if waiting {
      Text(L("Agent suggestion based on the customer’s message.")).font(.caption).foregroundStyle(palette.textMuted)
    }
    if let line = statusLine(entry) { Text(line).font(.caption).foregroundStyle(palette.textMuted) }
    if waiting, entry.canDecide, !entry.showable {
      Text(L("The assignee’s name could not be read, so this cannot be approved here."))
        .font(.caption).foregroundStyle(palette.warning)
    }
    if let path = entry.recordPath, ["failed", "expired"].contains(entry.status) {
      NativeCardButton(title: L("Open the client record")) { env.navigate(path) }
    }
    if env.active, entry.answerable(approvalID: env.id) {
      HStack {
        NativeCardButton(title: L("Approve"), prominent: true, disabled: env.busy) { env.decide("approved", nil, nil) }
        NativeCardButton(title: L("Cancel"), disabled: env.busy) { env.decide("rejected", nil, nil) }
        if env.busy { ProgressView() }
      }
    }
  }

  // MARK: Words

  /// What the entry says, in the reader's words. The client, stage and title came from a customer's messages.
  private func what(_ entry: NativeRecordEntry) -> String {
    let client = entry.clientLabel ?? L("this client")
    let done = entry.status == "applied"
    if entry.kind == "stage" {
      if let from = entry.currentStage, !done {
        return String(format: L("proposes moving %1$@ from “%2$@” to “%3$@”"), client, from, entry.stage)
      }
      let line = done ? L("Moved %1$@ to “%2$@”") : L("proposes moving %1$@ to “%2$@”")
      return String(format: line, client, entry.stage)
    }
    let assignee = entry.assignee ?? L("a person whose name could not be read")
    return String(
      format: done
        ? L("Next step created for %1$@: “%2$@”, assigned to %3$@, due %4$@")
        : L("proposes a next step for %1$@: “%2$@”, assigned to %3$@, due %4$@"),
      client, entry.title, assignee, NativeApprovalTime.day(entry.dueDate, locale: locale))
  }

  /// Where an entry stands, or why a settled proposal did not happen.
  private func statusLine(_ entry: NativeRecordEntry) -> String? {
    switch entry.status {
    case "awaiting_approval":
      return entry.canDecide ? L("Waiting for a person") : L("Waiting for a person who answers this channel")
    case "declined", "expired", "failed": return failure(entry.failureReason ?? entry.status)
    default: return nil
    }
  }

  private func failure(_ reason: String) -> String {
    switch reason {
    case "person_required": L("Only a person can apply this, so nothing was applied.")
    case "other_team": L("It was approved from another team, so nothing was applied.")
    case "presser_not_on_channel": L("The person who approved does not answer this channel, so nothing was applied.")
    case "malformed": L("The proposal could not be read, so nothing was applied.")
    case "no_record": L("The customer is no longer linked to a client record, so nothing was applied.")
    case "no_stage_field": L("The client record has no stage to change.")
    case "unknown_stage": L("The client record has no stage with that name.")
    case "crm_confirmation": L("The CRM did not confirm the change. Check the client record.")
    case "record_changed": L("The conversation now points at a different client record, so nothing was applied.")
    case "cancelled", "declined": L("A person cancelled it.")
    case "expired": L("Nobody decided within a day.")
    default: L("The CRM refused the change. Check the client record.")
    }
  }
}
