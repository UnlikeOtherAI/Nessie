import NessieUI
import SwiftUI

/// What each model costs per million tokens: the model service's published prices and the ones set here.
struct AdvancedPricingScreen: View {
  static let path = "/api/v1/billing-platform/ledger/tokens/pricing"

  let session: AdminSession
  @StateObject private var actions = AdvancedActions()
  @State private var adding = false
  @State private var replacing: ChatValue?
  @State private var doomed: ChatValue?

  var body: some View {
    AdminScreen(
      title: adminText("opsBudget.pricing.title"), path: session.route.path,
      onRefresh: { await actions.refresh() }
    ) {
      AdvancedButton(adminText("opsBudget.pricing.addPrice"), variant: .primary) { adding = true }
      AdvancedButton(
        actions.busy == "sync" ? adminText("opsBudget.pricing.updating")
          : adminText("opsBudget.pricing.updatePublished"),
        loading: actions.busy == "sync", disabled: actions.busy != nil, action: sync)
      AdvancedText(adminText("opsBudget.pricing.repriceTitle"))
      AdvancedButton(
        actions.busy == "reprice" ? adminText("opsBudget.pricing.repricing")
          : adminText("opsBudget.pricing.reprice"),
        loading: actions.busy == "reprice", disabled: actions.busy != nil, action: reprice)
      AdvancedOutcome(actions: actions)
      AdvancedServerPages(
        session: session, path: Self.path, version: actions.version,
        failure: adminText("opsBudget.pricing.loadFailed")
      ) { prices in
        if prices.isEmpty {
          NessieEmptyState(adminText("opsBudget.pricing.noPrices"))
        } else {
          NessieSection {
            ForEach(Array(prices.enumerated()), id: \.offset) { _, price in row(price) }
          }
        }
      }
    }
    .nessieSheet(adminText("opsBudget.pricing.addPrice"), isPresented: $adding, size: .large) {
      AdvancedPriceForm(session: session, price: .null, saved: saved)
    }
    .nessieSheet(
      adminText("opsBudget.pricing.setYourOwn"), isPresented: .advancedPresence($replacing), size: .large
    ) {
      if let replacing { AdvancedPriceForm(session: session, price: replacing, saved: saved) }
    }
    .nessieConfirm(
      adminText("opsBudget.pricing.deleteTitle"), isPresented: .advancedPresence($doomed),
      message: adminText("opsBudget.pricing.deleteBody"), confirmTitle: adminText("opsBudget.pricing.delete"),
      cancelTitle: adminText("opsBudget.pricing.cancel"), onConfirm: remove)
  }

  private func row(_ price: ChatValue) -> some View {
    let published = price["source"].text == "provider_default"
    let pattern = price["modelPattern"].text
    return NessieListRow(
      price["provider"].text + " · " + (pattern == "*" ? adminText("opsBudget.pricing.everyModel") : pattern),
      subtitle: rates(price).joined(separator: "\n"),
      meta: published ? adminText("opsBudget.pricing.publishedTitle") : adminText("opsBudget.pricing.ownPrices"),
      accessory: published ? .chevron : .none, subtitleLines: 6
    ) {
      if published { replacing = price } else { doomed = price }
    }
  }

  private func rates(_ price: ChatValue) -> [String] {
    var lines = [adminText("opsBudget.pricing.inputOutputRates", [
      "input": rate(price["inputPerMillion"]), "output": rate(price["outputPerMillion"])
    ])]
    let others = [
      (adminText("opsBudget.pricing.cachedInputRate"), price["cachedInputPerMillion"]),
      (adminText("opsBudget.pricing.cachedOutputRate"), price["cachedOutputPerMillion"]),
      (adminText("opsBudget.pricing.cacheReadRate"), price["cacheReadPerMillion"]),
      (adminText("opsBudget.pricing.cacheWriteRate"), price["cacheWritePerMillion"])
    ]
    for (label, value) in others where value.advancedNumber != nil { lines.append(label + ": " + rate(value)) }
    return lines
  }

  private func rate(_ value: ChatValue) -> String {
    value.advancedNumber.map { AdvancedCopy.money($0, digits: 0...6) } ?? "—"
  }

  private func saved() {
    adding = false
    replacing = nil
    actions.refresh()
  }

  private func sync() {
    actions.run("sync", saying: adminText("opsBudget.pricing.syncFailed")) { try await synchronise() }
  }

  private func synchronise() async throws {
    let answer = try await session.post(Self.path + "/sync")
    let count = { (name: String) in AdvancedCopy.number(answer[name].advancedNumber ?? 0) }
    actions.notice = adminText("opsBudget.pricing.syncSuccess", [
      "count": count("publishedModels"), "added": count("added"), "updated": count("updated"),
      "ownerPriced": count("ownerPriced"), "events": count("repricedEvents")
    ])
    actions.refresh()
  }

