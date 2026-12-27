import SwiftUI

struct RecordsDetail: View {
  let api: ChatAPI
  let scope: RecordsScope
  let catalog: ChatValue
  let authority: ChatValue
  let recordID: String
  let address: RecordsAddress
  let navigate: (String) -> Void
  @State private var detail: ChatValue = .null
  @State private var error = ""
  @State private var finance = false
  @State private var linkedContacts: RecordsContacts?
  private var contacts: [ChatValue] { linkedContacts?.contacts ?? [] }
  @State private var selectedContactID = ""
  @State private var contactError = ""
  @State private var fallback: ChatValue = .null
  @State private var editing = false
  @State private var watching = false
  @State private var lifecycle = false
  @State private var stages = false
  private var stageField: ChatValue? {
    schema["fields"].items.first { ["lifecycle_stage","lifecyclestage"].contains($0["key"].text) &&
      $0["type"].text == "select" && $0["config"]["optionsEditable"] != .flag(false) }
  }
  private var schema: ChatValue { detail["schema"] }
  private var record: ChatValue { detail["record"] }
  private var object: String { schema["objectId"].text }
  private var bound: RecordsScope {
    RecordsScope(kind: scope.kind, provider: scope.provider, team: scope.team, object: object)
  }
  private var role: String {
    if scope.kind == "contacts" { return "person" }
    return catalog["mapping"]["objects"].recordsObject.first { $0.value == schema["objectId"] }?.key ??
      (schema["objectType"].text == "company" ? "business" : schema["objectType"].text == "person" ? "person" : "")
  }
  private var deleted: Bool { !record["deletedAt"].text.isEmpty }
  private var panels: [String] {
    var p = ["details","tasks"]
    switch role {
    case "business": p += ["structure","locations","people"]
    case "location": p += ["structure","people"]
    case "person":
      p.insert(contentsOf: ["overview","timeline"], at: 0)
      if !catalog["mapping"]["objects"]["affiliation"].text.isEmpty { p.append("affiliations") }
      if !contacts.isEmpty { p += ["conversations","history"] }
    default: break
    }
    return p + (finance ? ["finance"] : []) + ["relationships"]
  }
  private var selected: String {
    let target = address["section"]
    return panels.contains(target) ? target : panels[0]
  }
  var body: some View {
    ThemedList {
      if !error.isEmpty {
        if fallback != .null {
          Text(fallback.label).font(.headline)
          ForEach(fallback["emails"].items + fallback["phones"].items, id: \.self) { Text($0.text) }
          Text(fallback["companyLabel"].text)
        }
        RecordsProblem(message: error, retry: { await load() })
        if scope.provider == "deepcrm" { Button(recordsText("watch.title")) { watching = true } }
      } else if detail == .null { ProgressView() }
      else {
        if deleted { Text(recordsText("recordLifecycle.deletedHelp")) }
        else {
          if role == "person" {
            if !contactError.isEmpty {
              RecordsProblem(message: contactError, retry: { await loadContacts() })
            } else if let linkedContacts {
              RecordsPersonIntro(api: api, name: record.label, contacts: contacts, linked: linkedContacts.linked) { other in
                navigate(address.updating(["review": "with:" + other], removing: ["assign","link"]))
              }
            }
          }
          Picker(recordsText("profiles.sections"), selection: Binding(get: { selected }, set: selectPanel)) {
            ForEach(panels, id: \.self) {
              Text(panelLabel($0)).tag($0)
            }
          }
        }
        if selected == "details" || deleted {
          Section {
            if !deleted && role == "affiliation" && record["values"]["end_date"] == .null &&
              !record["redactedKeys"].items.contains(.string("end_date")) &&
              schema["fields"].items.contains(where: { $0["key"].text == "end_date" && !$0["readOnly"].yes }) {
              RecordsEndAffiliation(api: api, scope: bound, schema: schema, record: record, refresh: { Task { await load() } })
            }
            if !deleted { Button(recordsText("editRecord")) { editing = true } }
            if !deleted && schema["canConfigure"].yes && stageField != nil {
              Button(recordsText("lifecycle.edit")) { stages = true }
            }
            ForEach(schema["fields"].items.filter {
              record["redactedKeys"].items.contains($0["key"]) || record["values"][$0["key"].text] != .null
            }, id: \.self) { field in
              let value = record["values"][field["key"].text]
              VStack(alignment: .leading) {
                Text(recordsFieldLabel(field)).font(.caption).foregroundStyle(.secondary)
                if record["redactedKeys"].items.contains(field["key"]) { Text(recordsText("fields.restricted")) }
                else if field["type"].text == "reference" {
                  ForEach(field["multiple"].yes ? value.items : [value], id: \.self) { ref in
                    Button(ref.label.isEmpty ? recordsText("profiles.linkedRecord") : ref.label) {
                      navigate(scope.detail(ref["objectId"].text, ref["recordId"].text))
                    }
                  }
                } else {
                  Text(recordsReadable(value, field: field)).textSelection(.enabled)
                }
              }
            }
          }
          if !deleted && role == "person" {
            ForEach(contacts, id: \.id) { contact in
              ContactsLinkedSection(api: api, contact: contact, authority: authority, section: "details",
                navigate: navigate, refresh: { Task { await loadContacts() } })
            }
            if linkedContacts != nil && contacts.isEmpty {
              Section {
                Text(recordsText("person.noIdentities"))
                Button(recordsText("person.unlinkedDoorway")) { navigate("/comms/customers?view=unlinked") }
              }
            }
            if scope.kind == "contacts" { ContactsMarketing(api: api, id: recordID, navigate: navigate) }
          }
          if !deleted && ["business","location"].contains(role) {
            RecordsAssignments(api: api, scope: bound, record: record, role: role, navigate: navigate)
          }
        } else if ["timeline","overview"].contains(selected) {
          RecordsPerson(api: api, scope: bound, record: record, schema: schema, overview: selected == "overview",
            address: address, select: selectPanel,
            navigate: navigate).id(selected)
        } else if ["conversations","history"].contains(selected),
          let contact = contacts.first(where: { $0.id == selectedContactID }) ?? contacts.first {
          if contacts.count > 1 {
            Picker(recordsText("profiles.roles.person"), selection: Binding(
              get: { contact.id }, set: { selectedContactID = $0 }
            )) {
              ForEach(contacts, id: \.id) { row in
                Text(row.label.isEmpty ? row["identities"].items.first.map(contactsChannelKey) ?? row.id : row.label).tag(row.id)
              }
            }
          }
          ContactsLinkedSection(api: api, contact: contact, authority: authority, section: selected,
            navigate: navigate, refresh: { Task { await loadContacts() } })
            .id(contact.id + ":" + selected)
        } else if selected == "finance", finance {
          ClientsRecordFinance(api: api, provider: scope.provider, teamId: scope.team,
            authorityId: schema["authorityId"].text, role: role, objectId: object, recordId: record.id, navigate: navigate)
        } else if selected == "affiliations" {
          RecordsAffiliations(api: api, scope: bound, record: record, catalog: catalog, navigate: navigate)
        } else if selected == "tasks" {
          RecordsTasks(api: api, scope: bound, recordID: record.id, address: address, navigate: navigate)
        } else {
          RecordsRelations(api: api, scope: bound, schema: schema, catalog: catalog, record: record,
            section: selected, role: role, address: address, navigate: navigate).id(selected)
        }
        if selected != "finance" {
          if !deleted {
            RecordsTickets(api: api, provider: scope.provider, object: object, recordID: record.id, navigate: navigate)
            RecordsPlanned(
              api: api, customer: PlanCustomer(
                provider: scope.provider, team: scope.team, object: object, record: record.id), navigate: navigate)
          }
          Button(recordsText("profiles.openDirectory")) { navigate(scope.directory(object)) }
          if role != "person" { Button(recordsText("fields.title")) { navigate(bound.fields) } }
          if scope.provider == "deepcrm" {
            if !deleted {
              RecordsWatchButton(api: api, path: scope.profile + "/records/" + recordsSegment(recordID) + "/watch",
                showing: watching) { watching = true }
            }
            Button(recordsText(deleted ? "recordLifecycle.restore" : "recordLifecycle.delete"),
              role: deleted ? nil : .destructive) { lifecycle = true }
          }
        }
      }
    }
    .navigationTitle(selected == "finance" ? recordsText("finance") : record.label.isEmpty ? recordsText("detail.title") : record.label)
    .task { await load() }
    .sheet(isPresented: Binding(get: { contactIntent != nil }, set: { if !$0 { closeContactIntent() } })) {
      if let intent = contactIntent {
        if intent.action == "chooseIdentity" {
          NavigationStack {
            ThemedList {
              ForEach(intent.contact["identities"].items, id: \.id) { row in
                Button(contactsChannelKey(row)) {
                  navigate(address.updating(["assign":row.id], removing: ["link"]))
                }
              }
            }
            .navigationTitle(recordsText("assignment.chooseTitle"))
            .toolbar { Button(recordsText("fields.cancel")) { closeContactIntent() } }
          }
        } else {
          ContactsMatch(api: api, contact: intent.contact, authority: authority, identity: intent.identity,
            action: intent.action) { path in
              closeContactIntent()
              if path != nil { Task { await loadContacts() } }
            }.id([intent.action,intent.contact.id,intent.identity.id])
        }
      }
    }
    .sheet(isPresented: $editing) {
      RecordsForm(api: api, scope: bound, catalog: catalog, record: record, suppliedSchema: schema,
        title: record.label) { _, _ in editing = false; Task { await load() } }
    }
    .sheet(isPresented: $stages, onDismiss: { Task { await load() } }) {
      if let stageField { RecordsStageEditor(api: api, scope: bound, schema: schema, field: stageField) }
    }
    .sheet(isPresented: $watching) {
      RecordsWatch(api: api, scope: bound, schema: schema, recordID: recordID)
    }
    .sheet(isPresented: $lifecycle, onDismiss: { Task { await load() } }) {
      RecordsLifecycle(api: api, scope: bound, schema: schema, record: record)
    }
  }
  @MainActor private func load() async {
    error = ""
    finance = false
    do {
      let d = try await api.get(scope.base + "/records/" + recordsSegment(recordID) + "?includeDeleted=true")
      try Task.checkCancellation()
      guard d["record"].id == recordID, d["schema"]["provider"].text == scope.provider,
        d["schema"]["teamId"].text == scope.team,
        scope.object.isEmpty || d["schema"]["objectId"].text == scope.object else {
        throw ChatFailure(message: recordsText("detail.unavailable"))
      }
      detail = d
      if !deleted && role == "person" { await loadContacts() }
      if !deleted && ["person","business"].contains(role) && scope.provider == "deepcrm" {
        finance = await ClientsRecordFinance.isAdmitted(api: api, provider: scope.provider, teamId: scope.team,
          authorityId: schema["authorityId"].text, role: role, objectId: object, recordId: record.id)
      }
    } catch {
      if !Task.isCancelled {
        self.error = recordsError(error)
        if scope.kind == "contacts" {
          fallback = (try? await api.get("/api/v1/comms/customers/" + scope.identity + "/" + recordsSegment(recordID))) ?? .null
        }
      }
    }
  }
  private var contactIntent: (contact: ChatValue, identity: ChatValue, action: String)? {
    guard !deleted, role == "person", let first = contacts.first else { return nil }
    let review = address["review"]
    if !review.isEmpty {
      return (first,.null,review == "choose" ? "merge" : "review:" + review)
    }
    let id = address["assign"]
    guard !id.isEmpty || address["link"] == "1" else { return nil }
    if id.isEmpty || id == "choose" {
      if first["identities"].items.count == 1, let only = first["identities"].items.first {
        return (first,only,"assign")
      }
      return (first,.null,"chooseIdentity")
    }
    for contact in contacts {
      if let identity = contact["identities"].items.first(where: { $0.id == id }) {
        return (contact,identity,"assign")
      }
    }
    return nil
  }
  private func closeContactIntent() {
    navigate(address.updating([:], removing: ["assign","link","review"]))
  }
  private func selectPanel(_ next: String) {
    if next != selected { navigate(address.section(next, default: panels[0])) }
  }
  private func panelLabel(_ panel: String) -> String {
    switch panel {
    case "overview","timeline": return recordsText("personJournal." + panel)
    case "conversations","history": return recordsText("contact.sections." + panel)
    case "tasks": return recordsText(role == "person" ? "personJournal.followUps" : "tasks.nextSteps")
    case "finance": return recordsText("finance")
    default: return recordsText("profiles.sectionsLabels." + panel)
    }
  }
  @MainActor private func loadContacts() async {
    do {
      contactError = ""
      let p = try await api.get(recordsURL("/api/v1/comms/contact-assignments", ["kind":"person","teamId":scope.team,
        "provider":scope.provider,"objectId":object,"recordId":record.id]))
      var responses: [String: ChatValue] = [:]
      for ref in p["identities"].items {
        let id = ref["contactId"].text
        guard !id.isEmpty, responses[id] == nil else { continue }
        responses[id] = try await api.get("/api/v1/comms/contacts/" + recordsSegment(id))
      }
      try Task.checkCancellation()
      guard let resolved = RecordsContacts(team: scope.team, assignments: p, responses: responses) else {
        throw ChatFailure(message: contactsText("contacts.loadFailed"))
      }
      linkedContacts = resolved
    } catch {
      guard !Task.isCancelled else { return }
      linkedContacts = nil
      contactError = contactsText("contacts.loadFailed")
    }
  }
}

