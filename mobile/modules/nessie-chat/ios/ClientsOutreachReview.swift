import NessieUI
import SwiftUI

/// What pressing Send would do, worked out on the server while the person watches, then Send itself.
struct ReachReview: View {
  let api: ChatAPI
  let path: String
  /// Why this person may not press Send on this channel, or empty.
  let blocked: String
  let sent: (ChatValue) -> Void
  @Environment(\.dismiss) private var dismiss
  @State private var preview = ChatValue.null
  @State private var revision = 0
  @State private var progress = ChatValue.null
  @State private var attempt = 0
  @State private var changed = false
  @State private var sending = false
  @State private var error = ""

  var body: some View {
    ThemedList {
      if changed { Text(reachText("r.review.changed")).font(.footnote) }
      if !error.isEmpty {
        ReachFailure(message: error) { attempt += 1 }
      } else if preview == .null {
        reading
      } else {
        ready
      }
    }.navigationTitle(reachText("r.review.title")).disabled(sending).interactiveDismissDisabled(sending)
    .toolbar { Button(reachText("r.actions.cancel")) { dismiss() }.disabled(sending) }
    .task(id: attempt) { await read() }
  }

  @ViewBuilder private var reading: some View {
    let looked = progress["looked"].count
    let total = progress["total"].count
    let label = total > 0
      ? reachText("r.review.reading", ["looked": String(looked), "total": String(total)])
      : reachText("r.review.starting")
    Text(label)
    NessieProgressBar(value: total > 0 ? Double(looked) / Double(total) : 0, label: label)
  }

  @ViewBuilder private var ready: some View {
    let count = preview["recipients"].count
    let schedule = reachDate(preview["scheduledFor"].text)
    LabeledContent(reachText("r.new.channel"),
      value: preview["endpoint"].label + " · " + preview["endpoint"]["address"].text)
    LabeledContent(reachText("r.purpose.label"), value: reachText("r.purpose." + preview["purpose"].text))
    LabeledContent(reachText("r.recipients.title"), value: "\(count)")
    LabeledContent(reachText("r.setup.when"), value: schedule?.formatted() ?? reachText("r.setup.whenNow"))
    ForEach(preview["skipped"].reachObject.keys.sorted(), id: \.self) { key in
      let left = preview["skipped"][key].count
      if left >= 1 {
        LabeledContent(reachText("c.skipped." + key), value: "\(left)")
      }
    }
    ForEach(preview["languages"].items, id: \.self) { entry in
      let tag = entry["language"].text
      Section(reachText("c.languageRow", ["language": Locale.current.localizedString(forIdentifier: tag) ?? tag,
        "count": "\(entry["recipients"].count)"])) {
        if entry["sample"] == .null { Text(reachText("c.noSample")) } else {
          if !entry["sample"]["subject"].text.isEmpty { Text(entry["sample"]["subject"].text).bold() }
          if preview["channel"].text == "email" {
            ReachReadEmail(api: api, words: entry["sample"]["body"].text)
          } else { Text(entry["sample"]["body"].text) }
        }
      }
    }
    Section(reachText("c.cost")) { cost }
    if count < 1 {
      Text(reachText("r.review.nobody"))
    } else if !blocked.isEmpty {
      Text(blocked)
    } else {
      Text(reachText("r.review.irreversible"))
      Button(reachCount(schedule == nil ? "r.review.confirm" : "r.review.confirmScheduled", count)) {
        Task { await send() }
      }
    }
  }

  @ViewBuilder private var cost: some View {
    let estimate = preview["estimate"]
    if case let .number(credits) = estimate["credits"], !estimate["currency"].text.isEmpty {
      Text(reachText("c.credits", ["credits": credits.formatted(), "currency": estimate["currency"].text]))
    } else {
      Text(reachText(preview["channel"].text == "email" ? "c.free" : "c.pricedWhenSent"))
    }
    if estimate["segments"] != .null {
      Text(reachText("c.segments", ["segments": "\(estimate["segments"].count)"]))
    }
    if estimate["translations"].count >= 1 {
      LabeledContent(reachText("c.translations"),
        value: reachText("c.translationsValue", ["count": "\(estimate["translations"].count)"]))
    }
  }

  /// The audience is read a slice a request. A long list takes as long as it takes; Cancel stops it.
  @MainActor private func read() async {
    error = ""; preview = .null; progress = .null
    var restart = true
    do {
      let current = try await api.get(path)
      try Task.checkCancellation()
      guard ["draft", "proposed"].contains(current["status"].text) else { sent(current); return }
      while !Task.isCancelled {
        let result = try await api.get(path + "/review", "POST", restart ? ["restart": true] : [:])
        try Task.checkCancellation()
        let latest = result["batch"]
        guard ["draft", "proposed"].contains(latest["status"].text) else { sent(latest); return }
        progress = latest["audienceProgress"]
        if result["preview"] != .null {
          guard !latest.id.isEmpty, result["preview"]["batchId"].text == latest.id,
            case .number = latest["revision"] else { throw URLError(.cannotParseResponse) }
          revision = latest["revision"].count
          preview = result["preview"]
          return
        }
        restart = false
        try await Task.sleep(nanoseconds: 250_000_000)
      }
    } catch {
      if !Task.isCancelled { self.error = reachRefusal(error, reachText("r.review.failed")) }
    }
  }

  @MainActor private func send() async {
    guard blocked.isEmpty && !sending && preview != .null else { return }
    sending = true
    defer { sending = false }
    do {
      sent(try await api.get(path + "/send", "POST", ["expectedRevision": revision]))
    } catch {
      let code = (error as? ChatFailure)?.code ?? ""
      if ["OUTREACH_AUDIENCE_NOT_READY", "OUTREACH_REVISION_CONFLICT", "OUTREACH_RENDERING_STALE"].contains(code) {
        changed = true
        attempt += 1
        return
      }
      preview = .null
      // A lost answer says nothing about what the server did: the batch itself does.
      guard let latest = try? await api.get(path) else {
        let refused = (error as? ChatFailure)?.refusedDefinitively == true
        self.error = refused ? reachRefusal(error, reachText("r.review.sendFailed"))
          : reachText("r.review.unconfirmed")
        return
      }
      if ["draft", "proposed"].contains(latest["status"].text) {
        self.error = reachRefusal(error, reachText("r.review.sendFailed"))
      } else { sent(latest) }
    }
  }
}
