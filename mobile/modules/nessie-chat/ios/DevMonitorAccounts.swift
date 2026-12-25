import NessieUI
import SwiftUI

/// The subscription accounts the computers report. Duplicate installations report the same allowance,
/// so one account is one row however many computers are signed in to it.
struct DevMonitorAccounts: View {
  let computers: [ChatValue]
  let readings: [String: DevMonitorReading]

  var body: some View {
    let accounts = Self.accounts(computers, readings)
    let all = computers.map { readings[$0.id] ?? DevMonitorReading() }
    Section {
      if all.contains(where: { $0.subscriptionsVisible && $0.snapshot["subscriptionsIncomplete"].yes }) {
        DevNote(text: devText("dashboard.accountsIncomplete"))
      }
      if accounts.isEmpty { DevNote(text: emptyText(all)) }
      ForEach(accounts) { DevMonitorAccount(account: $0) }
    } header: { Text(devText("dashboard.accounts")) }
  }

  private func emptyText(_ all: [DevMonitorReading]) -> String {
    let key: String
    if all.contains(where: \.failed) {
      key = all.contains(where: \.denied) ? "accountsDenied" : "accountsUnavailable"
    } else if all.allSatisfy({ !$0.online && !$0.loading }) {
      key = all.count == 1 ? "accountsOfflineComputer" : "accountsOffline"
    } else if all.contains(where: { $0.loading || ($0.subscriptionsVisible && $0.snapshot == .null) }) {
      key = "quotaLoading"
    } else if all.contains(where: \.subscriptionsVisible) {
      key = "noAccounts"
    } else {
      key = all.count == 1 ? "privateComputer" : "privateAccounts"
    }
    return devText("dashboard." + key, ["computer": computers.map { $0["label"].text }.formatted()])
  }

  struct Account: Identifiable {
    let id: String
    var subscription: ChatValue
    var computers: [ChatValue]
    var stale: Bool

    /// Takes the newer reading of the same account, keeping what an older one alone still knows.
    mutating func merge(_ next: Account) {
      let candidate = next.subscription
      let newer = candidate["checkedAt"].text > subscription["checkedAt"].text
      let fresher = candidate["checkedAt"].text == subscription["checkedAt"].text && stale && !next.stale
      if !candidate["windows"].items.isEmpty && (subscription["windows"].items.isEmpty || newer || fresher) {
        let account = candidate["account"].text.isEmpty ? subscription["account"] : candidate["account"]
        subscription = candidate.devReplacing(["account": account])
        stale = next.stale
      }
      if subscription["account"].text.isEmpty && !candidate["account"].text.isEmpty {
        subscription = subscription.devReplacing(["account": candidate["account"]])
      }
      for computer in next.computers where !computers.contains(where: { $0.id == computer.id }) {
        computers.append(computer)
      }
    }
  }

  /// How one subscription is told apart from another across computers.
  private struct Identity {
    var emails: [String: Set<String>] = [:]
    var workspaces: [String: Set<String>] = [:]

    init(_ subscriptions: [ChatValue]) {
      for subscription in subscriptions {
        let email = Self.clean(subscription["account"])
        let key = subscription["accountKey"].text
        if !email.isEmpty && !key.isEmpty {
          emails[subscription["provider"].text + ":" + key, default: []].insert(email)
        }
      }
      for subscription in subscriptions {
        let workspace = subscription["workspaceKey"].text
        if let id = of(subscription), !workspace.isEmpty { workspaces[id, default: []].insert(workspace) }
      }
    }

    private static func clean(_ value: ChatValue) -> String {
      value.text.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    }

    func of(_ subscription: ChatValue) -> String? {
      let provider = subscription["provider"].text
      let accountKey = subscription["accountKey"].text
      let known = emails[provider + ":" + accountKey]
      var value = Self.clean(subscription["account"])
      if value.isEmpty { value = known?.count == 1 ? known?.first ?? "" : accountKey }
      return value.isEmpty ? nil : provider + ":" + value
    }

    func key(_ subscription: ChatValue, computer: String, index: Int) -> String {
      let id = of(subscription)
      let known = id.flatMap { workspaces[$0] }
      let own = subscription["workspaceKey"].text
      let workspace = !own.isEmpty ? own : (known?.count == 1 ? known?.first ?? "" : "")
      let ambiguous = own.isEmpty && (known?.count ?? 0) > 1
      if let id, !ambiguous { return id + ":" + workspace }
      return "computer:\(computer):\(subscription["provider"].text):\(id ?? ""):\(index)"
    }
  }

