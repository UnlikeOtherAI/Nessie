import NessieUI
import SwiftUI

/// Paying for numbers, one payment each. A number is added by itself once its payment is confirmed.
struct OrgPhonePayments: View {
  let desk: OrgPhoneDesk
  let operations: [String]
  /// Called with the numbers added, when the person is done.
  let done: ([String]) -> Void
  /// Settled payments: the number each one added, or an empty text.
  @State private var settled: [String: String] = [:]
  @State private var quote: ChatValue?

  var body: some View {
    let added = operations.compactMap { settled[$0] }.filter { !$0.isEmpty }
    let count = operations.count
    NessieSection(
      OrgWords.adminPlural("sms.payment.title", count),
      footer: quote.map { quote in
        OrgWords.adminPlural("sms.payment.summary", count, ["price": OrgPhones.money(quote)])
          + (takesTexts ? " " + adminText("sms.payment.textFunding") : "")
      }
    ) {
      ForEach(operations, id: \.self) { id in
        OrgPhonePayment(
          desk: desk, operationID: id, quoted: { quote = $0 }, settled: { settled[id] = $0 },
          open: count == 1 ? { done([$0]) } : nil)
      }
    }
    if operations.allSatisfy({ settled[$0] != nil }) {
      OrgButton(title: added.isEmpty ? adminText("sms.chooseNumber") : adminText("sms.done"), primary: true) {
        done(added)
      }
    }
  }

  private var takesTexts: Bool {
    desk.numbers.contains { $0["smsCapable"].yes && operations.contains($0["operation"].id) }
  }
}

/// One number's payment. Its state is read again by itself until it settles.
private struct OrgPhonePayment: View {
  let desk: OrgPhoneDesk
  let operationID: String
  let quoted: (ChatValue) -> Void
  let settled: (String) -> Void
  /// Opens the number once it exists, when it is the only one being paid for.
  let open: ((String) -> Void)?
  @Environment(\.scenePhase) private var scene
  @StateObject private var action = OrgAction()
  @State private var result: ChatValue?
  @State private var unread = false
  @State private var attempt = 0
  @State private var finished = false
  @State private var stopping = false

