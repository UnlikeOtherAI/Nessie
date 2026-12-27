import NessieUI
import SwiftUI

struct ContactsPerson: View {
  @Environment(\.scenePhase) private var scenePhase
  let api: ChatAPI
  let location: ContactsRoute
  let navigate: (String) -> Void
  @State private var person: ChatValue = .null
  @State private var authority: ChatValue = .null
  @State private var action = ""
  @State private var identity: ChatValue = .null
  @State private var problem = ""
  @State private var busy = false
  @State private var confirm = ""
  var id: String { location.parts[0] }
  var base: String { "/api/v1/comms/contacts/" + contactsID(id) }
  var history: Bool { location["section"] == "history" }
  var body: some View {
    ThemedList {
      if !problem.isEmpty { Text(problem).foregroundStyle(.red); Button(contactsText("contacts.retry")) { Task { await load() } } }
      if person == .null && problem.isEmpty { ProgressView() }
      if person != .null {
        if person["recordLink"]["status"].text == "restricted" { Text(contactsText("contact.restricted")) }
        else if person["recordLink"]["status"].text == "unavailable" {
          Text(contactsFill("contact.unavailable",
            ["provider": contactsCrmName(person["recordLink"]["key"]["provider"].text)]))
          Button(contactsText("contact.retry")) { Task { await load() } }
        } else if authority != .null {
          Section(contactsText("unlinked.title")) {
            Button(contactsText("unlinked.link")) { action = "link" }
            Button(contactsText("unlinked.create")) { action = "create" }
          }.disabled(!person["canAct"].yes)
        }
        Section(contactsText("contact.identities")) {
          ForEach(person["identities"].items, id: \.id) { item in
            ContactsIdentityRow(identity: item, team: person["teamId"].text, open: navigate) {
              if person["canAct"].yes {
                if authority != .null {
                  Button(contactsText(item["assignment"] == .null ? "assignment.assign" : "assignment.change")) {
                    identity = item; action = "assign"
                  }
                }
                if person["identities"].items.count > 1 {
                  Button(contactsText("contact.moveOut")) { identity = item; confirm = "split" }
                }
              }
            }
          }
          Button(contactsText("contact.mergeInto")) { action = "merge" }.disabled(!person["canAct"].yes)
        }
        ContactsSuggestions(api: api, contact: person, review: { row in
          action = row["kind"].text == "merge" ? "review:" + row.id : "link"
        }, refresh: { Task { await load() } })
        ContactsMergeRecovery(api:api,contact:person) { Task { await load() } }
        Button(contactsText("comms.translation.clientCommunication")) { action = "language" }
        Picker(contactsText("contact.sections.label"), selection: Binding(get: { history }, set: { navigate(location.updating(["section":$0 ? "history" : "conversations", "review":"","link":"","create":""])) })) {
          Text(contactsText("contact.sections.conversations")).tag(false)
          Text(contactsText("contact.sections.history")).tag(true)
        }.pickerStyle(.segmented)
        if history {
          ContactsHistory(contact: person)
        } else { ContactsConversations(api: api, id: id, navigate: navigate) }
      }
    }
    .navigationTitle(person.label.isEmpty ? contactsText("contact.title") : person.label)
    .disabled(busy)
    .refreshable { await load() }
    .task {
      await load()
      if !location["review"].isEmpty { action = "review:" + location["review"] }
      else if location["link"] == "1" && person["recordLink"] == .null && person["canAct"].yes { action = "link" }
      else if location["create"] == "person" && person["recordLink"] == .null && person["canAct"].yes && authority != .null { action = "create" }
      else if let item = person["identities"].items.first(where: { $0.id == location["assign"] }) { identity = item; action = "assign" }
    }
    .task(id:scenePhase) {
      while scenePhase == .active && api.isActive {
        do { try await Task.sleep(nanoseconds:10_000_000_000) } catch { return }
        if action.isEmpty && !busy && confirm.isEmpty { await load() }
      }
    }
    .sheet(isPresented: Binding(get: { !action.isEmpty && person != .null }, set: { if !$0 { action = "" } })) {
      if action == "create" && authority != .null && person["canAct"].yes {
        ContactsRecordEditor(api: api, authority: authority, contact: person, close: finish)
      } else if action == "language" {
        ContactsLanguages(api: api, contact: person) { finish(nil) }
      } else if person["canAct"].yes {
        ContactsMatch(api: api, contact: person, authority: authority, identity: identity, action: action, close: finish)
      }
    }
    .confirmationDialog(contactsText("contact.moveTitle"), isPresented: Binding(get: { !confirm.isEmpty }, set: { if !$0 { confirm = "" } }), titleVisibility: .visible) {
      Button(contactsText("contact.moveConfirm"), role: .destructive) {
        busy = true
        Task {
          defer { busy = false }
          do {
            try await api.get(base + "/identities/" + contactsID(identity.id) + "/split", "POST", ["split":true])
            await load()
          } catch { problem = contactsText("contact.moveFailed") }
        }
      }
    } message: {
      Text(contactsFill("contact.moveBody", ["key": contactsChannelKey(identity)]))
    }
  }
  func finish(_ route: String?) {
    action = ""
    if let route { navigate(route) } else { Task { await load() } }
  }
  @MainActor func load() async {
    problem = ""
    do {
      let result = try await api.get(base)
      try Task.checkCancellation()
      let contact = result["contact"]
      guard result["status"].text == "merged" || contact["teamId"].text == api.teamID else { throw ChatFailure(message:contactsText("contacts.unavailable")) }
      if result["status"].text == "merged" || contact["recordLink"]["status"].text == "ready" {
        let path = result["status"].text == "merged" ? "/comms/customers/" + contactsID(result["survivorId"].text) : personRoute(contact["recordLink"]["key"], team: contact["teamId"].text)
        navigate(contactsURL(path, ["section":location["section"]]))
        return
      }
      person = contact
      authority = try await api.get("/api/v1/comms/crm-authorities")["authorities"].items.first { $0["teamId"] == contact["teamId"] } ?? .null
    } catch { if !Task.isCancelled { person = .null; problem = contactsText("contact.loadFailed") } }
  }
}

