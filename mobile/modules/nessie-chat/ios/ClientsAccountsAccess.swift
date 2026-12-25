import SwiftUI

struct AccountsPeople: View {
  let api: ChatAPI
  let endpoint: ChatValue
  let reload: () -> Void
  @StateObject private var action = AccountsAction()
  @State private var person = ""
  @State private var role = "responder"
  @State private var presence: [String: ChatValue] = [:]
  private var path: String { accountsAPI + "/" + endpoint.id }

  /// The server's entry, offline when there is none; the viewer is online unless they chose Away.
  private func state(_ person: String) -> String {
    let entry = presence[person]
    guard person == api.userID else {
      let reported = entry?["state"].text ?? ""
      return reported.isEmpty ? "offline" : reported
    }
    return entry?["manualState"].text == "away" ? "away" : "online"
  }

  private func mark(_ person: String) -> some View {
    let colors = ["online": Color.green, "away": Color.orange]
    return Circle().fill(colors[state(person)] ?? Color.secondary).frame(width: 8, height: 8)
      .accessibilityLabel(accountsText("presence." + state(person)))
  }

  private func change(_ suffix: String, _ method: String, _ payload: [String: Any]) {
    action.run(refusal: { _ in accountsText("accounts.changeError") }) {
      try await api.get(path + suffix, method, payload)
      try Task.checkCancellation()
      reload()
    }
  }
  private func roles(_ title: String, selection: Binding<String>) -> some View {
    Picker(title, selection: selection) {
      ForEach(["responder", "manager"], id: \.self) { Text(accountsText("accounts.roles." + $0)).tag($0) }
    }
  }

  var body: some View {
    Section(accountsText("accounts.access")) {
      AccountsHint(text: accountsText("accounts.accessHelp"))
      AccountsLoad(load: { try await api.get(path + "/grants") }) { response in
        let grants = response["grants"].items
        ForEach(grants, id: \.self) { grant in
          let id = grant["userId"].text
          HStack { mark(id); Text(grant.label) }
          if response["canManage"].yes {
            roles(grant.label, selection: Binding(get: { grant["role"].text }, set: {
              change("/grants/" + id, "PUT", ["role": $0])
            }))
            Button(accountsText("accounts.remove") + " · " + grant.label, role: .destructive) {
              change("/grants/" + id, "DELETE", ["remove": true])
            }
          } else { LabeledContent(grant.label, value: accountsText("accounts.roles." + grant["role"].text)) }
        }
        if response["canManage"].yes {
          AccountsLoad(load: { try await api.get(path + "/grant-candidates") }) { directory in
            Picker(accountsText("accounts.addPerson"), selection: $person) {
              Text(accountsText("accounts.choosePerson")).tag("")
              ForEach(directory["users"].items.filter { candidate in !grants.contains { $0["userId"].text ==
                candidate.id } }, id: \.id) {
                Text($0.label).tag($0.id)
              }
            }
            roles(accountsText("accounts.grantRole"), selection: $role)
            Button(accountsText("accounts.addAccess")) { change("/grants/" + person, "PUT", ["role": role]) }
              .disabled(person.isEmpty)
          }
          if endpoint["provider"].text == "email" {
            Picker(accountsText("accounts.monitor"), selection: Binding(get: { response["monitorUserId"].text },
              set: { if !$0.isEmpty { change("/monitor", "PATCH", ["monitorUserId": $0]) } })) {
                Text(accountsText("accounts.chooseMonitor")).tag("")
                ForEach(grants, id: \.self) { grant in Text(grant.label).tag(grant["userId"].text) }
              }
            AccountsHint(text: accountsText("accounts.monitorHelp"))
          }
        }
      }
      if let error = action.error { Text(error) }
    }.disabled(action.busy)
      .task {
        let list = try? await api.get("/api/v1/identity/presence")
        presence = Dictionary((list?["users"].items ?? []).map { ($0["userId"].text, $0) }) { first, _ in first }
      }
  }
}
