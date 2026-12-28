import NessieUI
import SwiftUI

/// `/admin/advanced/agent-store-review/:versionId`: read what was sent, then decide.
struct StoreSubmissionScreen: View {
  let session: AdminSession
  let versionID: String
  @State private var data: ChatValue?
  @State private var missing = false
  @State private var failure: String?
  @State private var attempt = 0
  @State private var tab: String
  @State private var group: String
  @State private var item: StoreItemTarget?
  @State private var opened: Set<String> = []
  @State private var asking = ""
  @State private var note = ""
  @State private var missingNote = false
  @State private var deciding = false
  @State private var refused: String?

  init(session: AdminSession, versionID: String) {
    self.session = session
    self.versionID = versionID
    _tab = State(initialValue: session.query["tab"] ?? "about")
    _group = State(initialValue: session.query["group"] ?? "")
  }

  private var path: String { "/api/v1/agents/agent-store/review/" + adminSegment(versionID) }

  var body: some View {
    AdminScreen(
      title: data?["listing"]["name"].text ?? adminText("agentStore.review.title"), path: session.route.path
    ) {
      VStack(alignment: .leading, spacing: NessieSpace.s16) {
        if missing {
          NessieEmptyState(adminText("agentStore.review.submissionNotFound")) {}
        } else if let data {
          content(data)
        } else if let failure {
          NessieErrorState(failure, retry: { attempt += 1 })
        } else {
          NessieSpinner()
        }
      }
      .task(id: attempt) { await read() }
    }
    .nessieSheet(
      item?.title ?? "", isPresented: Binding(get: { item != nil }, set: { if !$0 { item = nil } }), size: .large
    ) {
      if let item {
        StoreSubmissionItem(session: session, path: path + "/items/" + adminSegment(item.id)) {
          opened.insert(item.id)
        }
      }
    }
    .nessieSheet(
      asking == "reject" ? adminText("agentStore.review.reject") : adminText("agentStore.review.askChanges"),
      isPresented: Binding(get: { !asking.isEmpty }, set: { if !$0 && !deciding { asking = "" } })
    ) {
      noteForm
    }
  }

  private var publisher: String { data?["publisherName"].text ?? "" }

  private var noteForm: some View {
    let label = asking == "reject" ? adminText("agentStore.review.reason") : adminText("agentStore.review.note")
    let help = publisher.isEmpty
      ? adminText("agentStore.review.noteHelpUnnamed")
      : adminText("agentStore.review.noteHelp", ["person": publisher])
    return StoreBlock {
      if let refused { NessieNotice(refused, tone: .danger) {} }
      NessieFormField(
        label, isRequired: true, help: help,
        error: missingNote ? adminText("agentStore.publish.required") : nil
      ) {
        NessieTextArea(label, text: $note, hasError: missingNote)
      }
      NessieButton(
        deciding ? adminText("agentStore.review.sending") : adminText("agentStore.review.send"),
        destructive: asking == "reject", fullWidth: true, isLoading: deciding
      ) {
        let value = String(StoreText.trimmed(note).prefix(2000))
        missingNote = value.isEmpty
        if !value.isEmpty { Task { await decide(asking, value) } }
      }
      .disabled(deciding)
    }
  }

  private var instructionsRead: Bool {
    let required = (data?["items"].items ?? []).filter {
      $0["kind"].text == "identity" || $0["kind"].text == "working_rules"
    }
    return required.allSatisfy { opened.contains($0.id) }
  }

  private func reviewOutcome(_ data: ChatValue) -> String? {
    switch data["status"].text {
    case "in_review": return nil
    case "rejected": return adminText("agentStore.review.decisionReject")
    case "changes_requested": return adminText("agentStore.review.decisionChanges")
    default:
      return data["listing"]["checks"]["reviewedAt"].text.isEmpty
        ? adminText("agentStore.review.decided") : adminText("agentStore.review.decisionApprove")
    }
  }

  private func submissionLine(_ data: ChatValue) -> String {
    let person = data["publisherName"].text
    let organization = data["organizationName"].text
    let date = StoreText.date(data["submittedAt"].text)
    let number = String(data["number"].count)
    if person.isEmpty || organization.isEmpty {
      return StoreText.joined([
        person, organization, adminText("agentStore.review.sentOn", ["date": date, "number": number])
      ])
    }
    return adminText("agentStore.review.sentBy", [
      "date": date, "number": number, "organization": organization, "person": person
    ])
  }

  @ViewBuilder private func content(_ data: ChatValue) -> some View {
    let listing = data["listing"]
    let outcome = reviewOutcome(data)
    StoreNote(submissionLine(data))
    if let outcome { StoreNote(outcome) }
    StoreListingHeader(
      session: session, listing: listing, showTrust: outcome == nil || !listing["checks"]["reviewedAt"].text.isEmpty)
    NessieTabStrip(
      selection: Binding(
        get: { tab },
        set: {
          tab = $0
          group = ""
        }),
      tabs: [
        NessieTab("about", adminText("agentStore.listing.tabAbout")),
        NessieTab("inside", adminText("agentStore.listing.tabInside")),
        NessieTab("checks", adminText("agentStore.listing.tabChecks"))
      ])
    switch tab {
    case "inside":
      StoreInsideSection(items: data["items"].items, group: group, mark: mark) { entry in
        item = StoreItemTarget(id: entry.id, title: entry["title"].text)
      }
    case "checks":
      StoreChecksSection(
        listing: listing, reviewOutcome: outcome,
        showItem: { item = StoreItemTarget(id: $0, title: $1) },
        showInstructions: { open(group: "instructions") })
    default:
      StoreAboutSection(session: session, listing: listing, showGroup: { open(group: $0) })
    }
    if data["status"].text == "in_review" { decisions }
  }

