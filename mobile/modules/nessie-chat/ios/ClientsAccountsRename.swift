import SwiftUI

/// Where a channel's mailbox sign-in is edited: the person's own settings for a personal channel.
func accountsMailboxSettingsRoute(_ endpoint: ChatValue) -> String {
  let root = endpoint["audience"].text == "personal" ? "/settings/accounts" : "/admin/connections"
  return root + "/mailbox:" + endpoint["mailboxConnectionId"].text
}

/// **Edit** on every email channel: the mailbox it connects, or, on a shared Google account, its name.
struct AccountsChannelEdit: View {
  let api: ChatAPI
  let endpoint: ChatValue
  let navigate: (String) -> Void
  let reload: () -> Void
  @State private var renaming = false

  var body: some View {
    let mailbox = !endpoint["mailboxConnectionId"].text.isEmpty
    if mailbox && endpoint["canEditMailbox"].yes {
      Button(accountsText("mailbox.edit")) { navigate(accountsMailboxSettingsRoute(endpoint)) }
    } else if endpoint["provider"].text == "email" && !mailbox && endpoint["canManage"].yes
      && endpoint["status"].text != "disconnected" {
      Button(accountsText("mailbox.edit")) { renaming = true }
        .sheet(isPresented: $renaming) {
          AccountsRename(api: api, endpoint: endpoint) { renaming = false; reload() }
        }
    }
  }
}

private struct AccountsRename: View {
  let api: ChatAPI
  let endpoint: ChatValue
  let done: () -> Void
  @Environment(\.dismiss) private var dismiss
  @StateObject private var action = AccountsAction()
  @State private var name: String
  @State private var missing = false

  init(api: ChatAPI, endpoint: ChatValue, done: @escaping () -> Void) {
    self.api = api
    self.endpoint = endpoint
    self.done = done
    _name = State(initialValue: endpoint["label"].text)
  }

  private func save() {
    let value = name.trimmingCharacters(in: .whitespacesAndNewlines)
    missing = value.isEmpty
    if value.isEmpty { return }
    if value == endpoint["label"].text { dismiss(); return }
    action.run(refusal: { _ in accountsText("accounts.rename.failed") }) {
      try await api.get(accountsAPI + "/" + endpoint.id + "/label", "POST", ["label": value])
      try Task.checkCancellation()
      done()
    }
  }

  var body: some View {
    NavigationStack {
      ThemedForm {
        AccountsHint(text: accountsText("accounts.rename.help", ["address": endpoint["address"].text]))
        Section(accountsText("accounts.rename.name")) {
          TextField(accountsText("accounts.rename.name"), text: $name)
            .onChange(of: name) { _, value in
              missing = false
              if value.count > 120 { name = String(value.prefix(120)) }
            }
          if missing { Text(accountsText("common.required")).font(.footnote).foregroundStyle(.red) }
        }
        Button(accountsText("common.save"), action: save)
        if let error = action.error { Text(error).foregroundStyle(.red) }
      }.disabled(action.busy)
        .navigationTitle(accountsText("accounts.rename.title"))
        .toolbar { Button(accountsText("common.cancel")) { dismiss() } }
    }.onDisappear { action.cancel() }
  }
}
