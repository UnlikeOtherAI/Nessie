import NessieUI
import SwiftUI

/*
 * What the contact surfaces derive from the wire, so a row, a suggestion, the merge
 * review and the picker read the same answer (`contacts/contact-presentation.ts`).
 */

func contactsFill(_ key: String, _ values: [String: String]) -> String {
  values.reduce(contactsText(key)) { $0.replacingOccurrences(of: "{{\($1.key)}}", with: $1.value) }
}

/// A server's refusal in the person's language; transport failures keep their own description.
func contactsRefusal(_ error: Error, _ fallback: String) -> String {
  guard let failure = error as? ChatFailure, failure.status != nil else { return error.localizedDescription }
  if failure.code == "CONTACT_LIST_NAME_TAKEN" { return contactsText("add.errors.listTaken") }
  return contactsText(fallback)
}

/// A date and time a person can read, never the stored ISO string.
func contactsWhen(_ raw: String) -> String { raw.isEmpty ? "" : recordsDateText(raw, time: true) }

/// "3 hours ago" for the last week, the date before that.
func contactsAgo(_ raw: String) -> String {
  guard let date = inboxDate(raw) else { return "" }
  if abs(date.timeIntervalSinceNow) >= 7 * 86_400 { return date.formatted(date: .abbreviated, time: .omitted) }
  return date.formatted(.relative(presentation: .named))
}

func contactsDay(_ raw: String) -> String {
  inboxDate(raw)?.formatted(date: .abbreviated, time: .omitted) ?? ""
}

/// How an address is written for a person: an Instagram username, a Nessie customer's email, else its key.
func contactsChannelKey(_ row: ChatValue) -> String {
  let handle = row["handle"].text
  if !handle.isEmpty && row["provider"].text == "instagram" { return "@" + handle }
  if !handle.isEmpty && row["provider"].text == "nessie" { return handle }
  return row["senderKey"].text
}

func contactsProviderName(_ provider: String) -> String {
  provider.isEmpty ? "" : contactsText("providers." + provider)
}

func contactsCrmName(_ provider: String) -> String { provider == "hubspot" ? "HubSpot" : "DeepCRM" }

func contactsOpenCount(_ count: Int) -> String {
  if count == 0 { return contactsText("merge.noOpenConversations") }
  return contactsFill(count == 1 ? "merge.openConversations_one" : "merge.openConversations",
    ["count": String(count)])
}

/// The team's accounts this reader manages, which a refused control names.
func contactsManaged(_ api: ChatAPI) async -> Set<String> {
  guard let page = try? await api.get("/api/v1/comms/endpoints") else { return [] }
  return Set(page["endpoints"].items.filter { $0["canManage"].yes }.map(\.id))
}

/// The first account these contacts came through that the reader does not manage.
func contactsStandingEndpoint(_ contacts: [ChatValue], managed: Set<String>) -> String {
  for contact in contacts {
    let channels = contact["channels"].items.isEmpty ? contact["identities"].items : contact["channels"].items
    for channel in channels {
      if let missing = channel["endpoints"].items.first(where: { !managed.contains($0.id) }) { return missing.label }
    }
  }
  return ""
}

/// One line per kind of evidence, in the server's ranking order, with the judge's words.
struct ContactsEvidenceView: View {
  let api: ChatAPI
  let evidence: [ChatValue]
  @State private var agents: [ChatValue] = []
  private var kinds: [ChatValue] {
    let order = ["crm_phone", "crm_email", "instagram_handle", "provider_link", "exact_name", "model_judgement",
      "agent"]
    return order.compactMap { kind in evidence.first { $0["kind"].text == kind } }
  }
  var body: some View {
    VStack(alignment: .leading, spacing: 2) {
      ForEach(kinds, id: \.self) { row in
        Text(label(row)).font(.caption.weight(.semibold))
        if !row["reason"].text.isEmpty {
          Text(contactsFill("suggestions.why", ["reason": row["reason"].text])).font(.caption)
        }
        if !row["model"].text.isEmpty {
          Text(contactsFill("suggestions.judgedBy", ["model": row["model"].text]))
            .font(.caption2).foregroundStyle(.secondary)
        }
      }
    }.task(id: evidence) {
      guard evidence.contains(where: { $0["kind"].text == "agent" }) else { return }
      // The judge can be a helper the plain list leaves out, so every agent is asked for.
      guard let page = try? await api.get("/api/v1/agents?scope=all") else { return }
      agents = page.items.isEmpty ? page["agents"].items : page.items
    }
  }
  private func label(_ row: ChatValue) -> String {
    let name = agents.first { $0.id == row["agentId"].text }?.label ?? ""
    return contactsFill("suggestions.evidence." + row["kind"].text,
      ["agent": name.isEmpty ? contactsText("suggestions.anAgent") : name])
  }
}

