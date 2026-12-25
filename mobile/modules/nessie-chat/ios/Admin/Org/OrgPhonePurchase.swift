import NessieUI
import SwiftUI

/// Choosing numbers for an approved application at a stated monthly price, then paying for each.
struct OrgPhonePurchase: View {
  let desk: OrgPhoneDesk
  let application: ChatValue
  let business: ChatValue
  /// The use chosen among everything on offer; nil lets this page offer the choice itself.
  let requestedUse: String?
  @Binding var operations: [String]
  let back: () -> Void
  @State private var stock: ChatValue?
  @State private var reading = false
  @State private var unread = false
  @State private var attempt = 0
  @State private var digits = ""
  @State private var searched = ""
  @State private var preferred: String?
  /// nil until somebody ticks: until then the first number offered is ticked for them.
  @State private var ticks: [String]?
  @State private var names: [String: String] = [:]
  @State private var addressID = ""
  /// One key per number, kept while its request is the same, so a retry never buys it twice.
  @State private var attempts: [String: (signature: String, key: String)] = [:]
  @State private var buying = false
  @State private var refusal: (number: String, error: Error)?
  @State private var now = Date()

  private var choice: OrgPhoneChoice {
    let rows = (stock?["numbers"].items ?? []).filter {
      $0["country"] == application["country"] && $0["numberType"] == application["numberType"]
    }
    return OrgPhoneChoice(rows, preferring: requestedUse ?? preferred)
  }

  /// Payments begun for this application and not settled.
  private var held: [String] {
    desk.numbers.filter { row in
      let operation = row["operation"]
      return row["applicationId"].text == application.id && operation["kind"].text == "acquire"
        && ["setup", "unacquired"].contains(row["status"].text)
        && (ticks?.isEmpty != false || ticks?.contains(row["number"].text) == true)
        && !["cancelled", "succeeded"].contains(operation["state"].text)
        && !(row["status"].text == "unacquired" && operation["state"].text == "failed")
    }
    .map { $0["operation"].id }
  }

