import SwiftUI

/// The provider record hosts these same contact controls for each linked contact.
struct ContactsLinkedSection: View {
  let api: ChatAPI
  let contact: ChatValue
  let authority: ChatValue
  let section: String
  let navigate: (String) -> Void
  let refresh: () -> Void
  @Environment(\.recordsNavigation) private var navigation
  @State private var sheet = ""
  @State private var identity: ChatValue = .null
  @State private var unlink = false
  @State private var moving = false
  @State private var busy = false
  @State private var error = ""
  var body: some View {
    Group {
      ContactsMergeRecovery(api:api,contact:contact,refresh:refresh)
      if section == "history" { ContactsHistory(contact: contact) }
      else if section == "conversations" { ContactsConversations(api: api, id: contact.id, navigate: navigate) }
      else {
        Section(contactsText("contact.identities")) {
          ForEach(contact["identities"].items, id: \.id) { item in
            VStack(alignment: .leading) {
              Text(item["senderKey"].text)
              Text(([item["assignment"].label] + item["endpoints"].items.map(\.label)).filter { !$0.isEmpty }.joined(separator:" · ")).font(.caption)
              if contact["canAct"].yes {
                HStack {
                  Button(contactsText("assignment.change")) { if let navigation { navigation.navigate(navigation.address.updating(["assign":item.id])) }
                    else { identity = item; sheet = "assign" } }
                  if contact["identities"].items.count > 1 { Button(contactsText("contact.moveOut")) { identity = item; moving = true } }
                }.buttonStyle(.borderless)
              }
            }
          }
          Button(contactsText("comms.translation.clientCommunication")) { sheet = "language" }
          if contact["canAct"].yes {
            Button(contactsText("contact.mergeInto")) {
              if let navigation { navigation.navigate(navigation.address.updating(["review":"choose"])) }
              else { sheet = "merge" }
            }
            Button(contactsText("assignment.unlink"), role: .destructive) { unlink = true }
          }
        }
      }
      if !error.isEmpty { Text(error).foregroundStyle(.red) }
    }
    .disabled(busy)
    .sheet(isPresented: Binding(get: { !sheet.isEmpty }, set: { if !$0 { sheet = "" } })) {
      if sheet == "language" { ContactsLanguages(api: api, contact: contact) { sheet = ""; refresh() } }
      else { ContactsMatch(api: api, contact: contact, authority: authority, identity: identity, action: sheet) { path in
        sheet = ""; if let path { navigate(path) } else { refresh() }
      } }
    }
    .confirmationDialog(contactsText("contact.moveTitle"), isPresented: $moving, titleVisibility: .visible) {
      Button(contactsText("contact.moveConfirm"), role: .destructive) { mutate(false) }
    }
    .confirmationDialog(contactsText("assignment.unlink"), isPresented: $unlink, titleVisibility: .visible) {
      Button(contactsText("assignment.unlink"), role: .destructive) { mutate(true) }
    }
  }
  func mutate(_ unlink: Bool) {
    guard !busy else { return }; busy = true; error = ""
    Task {
      defer { busy = false }
      do {
        let base = "/api/v1/comms/contacts/" + contactsID(contact.id)
        if unlink { try await api.get(base + "/record-link", "DELETE", ["unlink":true]) }
        else { try await api.get(base + "/identities/" + contactsID(identity.id) + "/split","POST",["split":true]) }
        refresh()
      } catch { self.error = error.localizedDescription }
    }
  }
}

