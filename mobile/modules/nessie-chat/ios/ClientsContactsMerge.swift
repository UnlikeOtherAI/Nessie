import NessieUI
import SwiftUI

/// Merge contacts (`contacts/MergeReviewDialog.tsx`): which of the two to keep, what each
/// one holds and, when both are linked to different records, which record stays.
struct ContactsMergeReview: View {
  let api: ChatAPI
  let contactID: String
  let otherID: String
  let suggestion: ChatValue?
  @Binding var busy: Bool
  let close: (String?) -> Void
  @State private var first: ChatValue = .null
  @State private var second: ChatValue = .null
  @State private var managed: Set<String> = []
  @State private var keeping = ""
  @State private var keepRecord = "survivor"
  @State private var combine: Bool?
  @State private var gone = false
  @State private var loading = true
  @State private var error = ""
  var body: some View {
    Group {
      if loading {
        ProgressView(contactsText("merge.loading"))
      } else if gone {
        Text(contactsText("merge.alreadyMerged"))
      } else if first == .null || second == .null {
        Text(contactsText("merge.loadFailed"))
        Button(contactsText("contacts.retry")) { Task { await load() } }
      } else {
        Text(contactsText("merge.description"))
        if let suggestion { ContactsEvidenceView(api: api, evidence: suggestion["evidence"].items) }
        side(first)
        side(second)
        if !conflict.isEmpty { records }
        if !error.isEmpty { Text(error).foregroundStyle(.red).accessibilityAddTraits(.updatesFrequently) }
        if !canAct {
          let account = contactsStandingEndpoint([first, second], managed: managed)
          Text(account.isEmpty ? contactsText("contact.standingAny")
            : contactsFill("contact.standing", ["endpoint": account])).font(.caption).foregroundStyle(.secondary)
        }
        Button(contactsText("merge.submit"), role: .destructive) { submit() }.disabled(!canAct || busy)
      }
    }.task { await load() }
  }
  private var canAct: Bool { first["canAct"].yes && second["canAct"].yes }
  private var survivor: ChatValue { keeping == second.id ? second : first }
  private var merged: ChatValue { keeping == second.id ? first : second }
  /// The CRM whose two records have to be decided between, or empty.
  private var conflict: String {
    let left = first["recordLink"]["key"], right = second["recordLink"]["key"]
    guard left != .null, right != .null, left["provider"] == right["provider"], left["teamId"] == right["teamId"],
      left["recordId"] != right["recordId"] else { return "" }
    return left["provider"].text
  }
  private var mergeRecords: Bool { combine ?? (conflict == "deepcrm") }

  @ViewBuilder private func side(_ contact: ChatValue) -> some View {
    let keep = contact.id == survivor.id
    Section {
      Button { keeping = contact.id } label: {
        Label(contactsText("merge.keepContact"), systemImage: keep ? "largecircle.fill.circle" : "circle")
      }.accessibilityAddTraits(keep ? .isSelected : [])
      Text(contact.label).font(.body.weight(.semibold))
      ForEach(contact["identities"].items, id: \.id) { identity in
        VStack(alignment: .leading) {
          if !identity["senderLabel"].text.isEmpty { Text(identity["senderLabel"].text) }
          HStack(spacing: NessieSpace.s6) {
            NessieBrandMark(commsProviderMark(identity["provider"].text), size: .sm)
            Text(contactsProviderName(identity["provider"].text) + " · " + contactsChannelKey(identity))
              .font(.caption).foregroundStyle(.secondary)
          }
        }
      }
      Text(contactsOpenCount(contact["openConversations"].count)).font(.caption).foregroundStyle(.secondary)
      Text(recordLine(contact["recordLink"])).font(.caption).foregroundStyle(.secondary)
    }
  }
  private func recordLine(_ link: ChatValue) -> String {
    if link == .null { return contactsText("merge.notLinked") }
    let provider = link["key"]["provider"].text
    if link["status"].text == "ready" {
      return link["record"].label + " · " + contactsText("suggestions.record." + provider)
    }
    if link["status"].text == "restricted" { return contactsText("contact.restricted") }
    return contactsFill("contact.unavailable", ["provider": contactsCrmName(provider)])
  }