struct ContactsHistory: View {
  let contact: ChatValue
  var body: some View {
    if contact["merges"].items.isEmpty && contact["recordLink"]["status"].text != "ready" { Text(contactsText("contact.historyEmpty")) }
    ForEach(contact["merges"].items.filter { $0["survivorId"].text == contact.id }, id: \.id) { row in
      VStack(alignment: .leading) {
        Text(contactsText("contact.history.merged").replacingOccurrences(of: "{{name}}", with: row["mergedLabel"].text))
        Text(row["actor"].label + " · " + contactsWhen(row["mergedAt"].text)).font(.caption)
        if row["unmergedAt"] != .null {
          Text(contactsText("contact.history.unmerged").replacingOccurrences(of: "{{name}}", with: row["mergedLabel"].text))
          Text(contactsWhen(row["unmergedAt"].text)).font(.caption)
        }
      }
    }
    if contact["recordLink"]["status"].text == "ready" {
      Text(contactsText("contact.history.linked").replacingOccurrences(of: "{{record}}", with: contact["recordLink"]["record"].label))
    }
  }
}

struct ContactsConversations: View {
  let api: ChatAPI
  let id: String
  let navigate: (String) -> Void
  @State private var rows: [ChatValue] = []
  @State private var bounced: [ChatValue] = []
  @State private var bounceCursor = ""
  @State private var cursor = ""
  @State private var error = ""
  @State private var loading = true
  var body: some View {
    Group {
      if !bounced.isEmpty {
        Text(contactsText("outbox.tracking.emailBounced")).font(.headline)
        ForEach(bounced,id:\.id) { item in
          Button(item["message"]["subject"].text.isEmpty ? item["recipient"].label : item["message"]["subject"].text) {
            navigate(contactsURL("/comms/outbox/" + contactsID(item.id),["view":"sent","delivery":"bounced"]))
          }
        }
        if !bounceCursor.isEmpty {
          Button(contactsText("outbox.queue.more")) { Task { await loadBounces() } }.disabled(loading)
        }
      }
      ForEach(rows, id: \.id) { row in
        Button {
          navigate(contactsURL("/comms/conversations/" + contactsID(row.id), ["view":"all","state":"all","contact":id,"sender":row["senderIdentityId"].text]))
        } label: {
          VStack(alignment: .leading) {
            HStack {
              Text(row["customerLabel"].text.isEmpty ? contactsText("contact.title") : row["customerLabel"].text)
              Spacer()
              Text(contactsAgo(row["latestMessageAt"].text)).font(.caption).foregroundStyle(.secondary)
            }
            Text(conversationContext(row)).font(.caption).foregroundStyle(.secondary)
            if row["lifecycle"] != .null {
              NessiePill(inboxStageLabel(row["lifecycle"]), stage: clientsStage(row["lifecycle"]))
            }
            Text(row["latestMessage"]["preview"].text.isEmpty ? row["topic"].text : row["latestMessage"]["preview"].text)
              .font(.caption).lineLimit(2)
          }
        }
      }
      if loading { ProgressView() } else if !error.isEmpty {
        Text(error); Button(contactsText("contact.retry")) { Task { await load() } }
      } else if rows.isEmpty { Text(contactsText("contact.noConversations")) }
      if !cursor.isEmpty && !loading { Button(contactsText("contact.moreConversations")) { Task { await load() } } }
    }.task(id: id) { rows = []; cursor = ""; bounced = []; bounceCursor = ""; await load(); await loadBounces() }
  }
  /// The channel, where the conversation stands, and who holds it.
  private func conversationContext(_ row: ChatValue) -> String {
    let state = row["state"].text
    let known = ["needs_reply", "waiting_on_customer", "needs_routing", "snoozed", "resolved", "closed_inactivity"]
    let standing = state == "open" ? inboxText("filters.open")
      : known.contains(state) ? inboxText("states." + state) : ""
    return [contactsProviderName(row["provider"].text), standing, row["assignedUserLabel"].text]
      .filter { !$0.isEmpty }.joined(separator: " · ")
  }
  @MainActor func loadBounces() async {
    loading = true
    defer { loading = false }
    do {
      let page = try await api.get(contactsURL("/api/v1/comms/outbox/items",["view":"sent","delivery":"bounced","contactId":id,"cursor":bounceCursor]))
      try Task.checkCancellation()
      bounced += page["items"].items; bounceCursor = page["nextCursor"].text
    } catch { bounced = []; bounceCursor = "" }
  }
  @MainActor func load() async {
    loading = true; error = ""
    defer { loading = false }
    do {
      let page = try await api.get(contactsURL("/api/v1/comms/conversations", ["contact":id,"sort":"newest","view":"all","cursor":cursor]))
      try Task.checkCancellation()
      rows += page["conversations"].items
      cursor = page["nextCursor"].text
    } catch { if !Task.isCancelled { self.error = contactsRefusal(error, "contacts.loadFailed") } }
  }
}