  private func reprice() {
    actions.run("reprice", saying: adminText("opsBudget.pricing.repriceFailed")) {
      let answer = try await session.post("/api/v1/billing-platform/ledger/tokens/recompute-costs")
      let unpriced = answer["unpricedPairs"].advancedNumber ?? 0
      let done = adminText("opsBudget.pricing.repriceSuccess", [
        "events": AdvancedCopy.number(answer["updatedEvents"].advancedNumber ?? 0)
      ])
      let missing = unpriced > 0
        ? adminText("opsBudget.pricing.unpriced", ["count": AdvancedCopy.number(unpriced)]) : ""
      actions.notice = [done, missing.advancedTrimmed].filter { !$0.isEmpty }.joined(separator: " ")
      actions.refresh()
    }
  }

  /// Without the price set here the published one applies again, so it is read anew.
  private func remove() {
    guard let doomed else { return }
    actions.run("delete", saying: adminText("opsBudget.pricing.deleteFailed")) {
      try await session.delete(Self.path + "/" + advancedSegment(doomed["profileId"].text))
      actions.refresh()
      try? await synchronise()
    }
  }
}

private struct AdvancedPriceForm: View {
  let session: AdminSession
  let saved: () -> Void
  @StateObject private var actions = AdvancedActions()
  @State private var provider: String
  @State private var pattern: String
  @State private var input: String
  @State private var output: String
  @State private var cacheRead: String
  @State private var cacheWrite: String
  @State private var tried = false

  init(session: AdminSession, price: ChatValue, saved: @escaping () -> Void) {
    self.session = session
    self.saved = saved
    _provider = State(initialValue: price["provider"].text)
    _pattern = State(initialValue: price["modelPattern"].text)
    _input = State(initialValue: Self.words(price["inputPerMillion"]))
    _output = State(initialValue: Self.words(price["outputPerMillion"]))
    _cacheRead = State(initialValue: Self.words(price["cacheReadPerMillion"]))
    _cacheWrite = State(initialValue: Self.words(price["cacheWritePerMillion"]))
  }

  /// The number as it is typed: a point for decimals and no grouping, in every language.
  private static func words(_ rate: ChatValue) -> String {
    let style = FloatingPointFormatStyle<Double>.number.precision(.fractionLength(0...10)).grouping(.never)
    return rate.advancedNumber?.formatted(style.locale(Locale(identifier: "en_US_POSIX"))) ?? ""
  }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      AdvancedNotice(adminText("opsBudget.pricing.dialogDescription"))
      AdvancedInput(
        label: adminText("opsBudget.pricing.provider"), text: $provider, required: true,
        help: adminText("opsBudget.pricing.providerHelp"), error: missing(provider), code: true)
      AdvancedInput(
        label: adminText("opsBudget.pricing.modelPattern"), text: $pattern,
        placeholder: adminText("opsBudget.pricing.modelExample"), required: true,
        help: adminText("opsBudget.pricing.modelHelp"), error: missing(pattern), code: true)
      AdvancedText(adminText("opsBudget.pricing.currencyTokens"))
      rate(adminText("opsBudget.pricing.inputRate"), $input)
      rate(adminText("opsBudget.pricing.outputRate"), $output)
      rate(adminText("opsBudget.pricing.cacheReadRate"), $cacheRead, hint: adminText("opsBudget.pricing.inputRate"))
      rate(adminText("opsBudget.pricing.cacheWriteRate"), $cacheWrite, hint: adminText("opsBudget.pricing.inputRate"))
      AdvancedOutcome(actions: actions)
      AdvancedButton(
        actions.busy == nil ? adminText("opsBudget.pricing.save") : adminText("opsBudget.pricing.saving"),
        variant: .primary, loading: actions.busy != nil, action: save)
    }
  }

  private func rate(_ label: String, _ text: Binding<String>, hint: String = "") -> some View {
    AdvancedInput(
      label: label, text: text, placeholder: hint,
      error: tried && !valid(text.wrappedValue) ? adminText("opsBudget.pricing.invalidRates") : nil, code: true)
  }

  private func missing(_ text: String) -> String? {
    tried && text.advancedTrimmed.isEmpty ? adminText("opsBudget.pricing.requiredFields") : nil
  }

  private func number(_ text: String) -> Double? { Double(text.advancedTrimmed) }

  private func valid(_ text: String) -> Bool {
    if text.advancedTrimmed.isEmpty { return true }
    guard let value = number(text) else { return false }
    return value.isFinite && value >= 0
  }

  private func save() {
    tried = true
    guard !provider.advancedTrimmed.isEmpty, !pattern.advancedTrimmed.isEmpty,
          [input, output, cacheRead, cacheWrite].allSatisfy(valid) else { return }
    let body: [String: Any] = [
      "provider": provider.advancedTrimmed, "modelPattern": pattern.advancedTrimmed,
      "inputPerMillion": advancedOrNull(number(input)), "outputPerMillion": advancedOrNull(number(output)),
      "cacheReadPerMillion": advancedOrNull(number(cacheRead)),
      "cacheWritePerMillion": advancedOrNull(number(cacheWrite)), "currency": "USD", "source": "manual"
    ]
    actions.run("save", saying: adminText("opsBudget.pricing.saveFailed")) {
      try await session.post(AdvancedPricingScreen.path, body)
      saved()
    }
  }
}
