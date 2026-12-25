import NessieUI
import SwiftUI

/// The second step: everything that will be published, what still needs a person, and the press that publishes it.
struct AdminAgentPublishReview: View {
  private enum Question { case change, discard }

  let session: AdminSession
  let agentID: String
  let versionID: String
  /// Rises when the reader pulls to refresh.
  let refresh: Int
  @Binding var name: String
  /// The version is over: published, taken back or thrown away.
  let settled: () -> Void
  @StateObject private var actions = AdminAgentActions()
  @State private var version: ChatValue?
  @State private var problem: String?
  @State private var attempt = 0
  @State private var question: Question?
  @State private var selected: String?
  /// The version was thrown away, so there is nothing left to read.
  @State private var over = false

  init(
    session: AdminSession, agentID: String, versionID: String, refresh: Int, name: Binding<String>,
    settled: @escaping () -> Void
  ) {
    self.session = session
    self.agentID = agentID
    self.versionID = versionID
    self.refresh = refresh
    _name = name
    self.settled = settled
    _selected = State(initialValue: session.query["item"])
  }

  private var path: String { "/api/v1/agents/agent-store/versions/" + AdminAgentPath.part(versionID) }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      if let version, version["agentId"].text == agentID {
        switch version["status"].text {
        case "in_review": waiting(version)
        default: review(version)
        }
      } else if version != nil {
        NessieEmptyState(adminText("agentStore.publish.loadError"), icon: .agentStore)
      } else if let problem {
        NessieErrorState(problem, layout: .inline) { attempt += 1 }
      } else {
        NessieSkeleton(.list, count: 5)
      }
    }
    .task(id: "\(attempt)|\(refresh)|\(actions.version)") { await follow() }
    .nessieSheet(itemTitle, isPresented: $selected.adminAgentShown(), size: .large) {
      if let version, let item = version["items"].items.first(where: { $0.id == selected }) {
        AdminAgentPublishReader(
          session: session, path: path, version: version, item: item, changed: { actions.refresh() }
        )
        .id(item.id)
      } else {
        NessieEmptyState(adminText("agentStore.publish.itemLoadError"), icon: .fileText)
      }
    }
    .nessieConfirm(
      question == .change
        ? adminText("agentStore.publish.changeSharedTitle") : adminText("agentStore.publish.discardTitle"),
      isPresented: $question.adminAgentShown(),
      message: question == .change
        ? adminText("agentStore.publish.changeSharedBody") : adminText("agentStore.publish.discardBody"),
      confirmTitle: question == .change
        ? adminText("agentStore.publish.changeSharedConfirm") : adminText("agentStore.publish.discardConfirm"),
      cancelTitle: adminText("common.cancel")
    ) { discard(leaving: question == .discard) }
  }

  private var itemTitle: String {
    let item = version?["items"].items.first { $0.id == selected }
    return item.map(AdminAgentPublishItem.title) ?? adminText("agentStore.publish.itemsLabel")
  }

  /// Reads the version, and reads it again for as long as it is being prepared or checked.
  private func follow() async {
    guard !over else { return }
    repeat {
      do {
        let next = try await session.get(path)
        if Task.isCancelled { return }
        version = next
        problem = nil
        name = next["agentName"].text
      } catch {
        if Task.isCancelled || over { return }
        problem = AdminAgentStoreWords.refusal(error as? ChatFailure, adminText("agentStore.publish.loadError"))
        guard version != nil, (error as? ChatFailure)?.status != 404 else {
          version = nil
          return
        }
      }
      guard let version, busy(version) else { return }
      try? await Task.sleep(for: .seconds(2))
    } while !Task.isCancelled
  }

  private func busy(_ version: ChatValue) -> Bool {
    version["status"].text == "preparing"
      || version["items"].items.contains { ["pending", "checking"].contains($0["state"].text) }
  }

  // MARK: - Sent to Nessie

  @ViewBuilder private func waiting(_ version: ChatValue) -> some View {
    AdminAgentNote(
      adminText("agentStore.publish.waitingBody", ["date": AdminAgentWords.day(version["submittedAt"].text)]),
      title: adminText("agentStore.publish.waitingTitle"))
    AdminAgentButton(adminText("agentStore.publish.openListing"), icon: .agentStore, variant: .primary) {
      openListing(version["slug"].text)
    }
    AdminAgentButton(
      adminText("agentStore.publish.takeBack"), icon: .undo, busy: actions.busy != nil
    ) {
      act("take-back", adminText("agentStore.publish.takeBackError")) {
        try await session.post(path + "/take-back")
        settled()
      }
    }
    AdminAgentProblem(actions: actions)
  }

  private func openListing(_ slug: String) {
    session.open("/admin/agent-store/" + AdminAgentPath.part(slug) + "?tab=manage")
  }

  // MARK: - Reading it through

  @ViewBuilder private func review(_ version: ChatValue) -> some View {
    let status = version["status"].text
    let editable = AdminAgentPublishItem.editable(version)
    let gate = version["gate"]
    AdminAgentLine(adminText("agentStore.publish.step2"))
    switch status {
    case "preparing":
      NessieSpinner(adminText("agentStore.publish.stripPreparing", [
        "done": AdminAgentWords.number(version["progress"]["done"].count),
        "total": AdminAgentWords.number(version["progress"]["total"].count),
      ]))
    case "failed":
      AdminAgentNote(
        failure(version["failure"].text), title: adminText("agentStore.publish.stripFailed"), tone: .danger
      ) {
        NessieButton(adminText("agentStore.publish.prepareAgain"), size: .compact, isLoading: actions.busy != nil) {
          act("prepare", adminText("agentStore.publish.prepareError")) {
            try await session.post(path + "/prepare")
          }
        }
      }
    default: summary(version, editable)
    }
    if status != "failed" { items(version) }
    AdminAgentProblem(actions: actions)
    if editable || status == "preparing" {
      let allowed = version["audiences"].items.contains(version["audience"])
      AdminAgentButton(
        actions.busy == "publish"
          ? adminText("agentStore.publish.publishing") : publishLabel(version["audience"].text),
        variant: .primary, busy: actions.busy == "publish",
        enabled: actions.busy == nil && editable && gate["ready"].yes && allowed, action: publish)
    }
    if editable || status == "failed" {
      AdminAgentButton(adminText("agentStore.publish.changeShared"), enabled: actions.busy == nil) {
        question = .change
      }
    }
    AdminAgentButton(
      adminText("agentStore.publish.discard"), icon: .trash, destructive: true, enabled: actions.busy == nil
    ) { question = .discard }
  }

  @ViewBuilder private func summary(_ version: ChatValue, _ editable: Bool) -> some View {
    let gate = version["gate"]
    let included = version["items"].items.filter { $0["included"].yes }.count
    let removed = AdminAgentPublishItem.removed(version)
    let audience = version["audience"].text
    let audiences = version["audiences"].items.map(\.text)
    AdminAgentNote(
      AdminAgentWords.joined([
        AdminAgentWords.adminCount("agentStore.publish.stripItems", included),
        removed > 0 ? AdminAgentWords.adminCount("agentStore.publish.stripRemoved", removed) : nil,
        gate["ready"].yes ? ready(audience) : todo(gate),
      ]),
      tone: gate["ready"].yes ? .success : .warning)
    let blockers = gate["blockers"].items.map { blocker($0.text, gate) }
    if !gate["ready"].yes, !blockers.isEmpty {
      AdminAgentLine(adminText("agentStore.publish.gateFirst", ["list": AdminAgentWords.list(blockers)]))
    }
    if !version["reviewNote"].text.isEmpty {
      AdminAgentNote(version["reviewNote"].text, title: adminText("agentStore.publish.reviewNote"), tone: .warning)
    }
    if editable, audiences.count > 1 {
      AdminAgentField(adminText("agentStore.publish.audienceHeading")) {
        NessieSelect(
          adminText("agentStore.publish.audienceHeading"),
          selection: Binding(get: { audience }, set: { if let next = $0 { offer(next, audience) } }),
          options: audiences.map { NessieOption($0, AdminAgentStoreWords.audience($0)) }
        )
        .disabled(actions.busy != nil)
      }
    } else {
      NessieSection {
        NessieValueRow(
          adminText("agentStore.publish.audienceHeading"), value: AdminAgentStoreWords.audience(audience))
      }
    }
  }

  @ViewBuilder private func items(_ version: ChatValue) -> some View {
    ForEach(AdminAgentPublishItem.Group.allCases, id: \.self) { group in
      let rows = AdminAgentPublishItem.ordered(version["items"].items.filter { group.kinds.contains($0["kind"].text) })
      if !rows.isEmpty {
        NessieSection(group.title) {
          ForEach(rows, id: \.id) { item in
            let mark = AdminAgentPublishItem.mark(item)
            NessieListRow(
              AdminAgentPublishItem.title(item), subtitle: mark.label, leading: .icon(mark.icon, tone: mark.tone),
              accessory: .chevron
            ) { selected = item.id }
          }
        }
      }
    }
  }

  // MARK: - Words

  private func todo(_ gate: ChatValue) -> String {
    let fix = gate["toFix"].count
    let decide = gate["toDecide"].count
    let unchecked = gate["unchecked"].count
    return AdminAgentWords.joined([
      fix > 0 ? AdminAgentWords.adminCount("agentStore.publish.stripToFix", fix) : nil,
      decide > 0 ? AdminAgentWords.adminCount("agentStore.publish.stripToDecide", decide) : nil,
      unchecked > 0 ? AdminAgentWords.adminCount("agentStore.publish.stripUnchecked", unchecked) : nil,
    ])
  }

  private func blocker(_ name: String, _ gate: ChatValue) -> String {
    switch name {
    case "audience_not_allowed": return adminText("agentStore.publish.gateAudience")
    case "findings_to_decide":
      return AdminAgentWords.adminCount("agentStore.publish.gateToDecide", gate["toDecide"].count)
    case "findings_to_fix": return AdminAgentWords.adminCount("agentStore.publish.gateToFix", gate["toFix"].count)
    case "listing_incomplete": return adminText("agentStore.publish.gateListing")
    case "still_preparing": return adminText("agentStore.publish.gateStillPreparing")
    default: return adminText("agentStore.publish.gateUnchecked")
    }
  }

  private func ready(_ audience: String) -> String {
    switch audience {
    case "global": return adminText("agentStore.publish.stripReadyGlobal")
    case "organization": return adminText("agentStore.publish.stripReadyOrganization")
    default: return adminText("agentStore.publish.stripReadyTeam")
    }
  }

  private func publishLabel(_ audience: String) -> String {
    switch audience {
    case "global": return adminText("agentStore.publish.publishGlobal")
    case "organization": return adminText("agentStore.publish.publishOrganization")
    default: return adminText("agentStore.publish.publishTeam")
    }
  }

  private func failure(_ reason: String) -> String {
    switch reason {
    case "agent_gone": return adminText("agentStore.publish.failureAgentGone")
    case "model_unavailable": return adminText("agentStore.publish.failureModel")
    case "over_limit": return adminText("agentStore.publish.failureLimit")
    case "source_unreadable": return adminText("agentStore.publish.failureSource")
    default: return adminText("agentStore.publish.failureInternal")
    }
  }

  // MARK: - Doing

  private func act(_ id: String, _ fallback: String, _ work: @escaping @MainActor () async throws -> Void) {
    actions.run(id, session) {
      try await AdminAgentStoreWords.explained(fallback, work)
      actions.refresh()
    }
  }

  private func offer(_ next: String, _ current: String) {
    guard next != current else { return }
    act("audience", adminText("agentStore.publish.saveError")) {
      try await session.patch(path, ["audience": next])
    }
  }

  private func publish() {
    act("publish", adminText("agentStore.publish.publishError")) {
      let result = try await session.post(path + "/publish")
      settled()
      if result["status"].text == "published" { openListing(result["slug"].text) }
    }
  }

  private func discard(leaving: Bool) {
    act("discard", adminText("agentStore.publish.discardError")) {
      try await session.delete(path)
      over = true
      if leaving { session.back() } else { settled() }
    }
  }
}