  @ViewBuilder private var records: some View {
    Section(contactsText("merge.crmRecords")) {
      ForEach([first, second], id: \.id) { contact in
        let which = contact.id == survivor.id ? "survivor" : "merged"
        let record = contact["recordLink"]["record"]
        let ready = contact["recordLink"]["status"].text == "ready"
        Button { keepRecord = which } label: {
          HStack(alignment: .top) {
            Image(systemName: keepRecord == which ? "largecircle.fill.circle" : "circle")
            VStack(alignment: .leading) {
              Text(contactsText("merge.keepRecord")).font(.caption)
              Text(ready ? record.label : contactsText("contact.restricted"))
              if ready {
                let reach = record["emails"].items.first?.text ?? record["phones"].items.first?.text ?? ""
                Text([record["companyLabel"].text, record["lifecycle"].text, reach].filter { !$0.isEmpty }
                  .joined(separator: " · ")).font(.caption).foregroundStyle(.secondary)
              }
            }
          }
        }.accessibilityAddTraits(keepRecord == which ? .isSelected : [])
      }
      Toggle(contactsText(conflict == "hubspot" ? "merge.hubSpot" : "merge.deepCrm"),
        isOn: Binding(get: { mergeRecords }, set: { combine = $0 }))
    }
  }

  private func detail(_ id: String) async throws -> ChatValue {
    let page = try await api.get("/api/v1/comms/contacts/" + contactsID(id))
    if page["status"].text == "merged" { return .null }
    let row = page["contact"]
    guard row["teamId"].text == api.teamID else { throw ChatFailure(message: contactsText("merge.loadFailed")) }
    return row
  }
  @MainActor private func load() async {
    if first == .null { loading = true }
    defer { loading = false }
    do {
      let one = try await detail(contactID)
      let two = try await detail(otherID)
      managed = await contactsManaged(api)
      gone = one == .null || two == .null || one.id == two.id
      if gone { return }
      first = one; second = two
      if keeping.isEmpty { keeping = defaultSurvivor(one, two) }
    } catch { if !Task.isCancelled { first = .null; second = .null } }
  }
  /// The one linked to a CRM record; when both or neither are, the older.
  private func defaultSurvivor(_ one: ChatValue, _ two: ChatValue) -> String {
    let oneLinked = one["recordLink"] != .null, twoLinked = two["recordLink"] != .null
    if oneLinked != twoLinked { return oneLinked ? one.id : two.id }
    func since(_ row: ChatValue) -> String {
      row["identities"].items.map { $0["firstSeenAt"].text }.min() ?? row["lastSeenAt"].text
    }
    return since(two) < since(one) ? two.id : one.id
  }

  private func submit() {
    guard !busy && canAct else { return }
    busy = true; error = ""
    let survivor = survivor, merged = merged
    var body: [String: Any] = ["mergedContactId": merged.id, "mergedRevision": merged["revision"].count,
      "survivorRevision": survivor["revision"].count]
    if let suggestion { body["suggestionId"] = suggestion.id }
    if !conflict.isEmpty { body["crm"] = ["keepRecordOf": keepRecord, "mergeRecords": mergeRecords] as [String: Any] }
    let path = "/api/v1/comms/contacts/" + contactsID(survivor.id)
    Task {
      defer { busy = false }
      do {
        let result = try await api.get(path + "/merge", "POST", body)
        close("/comms/customers/" + contactsID(result["survivorId"].text))
      } catch {
        // The local merge can commit before DeepCRM returns an approval challenge.
        // Reconcile both identities without sending another merge.
        if await committed(survivor, merged) {
          close("/comms/customers/" + contactsID(survivor.id) + "?section=history")
          return
        }
        let failure = error as? ChatFailure
        // Merged already into the contact chosen here: someone else did exactly this.
        if failure?.code == "CONTACT_MERGED" && failure?.details["survivorId"].text == survivor.id {
          close("/comms/customers/" + contactsID(survivor.id))
          return
        }
        let reasons = ["CONTACT_CHANGED": "merge.changed", "CONTACT_MERGED": "merge.alreadyMerged",
          "CONTACT_FORBIDDEN": "merge.forbidden"]
        self.error = contactsText(reasons[failure?.code ?? ""] ?? "merge.failed")
        if ["CONTACT_CHANGED", "CONTACT_MERGED"].contains(failure?.code ?? "") { await load() }
      }
    }
  }
  private func committed(_ survivor: ChatValue, _ merged: ChatValue) async -> Bool {
    let old = Set(survivor["merges"].items.map(\.id))
    guard let other = try? await api.get("/api/v1/comms/contacts/" + contactsID(merged.id)),
      other["status"].text == "merged", other["survivorId"].text == survivor.id,
      let fresh = try? await detail(survivor.id) else { return false }
    return fresh["merges"].items.contains {
      !old.contains($0.id) && $0["mergedId"].text == merged.id && $0["unmergedAt"] == .null
    }
  }
}
