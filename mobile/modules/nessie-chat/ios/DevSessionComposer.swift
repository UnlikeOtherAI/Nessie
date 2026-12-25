import NessieUI
import SwiftUI

/// Where the last message stands, and the owner's composer. While an approval waits, a message typed here declines
/// it and becomes the agent's instruction for what to do instead. Ported from the web's ExecutorConversation.tsx.
struct DevSessionComposer: View {
  let context: DevSessionContext
  let chat: ChatValue

  private var composer: DevSessionAction { context.model.composer }
  private var requests: [ChatValue] { chat["requests"].items }
  private var params: [String: String] { ["computer": context.computer, "program": context.program] }
  private var sendMode: String { chat["sendMode"].text }
  private var draft: String { context.model.draft.text }
  private var held: Bool { composer.busy || composer.unconfirmed || context.model.draft.attempt != nil }
  private var delivered: Bool { context.model.delivered.contains(composer.submittedID) }

  /// The approval a message declines; one answered from its card is not declined a second time.
  private var declines: ChatValue? {
    guard context.canInteract else { return nil }
    return DevRequests.declinedByMessage(requests.filter {
      let local = context.model.answered[$0.id]
      return local == nil || local == .refused
    })
  }

  /// A message is part of the conversation; a secret pasted into it would be too.
  private var secretWaits: Bool {
    context.canInteract && requests.contains { request in
      request["status"].text == "pending" && request["answerable"].yes
        && (request["kind"].text == "secret" || request["questions"].items.contains { $0["secret"].yes })
    }
  }

  var body: some View {
    if composer.submitted != nil {
      DevSessionDelivery(
        api: context.api, base: context.base, action: composer, describe: describe,
        describeRefusal: refusal, extra: recovery)
    }
    if context.model.saveFailed { NessieNotice(devText("detail.draftNotSaved"), tone: .warning) }
    let sendKind = declines == nil ? sendMode : "answer"
    if context.canInteract && (!sendKind.isEmpty || chat["canInterrupt"].yes) {
      form(sendKind)
    } else {
      let key = context.canInteract
        ? "chat.unavailable" : context.online ? "chat.readOnly" : "monitor.offline"
      NessieNotice(devText(key, params))
    }
  }

  @ViewBuilder private func form(_ sendKind: String) -> some View {
    let declining = declines != nil
    let blocked = held || !context.online
    if !sendKind.isEmpty {
      NessieTextArea(
        declining ? devText("chat.declinePlaceholder", params) : devText("chat.message"),
        text: Binding(get: { context.model.draft.text }, set: { context.model.draft.text = $0 }), maxLines: 8
      ).disabled(held)
    }
    NessieButtonRow {
      if !sendKind.isEmpty {
        NessieButton(devText(declining ? "chat.declineSend" : "chat.send." + sendKind), variant: .primary) {
          send(sendKind)
        }
        .disabled(blocked || draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
          || draft.utf16.count > (declining ? 8_000 : 32_000))
      }
      if chat["canInterrupt"].yes {
        NessieButton(devText("chat.interrupt")) { send("interrupt") }.disabled(blocked)
      }
    }
    let hint = !context.online
      ? devText("chat.offlineHint", params)
      : declining
        ? devText("chat.hint.decline", params) : devText("chat.hint." + (sendMode.isEmpty ? "managed" : sendMode))
    Text(secretWaits ? hint + " " + devText("chat.hint.secret") : hint).nessieText(.footnote, .inkMuted)
  }

  private func describe(_ state: String) -> String {
    if composer.kind == "answer" { return devText("request.delivery." + state, params) }
    if delivered { return devText("chat.delivery.delivered", params) }
    if state == "accepted" {
      if composer.kind == "interrupt" { return devText("chat.interruptRequested", params) }
      if ["input_queued", "queued_natively"].contains(composer.code) {
        return devText("chat.delivery.queued", params)
      }
    }
    return devText("chat.delivery." + state, params)
  }

  private func refusal(_ code: String) -> String {
    composer.kind == "answer"
      ? devText("request.refusal." + DevRequests.refusalKey(code), params)
      : devText("chat.delivery.failed", params)
  }

  /// What was sent and may not have arrived, with the way back to it.
  @ViewBuilder private func recovery(_ state: String) -> some View {
    let sent = composer.sentText
    if !sent.isEmpty && !delivered { Text(sent).nessieText(.body, .ink).textSelection(.enabled) }
    if state == "failed" && !sent.isEmpty { NessieButton(devText("chat.restore")) { context.model.draft.text = sent } }
    if state == "outcome_unknown" || state == "expired" {
      NessieButton(devText("detail.checkDelivery")) { composer.refetch(context.api, context.base) }
    }
  }

  private func send(_ kind: String) {
    guard !held, context.online else { return }
    if kind != "answer" {
      context.model.send(kind, context.api, context.base)
    } else if let request = declines {
      context.model.decline(request.id, context.api, context.base)
    }
  }
}
