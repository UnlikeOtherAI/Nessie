import SwiftUI

struct AccountsServiceEditor: View {
  let api: ChatAPI
  let endpoint: ChatValue
  let selection: AccountsServiceSelection
  let canAuto: Bool
  let done: () -> Void
  @Environment(\.dismiss) private var dismiss
  @StateObject private var action = AccountsAction()
  @State private var draft: AccountsServiceDraft
  @State private var tried = false
  @State private var confirm = false

  init(api: ChatAPI, endpoint: ChatValue, selection: AccountsServiceSelection, canAuto: Bool,
    done: @escaping () -> Void) {
    self.api = api
    self.endpoint = endpoint
    self.selection = selection
    self.canAuto = canAuto
    self.done = done
    _draft = State(initialValue: selection.service == .null
      ? AccountsServiceDraft(provider: endpoint["provider"].text, canAuto: canAuto)
      : AccountsServiceDraft(record: selection.service))
  }

  private var fresh: Bool { selection.service == .null }
  private var web: Bool { endpoint["provider"].text == "web" }
  private var path: String { accountsAPI + "/" + endpoint.id + "/services/" + selection.id }
  /// A new service says what is wrong once Add is pressed; an existing one as it is changed.
  private var issues: [AccountsServiceIssue] {
    fresh && !tried ? [] : draft.check(provider: endpoint["provider"].text).issues
  }

  private func save() {
    tried = true
    guard let payload = draft.check(provider: endpoint["provider"].text).payload else { return }
    action.run(refusal: accountsServiceRefusal) {
      try await api.get(path, "PUT", payload)
      try Task.checkCancellation()
      done()
    }
  }

  @ViewBuilder private func issue(_ at: String) -> some View {
    if let found = issues.first(where: { $0.at == at }) { Text(found.message).font(.footnote).foregroundStyle(.red) }
  }

  var body: some View {
    NavigationStack {
      ThemedForm {
        Section(accountsText("services.dialog.name")) {
          TextField(accountsText("services.dialog.namePlaceholder"), text: $draft.name)
          issue("name")
        }
        Section(accountsText("services.dialog.procedure")) {
          TextField(accountsText("services.dialog.procedurePlaceholder"), text: $draft.procedure, axis: .vertical)
          AccountsHint(text: accountsText("services.dialog.procedureHelp"))
          issue("procedure")
        }
        AccountsServiceFields(fields: $draft.fields, issues: issues)
        AccountsServiceCapabilityForm(api: api, draft: $draft)
        Section { issue("capability") }
        behaviour
        Section(accountsText("services.dialog.more")) {
          LabeledContent(accountsText("services.dialog.perCustomerPerDay")) {
            TextField("", text: $draft.daily).keyboardType(.numberPad).multilineTextAlignment(.trailing)
          }
          LabeledContent(accountsText("services.dialog.perEndpointPerHour")) {
            TextField("", text: $draft.hourly).keyboardType(.numberPad).multilineTextAlignment(.trailing)
          }
          if issues.contains(where: { $0.at == "limits" }) { issue("limits") } else {
            AccountsHint(text: accountsText("services.dialog.limitsHelp", ["customer": "20", "channel": "100"]))
          }
        }
        issue("form")
        Button(accountsText(!fresh ? "common.save" : action.busy ? "services.dialog.creating"
          : "services.dialog.create"), action: save)
        if !fresh { removal }
        if let error = action.error { Text(error).foregroundStyle(.red) }
      }.disabled(action.busy)
        .navigationTitle(accountsText(fresh ? "services.dialog.addTitle" : "services.dialog.editTitle",
          ["name": selection.service["name"].text]))
        .toolbar { Button(accountsText("common.cancel")) { dismiss() } }
    }.onDisappear { action.cancel() }
  }

  private var behaviour: some View {
    Group {
      Section(accountsText("services.dialog.effect")) {
        Picker(accountsText("services.dialog.effect"), selection: Binding(
          get: { draft.effect }, set: { draft.choose(effect: $0, canAuto: canAuto) })) {
          ForEach(["read", "act"], id: \.self) { Text(accountsText("services.effect." + $0)).tag($0) }
        }
      }
      Section(accountsText("services.dialog.identity")) {
        if web {
          AccountsHint(text: accountsText("services.dialog.webSender"))
        } else {
          Picker(accountsText("services.dialog.identity"), selection: $draft.identity) {
            ForEach(["sender", "none"], id: \.self) { Text(accountsText("services.identity." + $0)).tag($0) }
          }
          AccountsHint(text: accountsText("services.dialog.identityHelp." + draft.identity))
        }
        issue("identity")
      }
      Section {
        Toggle(accountsText("services.dialog.approval"), isOn: Binding(
          get: { draft.approval == "ask" },
          set: { draft.approval = $0 ? "ask" : "automatic"; draft.approvalChosen = true }))
          .disabled(!canAuto && draft.approval == "ask")
        AccountsHint(text: accountsText("services.dialog.approvalHelp." + draft.approval))
        if !canAuto { AccountsHint(text: accountsText("services.dialog.approvalManagerOnly")) }
      }
    }
  }

  private var removal: some View {
    Button(accountsText("services.dialog.remove"), role: .destructive) { confirm = true }
      .confirmationDialog(accountsText("services.dialog.removeTitle", ["name": selection.service["name"].text]),
        isPresented: $confirm, titleVisibility: .visible) {
          Button(accountsText("services.dialog.remove"), role: .destructive) {
            action.run(refusal: accountsServiceRefusal) {
              try await api.get(path, "DELETE", ["remove": true])
              try Task.checkCancellation()
              done()
            }
          }
        } message: { Text(accountsText("services.dialog.removeBody")) }
  }
}