struct ContactsMarketing: View {
  let api: ChatAPI
  let id: String
  let navigate: (String) -> Void
  @State private var data: ChatValue = .null
  @State private var batches: [ChatValue] = []
  @State private var operation = ""
  @State private var suppression: ChatValue = .null
  @State private var reason = ""
  @State private var busy = false
  @State private var error = ""
  var base: String { "/api/v1/comms/newsletter/records/" + contactsID(id) }
  var consent: ChatValue { data["consent"] }
  var body: some View {
    Group {
      if consent != .null || !data["skipped"].items.isEmpty || !data["recent"].items.isEmpty || !batches.isEmpty || !error.isEmpty {
        Section(contactsText("newsletter.record.title")) {
          if consent != .null {
            Text(contactsText("newsletter.record.consent.states." + consent["state"].text))
            if !consent["at"].text.isEmpty { Text(consent["at"].text).font(.caption) }
            Menu(contactsText("newsletter.record.consent.actions.confirm")) {
              ForEach(["confirm","decline","reset"], id: \.self) { action in
                if consent["state"].text != state(action) {
                  Button(contactsText("newsletter.record.consent.actions." + action)) { reason = ""; operation = action }
                }
              }
            }
          }
          ForEach(data["skipped"].items, id: \.id) { row in
            let bounced = row["kind"].text == "bounced"
            let key = bounced ? "bounced" : row["list"] == .null ? "all" : "list"
            Text(contactsText("newsletter.record.skipped." + key).replacingOccurrences(of:"{{email}}",with:row["email"].text).replacingOccurrences(of:"{{when}}",with:row["at"].text).replacingOccurrences(of:"{{list}}",with:row["list"].label))
            Button(contactsText("newsletter.record.undo." + (bounced ? "bounced" : "unsubscribed"))) { suppression = row; operation = "undo" }
          }
          ForEach(data["recent"].items, id: \.self) { row in
            Button(row.label) { navigate("/comms/newsletter/campaigns/" + contactsID(row["campaignId"].text)) }
          }
          ForEach(Array(batches.prefix(5)), id: \.id) { row in Button(row.label) { navigate("/comms/outreach/batches/" + contactsID(row.id)) } }
          if !error.isEmpty { Text(error).foregroundStyle(.red); Button(contactsText("contact.retry")) { Task { await load() } } }
        }
      }
    }.disabled(busy)
    .task(id: id) { await load() }
    .alert(actionTitle, isPresented: Binding(get: { !operation.isEmpty }, set: { if !$0 { operation = "" } })) {
      if operation == "confirm" { TextField(contactsText("newsletter.record.consent.confirmDialog.reason"), text: $reason) }
      Button(contactsText("fields.cancel"), role: .cancel) {}
      Button(actionTitle) { mutate(operation) }.disabled(operation == "confirm" && reason.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
    } message: {
      if !operation.isEmpty {
        Text(contactsText(operation == "undo" ? "newsletter.record.confirm." + (suppression["kind"].text == "bounced" ? "bouncedBody" : "unsubscribedBody") : (operation == "confirm" ? "newsletter.record.consent.confirmDialog.lead" : "newsletter.record.consent." + operation + "Dialog.body")))
      }
    }
  }
  var actionTitle: String {
    operation.isEmpty ? "" : contactsText(operation == "undo" ? "newsletter.record.undo." + (suppression["kind"].text == "bounced" ? "bounced" : "unsubscribed") : "newsletter.record.consent.actions." + operation)
  }
  func state(_ action: String) -> String { action == "confirm" ? "confirmed" : action == "decline" ? "declined" : "not_confirmed" }
  @MainActor func load() async {
    error = ""; data = .null; batches = []
    do {
      data = try await api.get(base)
      batches = try await api.get(contactsURL("/api/v1/comms/outreach/batches", ["recordId":id]))["rows"].items
    } catch { if !Task.isCancelled { self.error = error.localizedDescription } }
  }
  func mutate(_ action: String) {
    guard !busy && !action.isEmpty else { return }; busy = true
    Task {
      defer { busy = false }
      do {
        if action == "undo" { try await api.get("/api/v1/comms/newsletter/suppressions/" + contactsID(suppression.id), "DELETE", ["delete":true]) }
        else {
          var body = ["state":state(action)]
          if action == "confirm" { body["reason"] = reason.trimmingCharacters(in: .whitespacesAndNewlines) }
          try await api.get(base + "/consent","PUT",body)
        }
        await load()
      } catch { self.error = error.localizedDescription }
    }
  }
}