private struct RecordsLifecycle: View {
  let api: ChatAPI
  let scope: RecordsScope
  let schema: ChatValue
  let record: ChatValue
  @Environment(\.dismiss) private var dismiss
  @State private var operation = ""
  @State private var result: ChatValue = .null
  @State private var error = ""
  @State private var busy = false
  @State private var uncertain = false
  @State private var store: RecordsAttempt?
  private var path: String { scope.base + "/records/" + recordsSegment(record.id) }
  var body: some View {
    NavigationStack {
      ThemedForm {
        Text(record.label).font(.headline)
        Text(recordsText(operation == "restore" ? "recordLifecycle.restoreHelp" : "recordLifecycle.deleteHelp"))
        if !error.isEmpty { Text(error) }
        if uncertain || result["state"].text == "approval_required" {
          Text(recordsText(uncertain ? "recordLifecycle.unknown" : "recordLifecycle.approvalPending"))
          Button(recordsText("recordLifecycle.check")) { Task { await reconcile() } }
        } else if result != .null {
          RecordsOutcome(result: result, confirm: { await submit(confirm: true) }, cancel: { dismiss() })
        } else if store != nil {
          Button(recordsText(operation == "restore" ? "recordLifecycle.restore" : "recordLifecycle.delete"),
            role: operation == "restore" ? nil : .destructive) { Task { await submit(confirm: false) } }
            .disabled(record["version"] == .null || schema["authorityBinding"].text.isEmpty)
        }
      }.disabled(busy)
      .navigationTitle(recordsText(operation == "restore" ? "recordLifecycle.restore" : "recordLifecycle.delete"))
      .toolbar { Button(recordsText("fields.cancel")) { dismiss() }.disabled(busy) }
    }
    .interactiveDismissDisabled(busy)
    .task {
      operation = record["deletedAt"].text.isEmpty ? "delete" : "restore"
      do {
        let s = try RecordsAttempt(api: api, schema: schema, context: "lifecycle/" + record.id)
        if let pending = try s.read() {
          operation = pending["operation"] as? String ?? operation
          if let value = pending["result"] {
            result = try JSONDecoder().decode(ChatValue.self, from: JSONSerialization.data(withJSONObject: value))
          } else { uncertain = true }
        }
        store = s
      } catch { self.error = recordsError(error) }
    }
  }
  @MainActor private func reconcile() async {
    guard !busy else { return }
    busy = true
    defer { busy = false }
    do {
      let now = try await api.get(path + "?includeDeleted=true")
      guard now["record"].id == record.id,
        ["objectId","provider","teamId","authorityId","authorityBinding"].allSatisfy({ now["schema"][$0] == schema[$0] })
      else { throw ChatFailure(message: recordsText("recordLifecycle.readFailed")) }
      if (!now["record"]["deletedAt"].text.isEmpty) == (operation == "delete") {
        try store?.clear()
        dismiss()
      } else { error = recordsText("recordLifecycle.stillUnknown") }
    } catch { self.error = recordsError(error) }
  }
  @MainActor private func submit(confirm: Bool) async {
    guard !busy, let store else { return }
    busy = true
    defer { busy = false }
    do {
      try store.save(["operation":operation])
      uncertain = true
      let response: ChatValue
      if confirm {
        response = try await api.get(scope.base + "/continue", "POST",
          ["confirmed":true,"continuation":result["continuation"].text])
      } else {
        response = try await api.get(path + "/" + operation, "POST", ["version":record["version"].text,
          "authorityVersion":schema["authorityVersion"].text, "schemaVersion":schema["schemaVersion"].text, "confirmed":true])
      }
      if response["state"].text == "done" { try store.clear(); dismiss(); return }
      try store.save(["operation":operation,"result":response.recordsJSON])
      result = response
      uncertain = false
    } catch {
      if let code = (error as? ChatFailure)?.code,
        ["CRM_UNAUTHORIZED","CRM_RECORD_CHANGED","CRM_AUTHORITY_CHANGED","CRM_SCHEMA_CHANGED",
         "CRM_DELETE_RESTRICTED","CRM_RESTORE_CONFLICT","CRM_DUPLICATE_FOUND","CRM_RECORD_NOT_FOUND","CRM_CONFIRMATION_INVALID"].contains(code) {
        do { try store.clear(); uncertain = false; result = .null }
        catch { self.error = recordsError(error); return }
      }
      self.error = recordsError(error)
    }
  }
}