/// One person's side of a comparison: the name and how they reach the team.
struct ContactsSideView: View {
  let contact: ChatValue
  var body: some View {
    VStack(alignment: .leading, spacing: 2) {
      Text(contact.label).font(.body.weight(.semibold))
      if let newest = contact["channels"].items.first {
        let key = contactsChannelKey(newest)
        let account = newest["endpoints"].items.first?.label ?? ""
        let address = account.isEmpty ? key : contactsFill("suggestions.via", ["key": key, "endpoint": account])
        Text(contactsProviderName(newest["provider"].text) + " · " + address)
          .font(.caption).foregroundStyle(.secondary)
      }
    }
  }
}

struct ContactsRecordSide: View {
  let contact: ChatValue
  let record: ChatValue
  var body: some View {
    VStack(alignment: .leading, spacing: 2) {
      Text(record.label).font(.body.weight(.semibold))
      let keys = Set(contact["channels"].items.map { $0["senderKey"].text })
      let values = (record["phones"].items + record["emails"].items).map(\.text)
      let matched = values.first { keys.contains($0) } ?? record["emails"].items.first?.text
        ?? record["phones"].items.first?.text ?? ""
      Text([contactsText("suggestions.record." + record["key"]["provider"].text), matched]
        .filter { !$0.isEmpty }.joined(separator: " · ")).font(.caption).foregroundStyle(.secondary)
    }
  }
}

/// One claim that two contacts are one person, or that a contact is a CRM record: both
/// sides, the evidence and the answer (`contacts/SuggestionRow.tsx`).
struct ContactsSuggestionCard: View {
  let api: ChatAPI
  let suggestion: ChatValue
  /// The contact whose page holds the suggestion; empty in the suggestions view.
  var from = ""
  var managed: Set<String> = []
  let review: () -> Void
  let answer: (String) -> Void
  private var merge: Bool { suggestion["kind"].text == "merge" }
  private var left: ChatValue {
    merge && !from.isEmpty && from == suggestion["other"].id ? suggestion["other"] : suggestion["contact"]
  }
  private var right: ChatValue {
    !merge ? .null : left.id == suggestion["contact"].id ? suggestion["other"] : suggestion["contact"]
  }
  var body: some View {
    VStack(alignment: .leading, spacing: 8) {
      if from.isEmpty {
        ContactsSideView(contact: left)
        Image(systemName: "arrow.up.arrow.down").font(.caption).foregroundStyle(.secondary).accessibilityHidden(true)
        if merge {
          ContactsSideView(contact: right)
        } else {
          ContactsRecordSide(contact: left, record: suggestion["record"])
        }
      } else if merge {
        Text(contactsFill("suggestions.samePerson", ["name": right.label]))
        ContactsSideView(contact: right)
      } else {
        Text(contactsFill("suggestions.sameRecord", ["name": suggestion["record"].label,
          "provider": contactsCrmName(suggestion["record"]["key"]["provider"].text)]))
        ContactsRecordSide(contact: left, record: suggestion["record"])
      }
      ContactsEvidenceView(api: api, evidence: suggestion["evidence"].items)
      if !suggestion["canAct"].yes {
        let account = contactsStandingEndpoint(merge ? [left, right] : [left], managed: managed)
        Text(account.isEmpty ? contactsText("contact.standingAny")
          : contactsFill("contact.standing", ["endpoint": account])).font(.caption).foregroundStyle(.secondary)
      }
      HStack {
        if suggestion["status"].text == "dismissed" {
          Button(contactsText("suggestions.reopen")) { answer("reopen") }
        } else {
          Button(contactsText(!merge ? "suggestions.link"
            : from.isEmpty ? "suggestions.merge" : "suggestions.review"), action: review)
          Button(contactsText(merge ? "suggestions.notSame" : "suggestions.notThem")) { answer("dismiss") }
        }
      }.buttonStyle(.bordered).disabled(!suggestion["canAct"].yes)
    }
  }
}