  private var path: String { OrgPhones.base + "operations/" + adminSegment(operationID) }
  private var state: String { result?["state"].text ?? "" }
  private var payment: String { result?["paymentState"].text ?? "" }
  private var isAdded: Bool { state == "succeeded" }
  private var isEnded: Bool { state == "cancelled" || (state == "failed" && payment == "ended") }
  private var isStopping: Bool { state == "payment_cancellation_pending" }
  private var isWaiting: Bool { state == "awaiting_payment" }
  private var canPay: Bool {
    isWaiting && payment == "payment_required" && result?["checkoutUrl"].text.isEmpty == false
  }
  /// The payment page has not been made yet.
  private var isPreparing: Bool {
    state == "payment_not_started" || (isWaiting && payment == "payment_required" && !canPay)
  }
  private var isPaid: Bool { isWaiting && payment == "paid" }
  private var needsRecovery: Bool {
    result?.id.isEmpty == false && !isAdded && !isEnded && !isStopping && !isWaiting && state != "payment_not_started"
  }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s12) {
      if let result {
        let number = result["phoneNumber"].text
        let price = result["paymentQuote"]
        NessieListRow(
          number.isEmpty ? adminText("sms.numberDetails") : number,
          subtitle: [
            price == .null ? "" : adminText("sms.payment.monthly", ["price": OrgPhones.money(price)]), status,
          ].filter { !$0.isEmpty }.joined(separator: "\n"),
          leading: .icon(isAdded ? .checkCircle : .phone, tone: isAdded ? .success : .neutral),
          accessory: outcome.map { .pill($0, tone: isAdded ? .success : .neutral) } ?? .none, subtitleLines: 6)
        actions(result)
      } else if unread {
        NessieErrorState(adminText("sms.loadFailed"), layout: .inline) { attempt += 1 }
      } else {
        NessieSpinner().frame(maxWidth: .infinity)
      }
      OrgProblem(action: action)
    }
    .task(id: attempt) { await follow() }
    .onChange(of: scene) { _, phase in if phase == .active { attempt += 1 } }
    .nessieConfirm(
      adminText("sms.payment.cancelTitle"), isPresented: $stopping, message: adminText("sms.payment.cancelConfirm"),
      confirmTitle: adminText("sms.payment.cancel"), cancelTitle: adminText("sms.back"), onConfirm: stop)
  }

  private var outcome: String? {
    if isAdded { return adminText("sms.payment.added") }
    return isEnded ? adminText("sms.payment.notAdded") : nil
  }

  /// A line only when there is news.
  private var status: String {
    if isAdded || isEnded || canPay { return "" }
    if isStopping {
      return payment == "refund_required"
        ? adminText("sms.payment.states.refund_required") : adminText("sms.payment.states.ending")
    }
    if isPreparing { return adminText("sms.payment.preparing") }
    if needsRecovery {
      return state == "acquisition_billing_pending"
        ? adminText("sms.payment.states.refund_required") : adminText("sms.operationPending")
    }
    let shown = payment.isEmpty ? "unavailable" : payment
    return adminText("sms.payment.states.\(shown)")
  }

  @ViewBuilder private func actions(_ result: ChatValue) -> some View {
    if canPay {
      OrgButton(title: adminText("sms.payment.pay"), primary: true, loading: action.running == "pay", run: pay)
    }
    if isPaid || state == "payment_not_started" {
      OrgButton(
        title: isPaid ? adminText("sms.payment.continue") : adminText("sms.payment.next"), primary: true,
        loading: action.running == "continue", run: resume)
    }
    if needsRecovery, let open { OrgButton(title: adminText("sms.numberDetails")) { open(result.id) } }
    if isWaiting || state == "payment_not_started" || (isStopping && action.failure != nil) {
      OrgButton(
        title: adminText("sms.payment.cancel"), loading: action.running == "cancel", disabled: action.busy
      ) {
        // Nothing can have been paid yet, so there is nothing to warn about.
        if state == "payment_not_started" || payment == "payment_required" { stop() } else { stopping = true }
      }
    }
  }

  private func show(_ value: ChatValue) {
    result = value
    if value["paymentQuote"] != .null { quoted(value["paymentQuote"]) }
    if isAdded { settled(value.id) } else if isEnded { settled("") }
  }

  /// Every four seconds until the payment settles. A payment being stopped is asked to stop again instead.
  @MainActor private func follow() async {
    unread = false
    while !Task.isCancelled {
      if !action.busy {
        do {
          let step = isStopping ? "/cancel-payment" : "/payment-status"
          let value = try await desk.session.post(path + step)
          guard !Task.isCancelled else { return }
          if !action.busy { show(value) }
        } catch {
          if !Task.isCancelled { unread = true }
          return
        }
      }
      if isAdded || isEnded { return await desk.read() }
      if isPaid, !finished {
        finished = true
        resume()
      }
      do { try await Task.sleep(for: .seconds(4)) } catch { return }
    }
  }

  private func pay() {
    run("pay") {
      let value = try await desk.session.post(path + "/payment-status")
      show(value)
      if canPay { desk.session.openExternal(value["checkoutUrl"].text) }
    }
  }

  /// Adds the number once billing confirms its payment.
  private func resume() {
    run("continue") {
      let value = try await desk.session.post(path + "/continue")
      show(value)
      await desk.read()
      if needsRecovery || isAdded, let open, !value.id.isEmpty { open(value.id) }
    }
  }

  private func stop() {
    run("cancel") {
      show(try await desk.session.post(path + "/cancel-payment"))
      await desk.read()
    }
  }

  private func run(_ step: String, _ work: @escaping @MainActor () async throws -> Void) {
    action.run(step, message: { OrgBillings.message(desk.session, $0) }, work)
  }
}
