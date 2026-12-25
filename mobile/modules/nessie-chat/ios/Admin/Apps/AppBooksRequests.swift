import NessieUI
import SwiftUI

/// Books changes somebody asked for that an administrator has still to approve or decline.
struct AppBooksRequests: View {
  let session: AdminSession
  let connectionID: String
  let connectionLabel: String
  let disambiguate: Bool
  let setup: ChatValue
  let proposalID: String?
  let onChanged: () -> Void

  @State private var rows: [ChatValue] = []
  @State private var failure: String?
  @State private var changed = false
  @State private var checkedID = ""
  @State private var source = ChatValue.null
  @State private var declaring = false
  @State private var retiring = false
  @State private var busy = false
  @State private var turn = 0

  private var listPath: String { AppBooksCopy.path(connectionID) + "/proposals" }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s8) {
      LoadStandIn()
      if let failure {
        NessieErrorState(failure, layout: .inline) { turn += 1 }
      }
      if changed {
        NessieNotice(adminText("apps.books.errors.bindingChanged"), tone: .danger).nessiePageMargin()
      }
      if !rows.isEmpty {
        NessieSectionHeader(adminText("apps.books.requests"))
        ForEach(rows, id: \.self) { row in request(row) }
      }
    }
    .task(id: turn) { await load() }
    .nessieSheet(adminText("apps.books.review"), isPresented: $declaring, size: .large) {
      if declaring {
        AppBooksDeclaration(
          teamName: session.viewer.teamName, preparation: source, connectionLabel: connectionLabel,
          disambiguate: disambiguate, busy: busy, onCancel: { declaring = false },
          onSave: { approve() })
      }
    }
    .nessieSheet(adminText("apps.books.retireTitle"), isPresented: $retiring, size: .large) {
      if retiring {
        AppBooksRetire(
          teamName: session.viewer.teamName, setup: source["setup"], connectionLabel: connectionLabel,
          disambiguate: disambiguate, busy: busy, onCancel: { retiring = false }, onRetire: { approve() })
      }
    }
  }

  private func declares(_ row: ChatValue) -> Bool { row["operation"].text == "finance.books.declare" }

  private func same(_ row: ChatValue, _ current: ChatValue) -> Bool {
    let review = row["review"]
    return review["connectionId"].text == current["connection"].id
      && review["connectionVersion"] == current["connection"]["version"]
      && review["generationId"].text == current["binding"]["generationId"].text
      && (review["state"].text == "active") == AppBooksCopy.active(current)
  }

  private func load() async {
    failure = nil
    do {
      let answer: [ChatValue]
      if let proposalID, !proposalID.isEmpty {
        answer = [try await session.get("/api/v1/finance/proposals/\(adminSegment(proposalID))")]
      } else {
        answer = try await session.get(listPath).items
      }
      if Task.isCancelled { return }
      rows = answer.filter {
        $0["organizationId"].text == session.viewer.organizationID
          && $0["teamId"].text == session.viewer.teamID
          && $0["review"]["connectionId"].text == connectionID
      }
    } catch is CancellationError {
      return
    } catch {
      failure = AppBooksCopy.message(error)
    }
  }

  @ViewBuilder private func request(_ row: ChatValue) -> some View {
    let status = row["status"].text
    NessieSection {
      NessieListRow(
        declares(row) ? adminText("apps.books.requestDeclare") : adminText("apps.books.requestRetire"),
        subtitle: status == "pending" ? nil : adminText("apps.books.requestStatus.\(status)"))
    }
    if status == "pending" {
      if !same(row, setup) {
        NessieNotice(adminText("apps.books.errors.bindingChanged"), tone: .danger).nessiePageMargin()
      }
      AppsAction(
        title: adminText("apps.books.reviewRequest"), disabled: busy || !same(row, setup)
      ) { check(row) }
      AppsAction(title: adminText("emailTriggerReplies.decline"), disabled: busy) {
        decide(row, body: ["decision": "declined", "intentHash": row["intentHash"].text])
      }
    }
  }

  /// Reads the books afresh so that what is approved is what stands now.
  private func check(_ row: ChatValue) {
    guard !busy else { return }
    busy = true
    changed = false
    Task {
      do {
        let next = try await session.post(AppBooksCopy.path(connectionID) + "/prepare")
        if same(row, next["setup"]) {
          checkedID = row.id
          source = next
          if declares(row) { declaring = true } else { retiring = true }
        } else {
          changed = true
        }
      } catch {
        changed = true
      }
      busy = false
    }
  }

  private func approve() {
    guard let row = rows.first(where: { $0.id == checkedID }) else { return }
    var body: [String: Any] = [
      "decision": "approved", "intentHash": row["intentHash"].text,
      "preparationId": source["preparationId"].text,
    ]
    if declares(row) { body["exclusiveSalesOwnership"] = true }
    decide(row, body: body)
  }

  private func decide(_ row: ChatValue, body: [String: Any]) {
    guard !busy else { return }
    busy = true
    Task {
      do {
        try await session.post("\(listPath)/\(adminSegment(row.id))/decision", body)
        declaring = false
        retiring = false
        onChanged()
      } catch {
        declaring = false
        retiring = false
        failure = AppBooksCopy.message(error)
      }
      busy = false
      turn += 1
    }
  }
}