/// The web's CLIENT_LANGUAGE_CHOICES, regional variants included.
private let contactsLanguageChoices = ("ar bn cs da de el en en-GB en-US es fi fr he hi hu id it ja ko ms nl no pl pt "
  + "pt-BR ro ru sk sv th tr uk ur vi zh zh-CN zh-TW").split(separator: " ").map(String.init)

struct ContactsLanguages: View {
  let api: ChatAPI
  let contact: ChatValue
  let close: () -> Void
  @State private var languages: [String] = []
  @State private var preferred = ""
  @State private var shared = false
  @State private var error = ""
  @State private var saving = false
  var body: some View {
    NavigationStack {
      ThemedForm {
        Menu(contactsText("comms.translation.clientLanguages")) {
          ForEach(contactsLanguageChoices.sorted { name($0) < name($1) }, id: \.self) { code in
            Button(name(code)) { if !languages.contains(code) { languages.append(code) } }
          }
        }.disabled(languages.count >= 16)
        ForEach(languages, id: \.self) { code in
          HStack {
            Text(name(code)); Spacer()
            Button(contactsText("lists.remove")) { languages.removeAll { $0 == code }; if preferred == code { preferred = "" } }
          }
        }
        if !languages.isEmpty {
          Picker(contactsText("comms.translation.replyIn"), selection: $preferred) {
            Text("—").tag("")
            ForEach(languages, id: \.self) { Text(name($0)).tag($0) }
          }
          Toggle(contactsText("comms.translation.sharedLanguageOnly"), isOn: $shared)
        }
        if !error.isEmpty { Text(error).foregroundStyle(.red) }
        Button(contactsText("fields.save")) {
          saving = true
          Task {
            defer { saving = false }
            do {
              try await api.get("/api/v1/comms/contacts/" + contactsID(contact.id) + "/language-policy", "PUT", [
                "languages":languages,"preferredLanguage":preferred.isEmpty ? NSNull() as Any : preferred,
                "handling":shared ? "shared_language_required" : "translation_allowed","revision":contact["languagePolicy"]["revision"].count])
              close()
            } catch { self.error = contactsRefusal(error, "contacts.unavailable") }
          }
        }
      }.disabled(!contact["canAct"].yes || saving)
      .navigationTitle(contactsText("comms.translation.clientCommunication"))
      .toolbar { Button(contactsText("fields.cancel"), action: close) }
    }.onAppear {
      let policy = contact["languagePolicy"]
      languages = policy["languages"].items.map(\.text); preferred = policy["preferredLanguage"].text
      shared = policy["handling"].text == "shared_language_required"
    }
  }
  func name(_ code: String) -> String { chatLocale().localizedString(forIdentifier: code) ?? code }
}
