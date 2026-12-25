import SwiftUI

/// CRM creation, field validation and draft recovery belong to the shared record form.
/// Only list membership and the contact's channel assignments are specific to People.
struct ContactsRecordEditor: View {
  let api: ChatAPI
  let authority: ChatValue
  let contact: ChatValue
  var listID = ""
  let close: (String?) -> Void
  @State private var schema: ChatValue = .null
  @State private var catalog: ChatValue = .null
  @State private var lists: [ChatValue] = []
  @State private var selectedList = ""
  @State private var error = ""
  @State private var created = ""
  @State private var busy = false
  @State private var creatingList = false
  var scope: RecordsScope {
    RecordsScope(kind:"contacts", provider:authority["provider"].text, team:authority["teamId"].text, object:schema["objectId"].text)
  }
  var initial: [String:ChatValue] {
    guard !contact.label.isEmpty else { return [:] }
    let key = schema["nameField"].text
    let composite = schema["fields"].items.first { $0["key"].text == key }?["type"].text == "personal_name"
    return [key:composite ? .object(["first":.string(contact.label)]) : .string(contact.label)]
  }
  var body: some View {
    Group {
      if schema != .null && created.isEmpty {
        RecordsForm(api:api, scope:scope, catalog:catalog, record:.null, suppliedSchema:schema,
          title:contactsText("unlinked.create"), initial:initial,
          context:contact == .null ? "people:" + listID : "contact:" + contact.id) { id,_ in
            created = id
            Task { await finish() }
          }
          .disabled(creatingList)
          .safeAreaInset(edge:.bottom) {
            if contact == .null {
              ContactsDestinationList(api:api,lists:lists,selected:$selectedList,busy:$creatingList)
                .padding(.horizontal).frame(maxWidth:.infinity).background(.bar)
            }
          }
      } else {
        NavigationStack {
          ThemedForm {
            if busy || error.isEmpty { ProgressView() }
            if !error.isEmpty {
              Text(error).foregroundStyle(.red)
              Button(contactsText("contacts.retry")) { Task { if created.isEmpty { await load() } else { await finish() } } }
            }
          }
          .navigationTitle(contactsText("unlinked.create"))
          .toolbar { Button(contactsText("fields.cancel")) { close(nil) }.disabled(busy) }
        }
      }
    }.interactiveDismissDisabled(busy).task { await load() }
  }
  @MainActor func load() async {
    error = ""
    do {
      selectedList = listID
      let source = RecordsScope(kind:"contacts", provider:authority["provider"].text, team:authority["teamId"].text, object:"")
      catalog = try await api.get(source.profile + "/catalog")
      if contact == .null { lists = try await api.get("/api/v1/comms/contact-lists")["lists"].items }
      schema = try await api.get(source.base + "/schema")
    } catch { self.error = contactsRefusal(error, "contacts.loadFailed") }
  }
  @MainActor func finish() async {
    guard !busy && !created.isEmpty else { return }
    busy = true; error = ""
    defer { busy = false }
    do {
      if contact != .null {
        do { try await assignAddresses(created) } catch { close("/comms/customers/" + contactsID(contact.id) + "?link=1"); return }
      }
      if !selectedList.isEmpty {
        try await api.get("/api/v1/comms/contact-lists/" + contactsID(selectedList) + "/members","POST",["recordIds":[created]])
      }
      close("/comms/customers/" + [scope.provider,scope.team,created].map(contactsID).joined(separator:"/"))
    } catch { self.error = contactsRefusal(error, "contacts.unavailable") }
  }
  func assignAddresses(_ id: String) async throws {
    let path = "/api/v1/comms/contacts/" + contactsID(contact.id)
    for _ in 0..<50 {
      let fresh = try await api.get(path)
      if fresh["status"].text == "merged" { return }
      let row = fresh["contact"]
      guard let item = row["identities"].items.first(where: { $0["assignment"] == .null }) else { return }
      try await api.get(path + "/identities/" + contactsID(item.id) + "/assignment", "PUT", [
        "requestId":UUID().uuidString, "expectedRevision":row["revision"].count, "expectedTarget":NSNull(),
        "target":["kind":"person","provider":schema["provider"].text,"objectId":schema["objectId"].text,"recordId":id]])
    }
    throw ChatFailure(message: contactsText("assignment.changedElsewhere"))
  }
}

struct ContactsDestinationList: View {
  let api: ChatAPI
  let lists: [ChatValue]
  @Binding var selected: String
  @Binding var busy: Bool
  var made: (ChatValue) -> Void = { _ in }
  @State private var added: [ChatValue] = []
  @State private var name = ""
  @State private var asking = false
  @State private var error = ""
  var body: some View {
    let rows = lists + added.filter { new in !lists.contains { $0.id == new.id } }
    VStack(alignment:.leading) {
      Menu {
        Button(contactsText("add.list.none")) { selected = "" }
        ForEach(rows,id:\.id) { row in Button(row.label) { selected = row.id } }
        Button(contactsText("lists.new.title")) { name = ""; asking = true }
      } label: {
        LabeledContent(contactsText("add.list.label"),value:rows.first { $0.id == selected }?.label ?? contactsText("add.list.none"))
      }.disabled(busy)
      if !error.isEmpty { Text(error).foregroundStyle(.red) }
    }.alert(contactsText("lists.new.title"),isPresented:$asking) {
      TextField(contactsText("lists.new.name"),text:$name)
      Button(contactsText("fields.cancel"),role:.cancel) {}
      Button(contactsText("lists.new.submit")) {
        busy = true; error = ""
        Task {
          defer { busy = false }
          do {
            let row = try await api.get("/api/v1/comms/contact-lists","POST",["name":name.trimmingCharacters(in:.whitespacesAndNewlines)])
            added.append(row); selected = row.id; made(row)
          } catch {
            let taken = (error as? ChatFailure)?.code == "CONTACT_LIST_NAME_TAKEN"
            self.error = contactsText(taken ? "add.errors.listTaken" : "add.errors.list")
          }
        }
      }.disabled(name.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty || name.count > 120)
    }
  }
}