  var body: some View {
    let paying = operations.isEmpty ? (refusal == nil && !buying ? held : []) : operations
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      if let refusal { refused(refusal.number, refusal.error) }
      if application["status"].text != "approved" {
        OrgNote(adminText("sms.approvalBeforePurchase"), tone: .warning)
      } else if !paying.isEmpty {
        OrgPhonePayments(desk: desk, operations: paying, done: settled).id(paying)
          .onAppear { if operations.isEmpty { operations = paying } }
      } else if unread, stock == nil {
        NessieErrorState(adminText("sms.loadFailed"), layout: .inline) { attempt += 1 }
      } else {
        choosing
      }
    }
    .task(id: "\(searched)|\(attempt)|\(paying.isEmpty)") { if paying.isEmpty { await read() } }
  }

  private func refused(_ number: String, _ error: Error) -> some View {
    let code = (error as? ChatFailure)?.code ?? ""
    let words = adminText(
      "sms.numberNotAdded", ["number": number, "reason": OrgPhones.reason(desk.session, error)])
    return OrgNote(
      code.isEmpty ? words : words + "\n" + adminText("sms.errors.codeLabel", ["code": code]), tone: .danger)
  }

  // MARK: Choosing

  @ViewBuilder private var choosing: some View {
    let choice = self.choice
    // A use the application's own numbers no longer offer leaves nothing to choose.
    let available = requestedUse == nil || choice.use == requestedUse ? choice.numbers : []
    let ticked = ticked(available)
    let needing = available.filter {
      ticked.contains($0["number"].text) && $0["addressRequirements"].text != "none"
    }
    if requestedUse == nil {
      OrgPhoneUse(choice: choice, unconfirmed: choice.numbers.contains { $0["voice"] == .null }) { preferred = $0 }
    }
    OrgField(
      label: adminText("sms.digitsToInclude"), text: $digits, placeholder: adminText("sms.digitsPlaceholder"),
      limit: 10
    )
    .keyboardType(.numberPad)
    .onChange(of: digits) { _, typed in
      let plain = typed.filter { ("0"..."9").contains($0) }
      if plain != typed { digits = plain }
    }
    OrgButton(
      title: digits.isEmpty
        ? adminText("sms.showDifferentNumbers") : adminText("sms.findNumbersWith", ["digits": digits]),
      loading: reading, disabled: digits.count == 1 || buying
    ) {
      refusal = nil
      if digits == searched { attempt += 1 } else { searched = digits }
    }
    if reading {
      NessieSpinner(adminText("sms.readingNumbers")).frame(maxWidth: .infinity)
    } else if available.isEmpty {
      NessieEmptyState(
        searched.isEmpty ? adminText("sms.noInventory") : adminText("sms.noNumbersWithDigits"), icon: .phone)
    } else {
      numbers(available, ticked)
    }
    if let first = needing.first {
      OrgPhoneAddress(
        desk: desk, application: application, business: business, value: addressID,
        restriction: first["addressRequirements"].text, takesFirst: true
      ) { addressID = $0 }
    }
    price(available.filter { ticked.contains($0["number"].text) }, needing)
    OrgButton(title: adminText("sms.back"), disabled: buying, run: back)
  }

  private func ticked(_ available: [ChatValue]) -> [String] {
    let offered = available.map { $0["number"].text }
    let present = (ticks ?? []).filter { offered.contains($0) }
    if !present.isEmpty || ticks?.isEmpty == true { return present }
    return Array(offered.prefix(1))
  }

  @ViewBuilder private func numbers(_ available: [ChatValue], _ ticked: [String]) -> some View {
    NessieSection(adminText("sms.availableNumbers")) {
      ForEach(available, id: \.self) { row in
        let number = row["number"].text
        NessieChoiceRow(number, kind: .multiple, isSelected: ticked.contains(number)) {
          guard !buying else { return }
          ticks = ticked.contains(number) ? ticked.filter { $0 != number } : ticked + [number]
        }
      }
    }
    ForEach(ticked, id: \.self) { number in
      OrgField(
        label: adminText("sms.numberNameFor", ["number": number]),
        text: Binding(get: { names[number] ?? "" }, set: { names[number] = $0 }),
        placeholder: adminText("sms.numberNameOptional"), limit: 80)
    }
  }

  // MARK: The price

  private var quote: ChatValue? {
    guard let quote = stock?["monthlyQuote"], quote["direction"].text == "monthly",
      quote["country"] == application["country"], quote["numberType"] == application["numberType"]
    else { return nil }
    return quote
  }

  private var needsRegion: Bool {
    stock?["quotationIssue"].text == "BILLING_REGION_REQUIRED"
      || (refusal?.error as? ChatFailure)?.code == "BILLING_REGION_REQUIRED"
  }

  @ViewBuilder private func price(_ chosen: [ChatValue], _ needing: [ChatValue]) -> some View {
    let offered = stock?["quotation"].text == "available"
    let expiry = quote.flatMap { OrgFormat.date($0["expiresAt"].text) }
    let expired = expiry.map { $0 <= now } ?? false
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      if needsRegion {
        OrgNote(adminText("sms.regionNeeded"), tone: .warning)
        OrgBillingRegion(
          session: desk.session,
          changed: {
            refusal = nil
            attempt += 1
          }, asksOnly: true)
      } else if stock != nil {
        OrgNote(state(expired), tone: offered && quote != nil && !expired ? .info : .warning)
      }
      if offered, let quote, !expired {
        if choice.use != "voiceOnly" {
          Text(adminText("sms.smsPerMessage")).nessieText(.footnote, .inkMuted).nessiePageMargin()
        }
        OrgButton(
          title: OrgWords.adminPlural(
            "sms.addNumbersPrice", chosen.count, ["price": OrgPhones.money(quote, times: chosen.count)]),
          primary: true, loading: buying, disabled: chosen.isEmpty || reading || !isReady(needing)
        ) { Task { await buy(chosen, quote) } }
      } else if offered || stock?["quotationIssue"].text == "NUMBER_TYPE_PRICE_REQUIRED" {
        OrgButton(title: adminText("sms.refreshPrices"), loading: reading) { attempt += 1 }
      }
    }
    .task(id: expiry) {
      guard let expiry else { return }
      try? await Task.sleep(for: .seconds(max(0, expiry.timeIntervalSinceNow) + 0.5))
      if !Task.isCancelled { now = Date() }
    }
  }

  private func state(_ expired: Bool) -> String {
    if stock?["quotationIssue"].text == "NUMBER_TYPE_PRICE_REQUIRED" { return adminText("sms.numberTypePriceMissing") }
    if stock?["quotation"].text == "unavailable" { return adminText("sms.quotationUnavailable") }
    guard let quote else { return adminText("sms.pricingUnavailable") }
    return expired
      ? adminText("sms.quoteExpired") : adminText("sms.monthlyFinalPrice", ["price": OrgPhones.money(quote)])
  }

  /// One address serves every chosen number that needs one.
  private func isReady(_ needing: [ChatValue]) -> Bool {
    guard !needing.isEmpty else { return true }
    guard let address = business["addresses"].items.first(where: { $0.id == addressID }),
      address["state"].text == "ready"
    else { return false }
    let domestic = address["country"] == application["country"]
    return needing.allSatisfy { row in
      switch row["addressRequirements"].text {
      case "local": return domestic
      case "foreign": return !domestic
      default: return true
      }
    }
  }

  @MainActor private func read() async {
    reading = true
    let path = OrgPhones.base + "applications/" + adminSegment(application.id) + "/inventory?allowCalls=false"
    let answer = try? await desk.session.get(path + (searched.isEmpty ? "" : "&digits=" + searched))
    guard !Task.isCancelled else { return }
    if let answer { stock = answer }
    unread = answer == nil
    now = Date()
    reading = false
  }

  /// Pressing the button that states the price accepts it for every ticked number.
  @MainActor private func buy(_ chosen: [ChatValue], _ quote: ChatValue) async {
    guard !buying, let expiry = OrgFormat.date(quote["expiresAt"].text), expiry > Date() else {
      now = Date()
      return
    }
    buying = true
    refusal = nil
    let calls = choice.use != "voiceTextsOnly"
    let named = names
    var begun: [String] = []
    var added: [String] = []
    for row in chosen {
      let number = row["number"].text
      let name = (named[number] ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
      let address = row["addressRequirements"].text == "none" ? "" : addressID
      let called = name.isEmpty ? number : name
      let signature = [called, quote.id, address, String(row["sms"].yes), String(calls)].joined(separator: "|")
      let kept = attempts[number]
      let key = kept?.signature == signature ? kept?.key ?? "" : UUID().uuidString.lowercased()
      attempts[number] = (signature, key)
      do {
        let made = try await desk.act(
          "applications/" + adminSegment(application.id) + "/purchase",
          [
            "number": number, "name": called, "description": "", "quoteId": quote.id,
            "addressId": OrgPhones.orNull(address), "allowCalls": false, "requireSms": row["sms"].yes,
            "requireVoice": calls, "idempotencyKey": key,
          ])
        if !made["operationId"].text.isEmpty, !made["paymentState"].text.isEmpty {
          begun.append(made["operationId"].text)
        } else if !made.id.isEmpty {
          added.append(made.id)
        }
      } catch {
        refusal = (number, error)
        // The offer is out of date once somebody else has taken a number.
        if (error as? ChatFailure)?.code == "NUMBER_UNAVAILABLE" { attempt += 1 }
        break
      }
    }
    buying = false
    if !begun.isEmpty {
      operations = begun
    } else if !added.isEmpty, refusal == nil {
      open(added)
    }
  }

  private func open(_ added: [String]) {
    desk.session.open("/admin/phone-numbers" + (added.count == 1 ? "/" + adminSegment(added[0]) : ""))
  }

  /// Every payment has ended: on to the numbers, or back to choosing when none was added.
  private func settled(_ added: [String]) {
    guard added.isEmpty else { return open(added) }
    operations = []
    ticks = nil
    names = [:]
    attempts = [:]
    refusal = nil
    attempt += 1
  }
}
