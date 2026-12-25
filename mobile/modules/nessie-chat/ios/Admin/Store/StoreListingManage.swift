import NessieUI
import SwiftUI

/// The publisher's side of a listing: where it stands, the next version, withdrawing and removing it.
struct StoreListingManage: View {
  let session: AdminSession
  let listing: ChatValue
  let changed: () -> Void
  @State private var withdrawing = false
  @State private var removing = false
  @State private var reason = ""
  @State private var missingReason = false
  @State private var busy = false
  @State private var error: String?

  private var manage: ChatValue { listing["manage"] }
  private var name: String { listing["name"].text }
  private var path: String { StoreText.listings + "/" + adminSegment(listing["slug"].text) }

  private var standing: String {
    if listing["status"].text == "withdrawn" { return adminText("agentStore.listing.manageWithdrawn") }
    if listing["status"].text == "removed" { return adminText("agentStore.listing.manageRemoved") }
    if listing["status"].text == "draft" { return adminText("agentStore.listing.manageDraft") }
    switch listing["audience"].text {
    case "global": return adminText("agentStore.listing.manageListedGlobal")
    case "organization": return adminText("agentStore.listing.manageListedOrganization")
    default: return adminText("agentStore.listing.manageListedTeam")
    }
  }

  private var openLine: String? {
    let open = manage["openVersion"]
    guard open != .null else { return nil }
    let values = ["number": String(open["number"].count)]
    switch open["status"].text {
    case "preparing": return adminText("agentStore.listing.manageOpenPreparing", values)
    case "failed": return adminText("agentStore.listing.manageOpenFailed", values)
    case "in_review": return adminText("agentStore.listing.manageOpenInReview", values)
    case "changes_requested": return adminText("agentStore.listing.manageOpenChanges", values)
    default: return adminText("agentStore.listing.manageOpenDraft", values)
    }
  }

  private var decision: (label: String, note: String)? {
    let last = manage["lastDecision"]
    guard last != .null else { return nil }
    switch last["decision"].text {
    case "changes_requested": return (adminText("agentStore.listing.decisionChanges"), last["note"].text)
    case "rejected": return (adminText("agentStore.listing.decisionRejected"), last["note"].text)
    case "removed": return (adminText("agentStore.listing.decisionRemoved"), last["note"].text)
    default: return nil
    }
  }

  private var publishTitle: String {
    let open = manage["openVersion"]
    if open == .null { return adminText("agentStore.listing.publishVersion") }
    return open["status"].text == "in_review"
      ? adminText("agentStore.listing.openSubmission")
      : adminText("agentStore.listing.continueDraft")
  }

  var body: some View {
    let open = manage["openVersion"]
    let source = manage["sourceAgentId"].text
    NessieSection {
      NessieListRow(standing, subtitle: openLine, titleLines: 6, subtitleLines: 4)
      if let decision {
        NessieListRow(decision.label, subtitle: decision.note.isEmpty ? nil : decision.note, subtitleLines: 20)
      }
    }
    StoreBlock {
      NessieButton(publishTitle, variant: .primary, fullWidth: true) {
        session.open("/admin/agents/" + adminSegment(source) + "/publish")
      }
      .disabled(source.isEmpty || (open == .null && !manage["canPublishVersion"].yes))
      if source.isEmpty { NessieNotice(adminText("agentStore.listing.sourceGone"), tone: .neutral) {} }
      if manage["installCount"].count > 0 {
        NessieNotice(
          StoreText.adminPlural("agentStore.listing.installCount", manage["installCount"].count), tone: .neutral
        ) {}
      }
      if manage["canWithdraw"].yes {
        NessieButton(adminText("agentStore.listing.withdraw"), destructive: true, fullWidth: true) {
          error = nil
          withdrawing = true
        }
      }
      if manage["canRemove"].yes {
        NessieButton(adminText("agentStore.listing.remove"), destructive: true, fullWidth: true) {
          error = nil
          missingReason = false
          removing = true
        }
      }
      if let error, !removing { NessieNotice(error, tone: .danger) {} }
    }
    .nessieConfirm(
      adminText("agentStore.listing.withdrawTitle", ["name": name]), isPresented: $withdrawing,
      message: adminText("agentStore.listing.withdrawBody", ["name": name]),
      confirmTitle: adminText("agentStore.listing.withdraw"), cancelTitle: adminText("agentStore.install.cancel")
    ) {
      Task { await withdraw() }
    }
    .nessieSheet(adminText("agentStore.listing.removeTitle", ["name": name]), isPresented: $removing) {
      StoreBlock {
        NessieNotice(adminText("agentStore.listing.removeBody"), tone: .warning) {}
        NessieFormField(
          adminText("agentStore.listing.removeReason"), isRequired: true,
          error: missingReason ? adminText("agentStore.publish.required") : nil
        ) {
          NessieTextArea(
            adminText("agentStore.listing.removeReason"), text: $reason, hasError: missingReason)
        }
        if let error { NessieNotice(error, tone: .danger) {} }
        NessieButton(
          busy ? adminText("agentStore.listing.removing") : adminText("agentStore.listing.remove"), destructive: true,
          fullWidth: true, isLoading: busy
        ) {
          Task { await remove() }
        }
        .disabled(busy)
      }
    }
  }

  @MainActor private func withdraw() async {
    guard !busy else { return }
    busy = true
    error = nil
    defer { busy = false }
    do {
      try await session.post(path + "/withdraw")
      changed()
    } catch {
      self.error = StoreText.refusal(error, adminText("agentStore.listing.withdrawError"))
    }
  }

  @MainActor private func remove() async {
    let text = StoreText.trimmed(reason)
    missingReason = text.isEmpty
    guard !text.isEmpty, !busy else { return }
    busy = true
    error = nil
    defer { busy = false }
    do {
      try await session.post(path + "/remove", ["reason": String(text.prefix(2000))])
      removing = false
      changed()
    } catch {
      self.error = StoreText.refusal(error, adminText("agentStore.listing.removeError"))
    }
  }
}