  private func mark(_ entry: ChatValue) -> String? {
    let count = entry["findings"].items.count
    return count > 0 ? String(count) : nil
  }

  private func open(group: String) {
    self.group = group
    tab = "inside"
  }

  private var decisions: some View {
    StoreBlock {
      if let refused, asking.isEmpty { NessieNotice(refused, tone: .danger) {} }
      if !instructionsRead {
        NessieNotice(adminText("agentStore.review.approveHelp"), tone: .neutral) {}
      }
      NessieButton(
        deciding && asking.isEmpty
          ? adminText("agentStore.review.approving")
          : adminText("agentStore.review.approve"),
        fullWidth: true, isLoading: deciding && asking.isEmpty
      ) {
        Task { await decide("approve", nil) }
      }
      .disabled(!instructionsRead || deciding)
      NessieButton(adminText("agentStore.review.askChanges"), variant: .secondary, fullWidth: true) {
        ask("request_changes")
      }
      .disabled(deciding)
      NessieButton(adminText("agentStore.review.reject"), variant: .secondary, destructive: true, fullWidth: true) {
        ask("reject")
      }
      .disabled(deciding)
    }
  }

  private func ask(_ decision: String) {
    refused = nil
    missingNote = false
    note = ""
    asking = decision
  }

  @MainActor private func decide(_ decision: String, _ text: String?) async {
    guard !deciding, decision != "approve" || instructionsRead else { return }
    deciding = true
    refused = nil
    defer { deciding = false }
    var reason: Any = NSNull()
    if let text { reason = text }
    do {
      try await session.post(path + "/decision", ["decision": decision, "note": reason])
      asking = ""
      session.open("/admin/advanced/agent-store-review")
    } catch {
      refused = StoreText.refusal(error, adminText("agentStore.review.decisionError"))
    }
  }

  @MainActor private func read() async {
    do {
      let answer = try await session.get(path)
      try Task.checkCancellation()
      data = answer
      failure = nil
    } catch {
      guard !Task.isCancelled else { return }
      if (error as? ChatFailure)?.code == "AGENT_STORE_VERSION_NOT_FOUND" {
        missing = true
      } else {
        failure = adminText("agentStore.review.submissionLoadError")
      }
    }
  }
}

/// The passage around a finding. Offsets count UTF-16 units, as the server measured them.
private func storePassage(_ text: String, _ start: Int, _ end: Int) -> String {
  let units = text.utf16
  let from = min(max(0, start - 80), units.count)
  let to = max(from, min(units.count, end + 80))
  let slice = Array(units)[from..<to]
  let middle = String(decoding: slice, as: UTF16.self)
  return (from > 0 ? "…" : "") + middle + (to < units.count ? "…" : "")
}

/// One item as its reviewer reads it: what was flagged, then the whole text.
private struct StoreSubmissionItem: View {
  let session: AdminSession
  let path: String
  let read: () -> Void
  @State private var expanded: Set<String> = []

  var body: some View {
    StoreLoad(
      key: path, load: { try await session.get(path) },
      failure: { _ in adminText("agentStore.listing.itemLoadError") }
    ) { data in
      let text = data["text"].text
      let findings = ordered(data["findings"].items)
      if !findings.isEmpty {
        NessieSection(adminText("agentStore.review.keptHeading")) {
          ForEach(findings, id: \.id) { finding in row(finding, text) }
        }
      }
      StoreCodeText(text: text).onAppear(perform: read)
    }
  }

  private func ordered(_ findings: [ChatValue]) -> [ChatValue] {
    let order = ["fix": 0, "decide": 1, "note": 2]
    return findings.sorted {
      let left = order[$0["requirement"].text] ?? 3
      let right = order[$1["requirement"].text] ?? 3
      return left == right ? $0["start"].count < $1["start"].count : left < right
    }
  }

  private func info(_ finding: ChatValue) -> String {
    let requirement: String
    switch finding["requirement"].text {
    case "fix": requirement = adminText("agentStore.publish.requirementFix")
    case "decide": requirement = adminText("agentStore.publish.requirementDecide")
    default: requirement = adminText("agentStore.publish.requirementNote")
    }
    var kept = ""
    let decision = finding["decision"]
    if decision != .null {
      kept = decision["byViewer"].yes
        ? adminText("agentStore.publish.keptByYou",
        ["date": StoreText.date(decision["keptAt"].text)])
        : adminText("agentStore.publish.keptBySomeone",
        ["date": StoreText.date(decision["keptAt"].text)])
    }
    let line = adminText("agentStore.publish.line", ["line": String(finding["line"].count)])
    return StoreText.joined([requirement, line, kept])
  }

  @ViewBuilder private func row(_ finding: ChatValue, _ text: String) -> some View {
    NessieListRow(
      storeFindingSentence(finding["detector"].text, "reviewer", finding["match"].text),
      subtitle: info(finding), titleLines: 6, subtitleLines: 4)
    fold(finding.id + "-passage", adminText("agentStore.publish.showPassage")) {
      NessieCodeBlock(storePassage(text, finding["start"].count, finding["end"].count))
    }
    let rationale = finding["rationale"].text
    if !rationale.isEmpty {
      fold(finding.id + "-reason", adminText("agentStore.publish.whyFlagged")) {
        NessieNotice(rationale, tone: .neutral) {}
      }
    }
  }

  private func fold<Inner: View>(_ id: String, _ title: String, @ViewBuilder content: () -> Inner) -> some View {
    NessieDisclosure(
      title,
      isExpanded: Binding(
        get: { expanded.contains(id) },
        set: { if $0 { expanded.insert(id) } else { expanded.remove(id) } }),
      content: content)
  }
}
