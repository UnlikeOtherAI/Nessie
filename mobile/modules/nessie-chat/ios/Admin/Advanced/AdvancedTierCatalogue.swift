import NessieUI
import SwiftUI

/// What a model costs in credits, as this team's billing terms have it.
struct AdvancedModelPrice {
  struct Line { let label: String, value: String, note: String }

  /// Null until the prices are read.
  let raw: ChatValue
  let loading: Bool

  private func figure(_ value: ChatValue, missing: String) -> String {
    let credits = value.text
    if credits.isEmpty { return missing }
    let parts = credits.split(separator: ".", maxSplits: 1).map(String.init)
    let whole = parts.first.flatMap(Double.init).map { AdvancedCopy.number($0) } ?? credits
    let separator = chatLocale().decimalSeparator ?? "."
    return parts.count > 1 ? whole + separator + parts[1] : whole
  }

  private var available: Bool { raw["status"].text == "available" }

  var summary: String {
    if loading { return adminText("aiModels.pricing.loading") }
    if !available { return adminText("aiModels.pricing.unavailable") }
    if !raw["dimensions"].items.isEmpty { return adminText("aiModels.pricing.variable") }
    return adminText("aiModels.pricing.summary", [
      "input": figure(raw["input"], missing: "—"), "output": figure(raw["output"], missing: "—")
    ])
  }

  private var timed: Bool { raw["dimensions"].items.contains { !$0["time_band"].text.isEmpty } }

  var base: [Line] {
    guard available, !timed else { return [] }
    let none = adminText("aiModels.pricing.unavailable")
    var lines = [
      Line(label: adminText("aiModels.pricing.input"), value: figure(raw["input"], missing: none), note: ""),
      Line(label: adminText("aiModels.pricing.output"), value: figure(raw["output"], missing: none), note: "")
    ]
    if !raw["cached_input"].advancedIsNull {
      lines.append(Line(
        label: adminText("aiModels.pricing.cachedInput"), value: figure(raw["cached_input"], missing: none),
        note: ""))
    }
    return lines
  }

  var reason: String {
    if timed { return adminText("aiModels.pricing.timeBands") }
    if loading { return adminText("aiModels.pricing.loading") }
    if raw.advancedIsNull { return adminText("aiModels.pricing.loadFailed") }
    return adminText("aiModels.pricing.reasons." + (raw["reason"].text.advancedFilled ?? "missing"))
  }

  var dimensions: [Line] { raw["dimensions"].items.map(line) }

  private func line(_ item: ChatValue) -> Line {
    let expiry = chatDate(item["evidence_expires_at"].text)
    let expired = expiry.map { $0 <= Date() } ?? false
    var direction = adminText("aiModels.pricing." + item["direction"].text)
    if item["unit"].text == "cached_tokens" {
      direction = item["direction"].text == "input"
        ? adminText("aiModels.pricing.cachedInput") : item["label"].text
    }
    let band = item["time_band"].text
    var notes = ["endpoint", "service_tier", "region"].compactMap { item[$0].text.advancedFilled }
    if !item["context_min"].advancedIsNull || !item["context_max"].advancedIsNull {
      notes.append(adminText("aiModels.pricing.context", [
        "min": String(Int(item["context_min"].advancedNumber ?? 0)),
        "max": item["context_max"].advancedNumber.map { String(Int($0)) } ?? "∞"
      ]))
    }
    if item["requires_provider_receipt"].yes { notes.append(adminText("aiModels.pricing.receipt")) }
    var about = [notes.joined(separator: " · ")]
    if item["credits"].advancedIsNull, !expired {
      about.append(adminText("aiModels.pricing.otherUnit", ["unit": item["unit"].text]))
    }
    return Line(
      label: band.isEmpty ? item["label"].text : adminText("aiModels.pricing." + band) + " · " + direction,
      value: expired
        ? adminText("aiModels.pricing.expired")
        : figure(item["credits"], missing: adminText("aiModels.pricing.unavailable")),
      note: about.filter { !$0.isEmpty }.joined(separator: "\n"))
  }
}

/// Every model this Nessie can run, what it costs, which levels use it, and a one-message test.
struct AdvancedTierCatalogue: View {
  let session: AdminSession
  let settings: ChatValue
  let draft: AdvancedPlanDraft
  @StateObject private var actions = AdvancedActions()
  @State private var query = ""
  @State private var page = 1
  @State private var pageSize = 25
  @State private var prices = [String: ChatValue]()
  @State private var collects: Bool?
  @State private var loadingPrices = true
  @State private var tests = [String: ChatValue]()
  @State private var selected: ChatValue?

  private func key(_ choice: ChatValue) -> String { choice["provider"].text + "/" + choice["model"].text }

  private var found: [ChatValue] {
    let terms = query.lowercased().split(whereSeparator: \.isWhitespace)
    return settings["choices"].items.filter { choice in
      let text = ["displayName", "model", "providerDisplayName", "provider"].map { choice[$0].text }
        .joined(separator: " ").lowercased()
      return terms.allSatisfy { text.contains($0) }
    }
  }

