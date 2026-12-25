import SwiftUI

private func accountsIsMeta(_ provider: String) -> Bool { ["facebook", "instagram"].contains(provider) }

/// The one state a channel with a source connection shows beside its name, in the order a person acts on it.
func accountsState(_ endpoint: ChatValue) -> String {
  if endpoint["status"].text == "disconnected" { return "disconnected" }
  if endpoint["connection"]["status"].text == "needs_reauthorization" { return "needs_reconnecting" }
  if endpoint["status"].text == "read_only" {
    return endpoint["provider"].text == "whatsapp" && endpoint["audience"] != .null ? "finishing_setup" : "read_only"
  }
  return "connected"
}

/// A list row's state: a website chat is live once Nessie has seen its code load.
func accountsStateLine(_ endpoint: ChatValue) -> (text: String, attention: Bool) {
  let provider = endpoint["provider"].text
  if provider == "web" && endpoint["status"].text != "disconnected" {
    let live = !endpoint["activatedAt"].text.isEmpty
    return (accountsText(live ? "accounts.webLive" : "accounts.webWaiting"), !live)
  }
  if !accountsIsMeta(provider) && endpoint["connection"] == .null {
    return (accountsText("accounts.status." + endpoint["status"].text), false)
  }
  let state = accountsState(endpoint)
  return (accountsText("accounts.channelState." + state), ["needs_reconnecting", "finishing_setup"].contains(state))
}

/// Whether messages are still arriving: the line a list row adds for the channel's managers.
func accountsHealthLine(_ endpoint: ChatValue) -> String? {
  let provider = endpoint["provider"].text, code = endpoint["syncHealthCode"].text
  if !endpoint["canManage"].yes || code.isEmpty || code == "healthy" { return nil }
  let meta = accountsIsMeta(provider)
  if endpoint["connection"] != .null && !meta
    && (provider == "whatsapp" || endpoint["connection"]["status"].text != "active") { return nil }
  if meta && (endpoint["status"].text == "disconnected" || code == "provider_needs_reauthorization") { return nil }
  let prefix = meta ? "accounts.metaHealth.status." : "accounts.syncHealth.status."
  return accountsText(prefix + code, ["provider": accountsText("providers." + provider)])
}

/// The address, or who reads it when the channel is named after itself.
func accountsSubtitle(_ endpoint: ChatValue, team: String) -> String {
  let address = endpoint["address"].text
  if !address.isEmpty && address != endpoint["label"].text { return address }
  if endpoint["audience"].text == "personal" { return accountsText("audience.onlyYou") }
  if endpoint["audience"].text == "team" && !team.isEmpty {
    return accountsText("audience.sharedWithTeam", ["team": team])
  }
  if !address.isEmpty { return address }
  return endpoint["provider"].text == "web" ? accountsText("accounts.webNoSite") : ""
}

/// Incoming messages: the channel's health, when it last worked, and the one remedy it needs.
struct AccountsIncoming: View {
  let api: ChatAPI
  let endpoint: ChatValue
  let navigate: (String) -> Void
  let reload: () -> Void
  @StateObject private var action = AccountsAction()
  private var provider: String { endpoint["provider"].text }
  private var meta: Bool { accountsIsMeta(provider) }
  private var live: Bool { endpoint["status"].text != "disconnected" }

  var body: some View {
    if endpoint["canManage"].yes || endpoint["canSync"].yes {
      Section(accountsText(meta ? "accounts.metaHealth.title" : "accounts.syncHealth.title")) {
        if meta { social } else { email }
        if action.busy { AccountsHint(text: accountsText("sync.running")) }
        if let error = action.error { Text(error).foregroundStyle(.red) }
      }
    }
  }