/// One way a person reached us (`contacts/IdentityRow.tsx`): the name that channel gave
/// beside its key, the accounts and dates it came through, and the record it is linked to.
struct ContactsIdentityRow<Actions: View>: View {
  let identity: ChatValue
  let team: String
  var showLink = true
  let open: (String) -> Void
  @ViewBuilder let actions: () -> Actions
  private var linkLabel: String {
    let assignment = identity["assignment"]
    if assignment == .null { return contactsText("assignment.unassigned") }
    if assignment["status"].text == "restricted" { return contactsText("assignment.restricted") }
    if assignment["status"].text == "unavailable" || assignment["label"].text.isEmpty {
      return contactsText("assignment.unavailable")
    }
    return contactsFill("assignment.linkedTo", ["name": assignment["label"].text])
  }
  private var recordPath: String {
    let assignment = identity["assignment"]
    guard assignment["status"].text == "ready" else { return "" }
    let provider = contactsID(assignment["provider"].text), record = contactsID(assignment["recordId"].text)
    let kind = assignment["kind"].text
    if kind == "person" || kind == "business" {
      return "/comms/\(kind == "person" ? "customers" : "businesses")/\(provider)/\(contactsID(team))/\(record)"
    }
    return "/comms/records/\(provider)/\(contactsID(team))/\(contactsID(assignment["objectId"].text))/\(record)"
  }
  var body: some View {
    VStack(alignment: .leading, spacing: 4) {
      let key = contactsChannelKey(identity)
      let sender = identity["senderLabel"].text
      if !sender.isEmpty && sender != key { Text(sender).font(.body.weight(.semibold)) }
      Text(key)
      HStack(spacing: NessieSpace.s6) {
        NessieBrandMark(commsProviderMark(identity["provider"].text), size: .sm)
        Text(contactsProviderName(identity["provider"].text)).font(.caption).foregroundStyle(.secondary)
      }
      if showLink {
        if recordPath.isEmpty {
          Text(linkLabel).font(.caption)
        } else {
          Button(linkLabel) { open(recordPath) }.font(.caption)
        }
      }
      let endpoints = identity["endpoints"].items.map(\.label).filter { !$0.isEmpty }.joined(separator: ", ")
      let seen = contactsFill("contact.seen", ["first": contactsDay(identity["firstSeenAt"].text),
        "last": contactsAgo(identity["lastSeenAt"].text)])
      Text([endpoints.isEmpty ? "" : contactsFill("contact.via", ["endpoints": endpoints]), seen]
        .filter { !$0.isEmpty }.joined(separator: " · ")).font(.caption).foregroundStyle(.secondary)
      HStack { actions() }.buttonStyle(.borderless)
    }
  }
}

/// The open suggestions a contact's page carries, answered in place.
struct ContactsSuggestions: View {
  let api: ChatAPI
  let contact: ChatValue
  let review: (ChatValue) -> Void
  let refresh: () -> Void
  @State private var managed: Set<String> = []
  @State private var busy = false
  @State private var failed = false
  var body: some View {
    Group {
      if failed { Text(contactsText("suggestions.answerFailed")).foregroundStyle(.red) }
      ForEach(contact["suggestions"].items, id: \.id) { row in
        ContactsSuggestionCard(api: api, suggestion: row, from: contact.id, managed: managed,
          review: { review(row) }, answer: { answer(row, $0) }).disabled(busy)
      }
    }.task(id: contact.id) {
      if !contact["suggestions"].items.isEmpty { managed = await contactsManaged(api) }
    }
  }
  private func answer(_ row: ChatValue, _ action: String) {
    guard !busy else { return }
    busy = true; failed = false
    Task {
      defer { busy = false }
      do {
        try await api.get("/api/v1/comms/contact-suggestions/" + contactsID(row.id) + "/" + action, "POST",
          [action: true])
        refresh()
      } catch { failed = true }
    }
  }
}