  var body: some View {
    let models = found
    let pageCount = max(1, (models.count + pageSize - 1) / pageSize)
    let current = min(page, pageCount)
    let shown = Array(models.dropFirst((current - 1) * pageSize).prefix(pageSize))
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      AdvancedText(adminText("aiModels.catalogue.intro"))
      NessieSearchField(text: $query, placeholder: adminText("aiModels.catalogue.findPlaceholder"))
        .nessiePageMargin()
      AdvancedText(
        query.isEmpty
          ? AdvancedCopy.adminCount("aiModels.models.count", models.count)
          : AdvancedCopy.adminCount("aiModels.models.matching", models.count))
      AdvancedNotice(adminText("aiModels.pricing.scope"))
      if collects == false { AdvancedNotice(adminText("aiModels.pricing.noCollection")) }
      AdvancedOutcome(actions: actions)
      list(shown)
      if !models.isEmpty {
        AdminPager(
          page: current, pageCount: pageCount, total: models.count, pageSize: pageSize, onPage: { page = $0 },
          onPageSize: {
            pageSize = $0
            page = 1
          })
      }
    }
    .onChange(of: query) { page = 1 }
    .task(id: shown.map(key)) { await readPrices(shown) }
    .nessieSheet(selected?["model"].text ?? "", isPresented: .advancedPresence($selected), size: .large) {
      if let selected { details(selected) }
    }
  }

  @ViewBuilder private func list(_ shown: [ChatValue]) -> some View {
    if settings["choices"].advancedIsNull {
      AdvancedNotice(adminText("aiModels.plan.catalogueUnavailable"), tone: .danger)
    } else if shown.isEmpty {
      NessieEmptyState(
        query.isEmpty ? adminText("aiModels.models.noModels") : adminText("aiModels.models.noMatches"))
    } else {
      NessieSection {
        ForEach(shown.map { AdvancedKeyed(id: key($0), item: $0) }) { row in
          NessieListRow(
            row.item["model"].text, subtitle: summary(row.item), accessory: .chevron, subtitleLines: 12
          ) { selected = row.item }
        }
      }
    }
  }

  private func price(_ choice: ChatValue) -> AdvancedModelPrice {
    let raw = prices[key(choice)] ?? .null
    return AdvancedModelPrice(raw: raw, loading: loadingPrices && raw.advancedIsNull)
  }

  private func summary(_ choice: ChatValue) -> String {
    ([
      choice["providerDisplayName"].text + " · " + AdvancedHosting.region(choice), price(choice).summary
    ] + draft.uses(choice)).joined(separator: "\n")
  }

  @ViewBuilder private func details(_ choice: ChatValue) -> some View {
    let price = price(choice)
    AdvancedText(summary(choice))
    AdvancedButton(
      actions.busy == nil ? adminText("aiModels.models.table.test") : adminText("aiModels.models.testing"),
      loading: actions.busy != nil
    ) { test(choice) }
    if let test = tests[key(choice)] {
      AdvancedNotice(sentence(choice, test), tone: test["ok"].yes ? .success : .danger)
    }
    AdvancedOutcome(actions: actions)
    NessieSection {
      NessieValueRow(adminText("aiModels.pricing.modelName"), value: choice["displayName"].text)
      NessieValueRow(adminText("aiModels.pricing.providerId"), value: choice["provider"].text)
    }
    NessieSection(
      adminText("aiModels.pricing.heading"), footer: price.base.isEmpty ? price.reason : nil
    ) {
      ForEach(Array((price.base + price.dimensions).enumerated()), id: \.offset) { _, line in
        NessieListRow(
          line.label, subtitle: line.note.advancedFilled, meta: line.value, subtitleLines: 6)
      }
    }
    AdvancedNotice(adminText("aiModels.pricing.estimate"))
  }

  private func test(_ choice: ChatValue) {
    actions.run(key(choice), saying: adminText("aiModels.models.testFailedToSend")) {
      tests[key(choice)] = nil
      tests[key(choice)] = try await session.post(
        "/api/v1/inference/models/test", ["model": choice["model"].text, "provider": choice["provider"].text])
    }
  }

  private func sentence(_ choice: ChatValue, _ test: ChatValue) -> String {
    let model = choice["displayName"].text
    let provider = choice["providerDisplayName"].text
    let seconds = String(format: "%.1f", (test["latencyMs"].advancedNumber ?? 0) / 1000)
    let reply = test["reply"].text
    let reason = test["failure"]["message"].text
    if test["ok"].yes {
      return reply.isEmpty
        ? adminText("aiModels.models.testWorksNoReply", ["model": model, "seconds": seconds])
        : adminText("aiModels.models.testWorks", ["model": model, "seconds": seconds, "reply": reply])
    }
    return reason.isEmpty
      ? adminText("aiModels.models.testFailedNoReason", ["model": model, "provider": provider])
      : adminText("aiModels.models.testFailed", ["model": model, "provider": provider, "message": reason])
  }

  /// Prices of the page in view, read again each minute.
  @MainActor private func readPrices(_ shown: [ChatValue]) async {
    guard !shown.isEmpty else { return }
    let pairs = shown.map { ["provider": $0["provider"].text, "model": $0["model"].text] }
    loadingPrices = true
    while !Task.isCancelled {
      let answer = try? await session.post("/api/v1/inference/model-prices", ["models": pairs])
      guard !Task.isCancelled else { return }
      if let answer {
        for price in answer["models"].items { prices[key(price)] = price }
        collects = answer["paymentCollectionEnabled"].yes
      }
      loadingPrices = false
      try? await Task.sleep(for: .seconds(60))
    }
  }
}