  @ViewBuilder private var email: some View {
    let code = endpoint["syncHealthCode"].text
    Text(accountsText("accounts.syncHealth.status." + code))
    if code != "healthy" && endpoint["connection"]["status"].text != "needs_reauthorization" {
      AccountsHint(text: accountsText("accounts.syncHealth.help." + code))
    }
    if !endpoint["lastSyncedAt"].text.isEmpty {
      AccountsHint(text: accountsText("accounts.syncHealth.lastCompleted",
        ["time": DevTime.relative(endpoint["lastSyncedAt"].text)]))
    }
    if endpoint["canSync"].yes { Button(accountsText("accounts.syncHealth.syncNow"), action: sync) }
    if endpoint["canManage"].yes && !endpoint["mailboxConnectionId"].text.isEmpty {
      Button(accountsText("accounts.syncHealth.openMailboxSettings")) {
        navigate(accountsMailboxSettingsRoute(endpoint))
      }
    }
  }

  @ViewBuilder private var social: some View {
    let code = live ? endpoint["syncHealthCode"].text : "disconnected"
    let names = ["provider": accountsText("providers." + provider)]
    Text(accountsText("accounts.metaHealth.status." + code, names))
    if code != "healthy" { AccountsHint(text: accountsText("accounts.metaHealth.help." + code, names)) }
    let checked = endpoint["connection"]["lastVerifiedAt"].text
    if live && !checked.isEmpty {
      AccountsHint(text: accountsText("accounts.metaHealth.lastChecked", ["time": DevTime.relative(checked)]))
    }
    if !live {
      AccountsMetaStart(api: api, label: "accounts.meta.reconnect", navigate: navigate)
    } else if endpoint["canSync"].yes && code == "healthy" {
      Button(accountsText("accounts.metaHealth.import"), action: sync)
    } else if endpoint["canSync"].yes
      && ["not_synced", "temporarily_unavailable", "monitor_needs_reauthorization"].contains(code) {
      Button(accountsText("accounts.metaHealth.retry"), action: sync)
    }
  }

  private func refusal(_ error: Error) -> String {
    let inactive = meta && (error as? ChatFailure)?.code == "CONNECTION_NOT_ACTIVE"
    return accountsText(inactive ? "accounts.metaHealth.reconnectFirst" : "sync.error")
  }

  private func sync() {
    action.run(refusal: refusal) {
      try await api.get(accountsAPI + "/" + endpoint.id + "/sync", "POST", ["history": false])
      try Task.checkCancellation()
      reload()
    }
  }
}

/// How many approved and waiting WhatsApp templates the team holds, and the way to them.
struct AccountsTemplatesLine: View {
  let api: ChatAPI
  let navigate: (String) -> Void

  var body: some View {
    AccountsLoad(load: templates) { result in
      if result != .null {
        AccountsHint(text: summary(result["templates"].items))
        Button(accountsText("templates.channelLine.open")) { navigate("/comms/outreach?tab=templates") }
      }
    }
  }

  private func templates() async throws -> ChatValue {
    (try? await api.get("/api/v1/comms/outreach/templates?channel=whatsapp")) ?? .null
  }

  private func summary(_ templates: [ChatValue]) -> String {
    var approved = 0, waiting = 0
    for template in templates where template["archivedAt"] == .null {
      let variants = template["variants"].items.filter { $0["channel"].text == "whatsapp" }
      if variants.contains(where: { $0["approvalState"].text == "approved" }) { approved += 1 }
      // The newest revision of each language is the one a person is waiting on.
      let newest = Dictionary(grouping: variants) { $0["language"].text }
        .compactMap { $0.value.max { $0["revision"].count < $1["revision"].count } }
      waiting += newest.filter { $0["approvalState"].text == "submitted" }.count
    }
    if approved == 0 && waiting == 0 { return accountsText("templates.channelLine.none") }
    let line = accountsCount("templates.channelLine.approved", approved)
    if waiting == 0 { return line }
    return accountsCount("templates.channelLine.approvedAndWaiting", waiting)
      .replacingOccurrences(of: "{{approved}}", with: line)
  }
}
