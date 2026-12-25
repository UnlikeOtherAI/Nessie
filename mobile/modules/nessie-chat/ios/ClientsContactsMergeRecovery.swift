import SwiftUI

/// A local merge can stand while its CRM change still needs approval. The same
/// notices follow the survivor onto its linked CRM page.
struct ContactsMergeRecovery: View {
  let api: ChatAPI
  let contact: ChatValue
  let refresh: () -> Void
  @State private var undo: ChatValue = .null
  @State private var busy = false
  @State private var outcome = ""
  var active: [ChatValue] {
    contact["merges"].items.filter { $0["survivorId"].text == contact.id && $0["unmergedAt"] == .null }
  }
  var body: some View {
    Group {
      if !outcome.isEmpty {
        Text(outcome)
        Button(contactsText("add.done.close")) { outcome = ""; refresh() }
      }
      ForEach(active.filter { ["failed","approval_required","denied"].contains($0["crm"]["state"].text) },id:\.id) { merge in
        VStack(alignment:.leading) {
          Text(merge["mergedLabel"].text).font(.headline)
          Text(crmMessage(merge["crm"]))
          Button(contactsText("merge.retry")) { perform(merge, retry:true) }.disabled(!contact["canAct"].yes || busy || !outcome.isEmpty)
        }
      }
      if let merge = active.first {
        VStack(alignment:.leading) {
          Text(contactsText("merge.undone").replacingOccurrences(of:"{{name}}",with:merge["mergedLabel"].text)
            .replacingOccurrences(of:"{{actor}}",with:merge["actor"].label)
            .replacingOccurrences(of:"{{when}}",with:contactsAgo(merge["mergedAt"].text)))
          Button(contactsText("merge.unmerge"),role:.destructive) { undo = merge }.disabled(!contact["canAct"].yes || busy || !outcome.isEmpty)
        }
      }
    }
    .confirmationDialog(contactsText("merge.unmerge"),isPresented:Binding(get:{ undo != .null },set:{ if !$0 { undo = .null } }),titleVisibility:.visible) {
      Button(contactsText("merge.unmerge"),role:.destructive) { perform(undo,retry:false) }
    }
  }
  func crmMessage(_ crm: ChatValue) -> String {
    if crm["state"].text == "done" { return contactsText("merge.crmDone") }
    if crm["state"].text == "approval_required" { return contactsText("merge.crmApproval") }
    return contactsFill("merge.crmFailed",
      ["error": crm["error"].text.isEmpty ? contactsText("merge.crmNoReason") : crm["error"].text])
  }
  func perform(_ merge: ChatValue, retry: Bool) {
    guard api.isActive && contact["teamId"].text == api.teamID && contact["canAct"].yes && !busy && !merge.id.isEmpty else { return }
    busy = true
    Task {
      defer { busy = false }
      do {
        let base = "/api/v1/comms/contact-merges/" + contactsID(merge.id)
        if retry {
          let value = try await api.get(base + "/retry-crm","POST",["retry":true])
          outcome = crmMessage(value["crm"])
        } else {
          let value = try await api.get(base + "/unmerge","POST",["unmerge":true])
          let reasons = ["survivor_link_changed":"merge.unmergeLinkChanged","hubspot_merged":"merge.hubSpotUnmerge","crm_conflicts":"merge.unmergeConflicts","crm_failed":"merge.unmergeCrmFailed"]
          if let key = reasons[value["recordLink"]["reason"].text], value["recordLink"]["status"].text == "not_restored" { outcome = contactsText(key) }
          else { outcome = contactsText("merge.unmerged").replacingOccurrences(of:"{{name}}",with:merge["mergedLabel"].text) }
        }
      } catch { outcome = contactsText(retry ? "merge.retryFailed" : "merge.unmergeFailed") }
    }
  }
}
