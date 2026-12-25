import NessieUI
import SwiftUI

/// The mailbox an "Email received" trigger watches, as the web reads it (`emailStateFromTrigger`). A legacy
/// trigger may name only the account's id. An arrival watch has its own words and is not one of these.
struct TriggerMailbox: Equatable {
  let account: String
  let kind: String
  let legacy: Bool

  init?(_ trigger: ChatValue) {
    guard ConversationTriggerFacts.isEmailReceived(trigger) else { return nil }
    let config = trigger["config"]
    guard config["watch"] == .null else { return nil }
    let source = config["emailSource"]["account"]
    if !source.id.isEmpty {
      (account, kind, legacy) = (source.id, source["kind"].text, false)
      return
    }
    let routing = config["mailboxRouting"]
    let filter = config["filter"]
    account = routing["accountId"].text.isEmpty ? filter["connectionId"].text : routing["accountId"].text
    if routing["source"].text == "mailbox" || filter["source"].text == "mailbox" {
      kind = "mailbox"
    } else if routing["source"].text == "provider" || ["google", "microsoft"].contains(filter["provider"].text) {
      kind = "provider"
    } else {
      kind = ""
    }
    legacy = true
  }

  func choice(in options: ChatValue) -> ChatValue? {
    options["accounts"].items.first {
      $0["account"].id == account && (kind.isEmpty || $0["account"]["kind"].text == kind)
    }
  }
}

/// An agent's choices of mailbox, read once for a whole list of triggers.
struct TriggerMailboxes {
  var options: ChatValue?
  var failed = false

  @MainActor static func read(_ api: ChatAPI, agent: String) async -> TriggerMailboxes {
    do {
      return TriggerMailboxes(
        options: try await api.get("/api/v1/workflows/agents/" + agent + "/email-trigger-options"))
    } catch { return TriggerMailboxes(failed: true) }
  }
}

/// Under an email trigger's row: the mailbox, which opens its settings, and what a legacy trigger keeps.
struct ConversationTriggerMailbox: View {
  let trigger: ChatValue
  let mailboxes: TriggerMailboxes
  let open: (String) -> Void

  var body: some View {
    if let source = TriggerMailbox(trigger) {
      VStack(alignment: .leading, spacing: NessieSpace.s4) {
        if let choice = mailboxes.options.flatMap({ source.choice(in: $0) }) {
          NessieLink(choice["label"].text) { open(address(choice)) }
        } else {
          Text(missing).nessieText(.caption, .inkSubtle)
        }
        if source.legacy { Text(triggerWord("emailReceived.legacy")).nessieText(.caption, .inkSubtle) }
      }
      .frame(maxWidth: .infinity, alignment: .leading)
      .nessiePageMargin()
    }
  }

  private var missing: String {
    if mailboxes.failed { return triggerWord("emailReceived.sourceError") }
    return mailboxes.options == nil ? "…" : triggerWord("emailReceived.sourceUnavailable")
  }

  private func address(_ choice: ChatValue) -> String {
    let root = choice["personal"].yes ? "/settings/accounts/" : "/admin/email-addresses/"
    let prefix = choice["account"]["kind"].text == "provider" ? "comms:" : "mailbox:"
    return root + prefix + choice["account"].id
  }
}