private struct RecordsAssignments: View {
  let api: ChatAPI
  let scope: RecordsScope
  let record: ChatValue
  let role: String
  let navigate: (String) -> Void
  @State private var page: ChatValue = .null
  @State private var error = ""
  var body: some View {
    Section(recordsText("assignment.recordAddresses")) {
      if !error.isEmpty { RecordsProblem(message: error, retry: { await load() }) }
      else if page == .null { ProgressView() }
      else if page["identities"].items.isEmpty {
        Text(recordsText("assignment.noRecordAddresses"))
        Button(recordsText("assignment.viewContacts")) { navigate("/comms/customers") }
      } else {
        ForEach(page["identities"].items, id: \.id) { row in
          Button { navigate("/comms/customers/" + recordsSegment(row["contactId"].text)) } label: {
            VStack(alignment: .leading) {
              let address = contactsChannelKey(row)
              Text(address)
              let name = row["senderLabel"].text
              if !name.isEmpty && name != address { Text(name).font(.caption) }
            }
          }
        }
      }
    }.task { await load() }
  }
  @MainActor private func load() async {
    error = ""
    do {
      page = try await api.get(recordsURL("/api/v1/comms/contact-assignments", ["teamId":scope.team,
        "provider":scope.provider, "kind":role, "recordId":record.id, "objectId":scope.object]))
    } catch { if !Task.isCancelled { self.error = recordsError(error) } }
  }
}