  /// The web's `dashboardAccounts`, unchanged in what it merges and what it keeps apart.
  static func accounts(_ computers: [ChatValue], _ readings: [String: DevMonitorReading]) -> [Account] {
    let visible: [(ChatValue, [ChatValue])] = computers.compactMap { computer in
      guard let reading = readings[computer.id], reading.subscriptionsVisible else { return nil }
      return (computer, reading.snapshot["subscriptions"].items)
    }
    let identity = Identity(visible.flatMap(\.1))
    var order: [String] = []
    var groups: [String: Account] = [:]
    for (computer, subscriptions) in visible {
      for (index, subscription) in subscriptions.enumerated() {
        let status = subscription["status"].text
        if ["not_installed", "unsupported"].contains(status) && subscription["account"].text.isEmpty
          && subscription["windows"].items.isEmpty { continue }
        let key = identity.key(subscription, computer: computer.id, index: index)
        let candidate = Account(id: key, subscription: subscription, computers: [computer], stale: status != "ready")
        if groups[key] == nil {
          order.append(key)
          groups[key] = candidate
        } else {
          groups[key]?.merge(candidate)
        }
      }
    }
    return order.compactMap { groups[$0] }
  }
}

private struct DevMonitorAccount: View {
  let account: DevMonitorAccounts.Account

  private var subscription: ChatValue { account.subscription }
  private var provider: String { subscription["provider"].text }

  private func label(_ window: ChatValue) -> String {
    let id = window["id"].text
    if provider == "cursor" && ["totalPercentUsed", "autoPercentUsed", "apiPercentUsed"].contains(id) {
      return devText("dashboard.cursorWindows." + id)
    }
    let kind = devText("subscriptions.window." + window["kind"].text)
    let named = window["label"].text
    if named.isEmpty { return kind }
    return provider == "antigravity" ? named + " · " + kind : named
  }

  private func countdown(_ window: ChatValue) -> String {
    guard let resets = DevTime.date(window["resetsAt"].text) else { return "" }
    let seconds = resets.timeIntervalSinceNow
    return seconds <= 0 ? devText("dashboard.resetDue") : DevBuildWords.duration(seconds * 1_000)
  }

  private func left(_ window: ChatValue) -> String {
    guard let value = DevBuildWords.number(window["remainingPercent"]) else { return "—" }
    return devText("subscriptions.remaining", ["value": String(Int(value.rounded()))])
  }

  var body: some View {
    let windows = subscription["windows"].items
    let primary = windows.first { $0["kind"].text == "weekly" }
      ?? windows.first { $0["kind"].text == "monthly" } ?? windows.first
    let email = subscription["status"].text == "signed_out" ? "" : subscription["account"].text
    let program = devText("subscriptions.program." + provider)
    let identity = !email.isEmpty ? email : subscription["status"].text == "signed_out" ? ""
      : devText(subscription["accountKey"].text.isEmpty ? "dashboard.accountUnknown" : "dashboard.accountUnnamed")
    NessieListRow(
      devDetails(program, subscription["plan"].text),
      subtitle: [identity, account.computers.map { $0["label"].text }.joined(separator: " · ")]
        .filter { !$0.isEmpty }.joined(separator: "\n"),
      meta: primary.map(left) ?? "—", subtitleLines: 4)
    if let primary { quota(primary, headline: true) }
    ForEach(windows.filter { $0 != primary }, id: \.self) { quota($0, headline: false) }
    let credits = subscription["resetCredits"]["availableCount"].count
    if credits > 0 { DevNote(text: devText("dashboard.resetCredits", ["count": String(credits)])) }
    message(program)
  }

  /// The headline window says when it resets; the others also say how much is left.
  private func quota(_ window: ChatValue, headline: Bool) -> some View {
    let due = DevTime.date(window["resetsAt"].text).map { $0 <= Date() } ?? false
    let reset = countdown(window)
    let title = headline && !due && !reset.isEmpty
      ? devText("dashboard.windowResetsIn", ["window": label(window)]) : label(window)
    let extra = due || reset.isEmpty ? reset : devText("dashboard.resetIn") + " " + reset
    return NessieListRow(
      title, subtitle: headline || reset.isEmpty ? nil : extra,
      meta: headline ? (reset.isEmpty ? "—" : reset) : left(window))
  }

  @ViewBuilder private func message(_ program: String) -> some View {
    let status = subscription["status"].text
    let computers = account.computers.map { $0["label"].text }.formatted()
    if status != "ready" {
      let key = status == "signed_out" && !subscription["account"].text.isEmpty
        ? "dashboard.accountReadFailed" : "subscriptions.status." + status
      NessieNotice(subscription["source"].text == "sysmon"
        ? devText("dashboard.grokSource", ["computer": computers])
        : devText(key, ["program": program, "computer": computers]), tone: .warning)
    }
    if let checked = DevTime.date(subscription["checkedAt"].text), -checked.timeIntervalSinceNow > 90,
       !subscription["windows"].items.isEmpty {
      DevNote(text: devText("dashboard.accountStale",
                            ["time": DevTime.relative(subscription["checkedAt"].text)]))
    }
  }
}
