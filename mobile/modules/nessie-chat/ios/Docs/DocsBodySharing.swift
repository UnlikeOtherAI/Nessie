import NessieUI
import SwiftUI

/// A published project document's words can be released to the project: publication alone never releases
/// what its sources restrict. The person reads exactly what would be shared before sharing it.
struct DocsBodySharing: View {
  let api: ChatAPI
  let page: DocsPage
  let writable: Bool
  let open: (DocsDestination) -> Void

  @State private var offered = false
  @State private var shown = false
  @State private var review: ChatValue?
  @State private var content: DocsContent?
  @State private var busy = false
  @State private var failure: String?

  var body: some View {
    Group {
      if offered {
        NessieButton(docsText("body.review"), icon: .users, fullWidth: true) {
          review = nil
          content = nil
          failure = nil
          shown = true
        }
        .nessiePageMargin()
      } else {
        LoadStandIn()
      }
    }
    .task(id: page.id + page.status) { await offer() }
    .nessieSheet(title, isPresented: $shown, size: .large) { sheet }
  }

  private var title: String {
    guard let review else { return docsText("body.titleUnnamed") }
    return docsText(
      "body.title", ["project": review["projectName"].text, "version": String(review["versionNumber"].count)])
  }

  private var path: String {
    "/api/v1/knowledge/pages/" + ClientsLink.segment(page.id) + "/project-body-disclosure"
  }

  @ViewBuilder private var sheet: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      if let failure {
        NessieNotice(failure, tone: .warning) {
          NessieButton(docsText("action.retry"), variant: .secondary) { Task { await load() } }
        }
        .nessiePageMargin()
      }
      if let review, let content {
        NessieNotice(docsText("body.consequence"), tone: .info).nessiePageMargin()
        DocsBlocksView(blocks: content.blocks, api: api) { destination in
          shown = false
          open(destination)
        }
        .nessiePageMargin()
        let grant = review["grantId"].text
        if grant.isEmpty {
          NessieButton(docsText("body.share"), variant: .primary, fullWidth: true, isLoading: busy) {
            Task { await share(review) }
          }
          .nessiePageMargin()
        } else {
          NessieNotice(docsText("body.shared", ["project": review["projectName"].text]), tone: .success)
            .nessiePageMargin()
          NessieButton(docsText("body.stop"), fullWidth: true, isLoading: busy) { Task { await stop(grant) } }
            .nessiePageMargin()
        }
      } else if failure == nil {
        NessieSpinner()
      }
    }
    .task { await load() }
  }

  /// The web's structural test of where sharing can apply; the server decides again on every request.
  @MainActor private func offer() async {
    let value = page.value
    let empty = ["privateToAgentId", "userId", "deletedAt"].allSatisfy { value[$0].text.isEmpty }
    guard writable, page.kind == "document", page.status != "archived", !value["publishedVersionId"].text.isEmpty,
      value["visibility"].text == "project", value["sensitivityTier"].text == "normal", empty
    else {
      offered = false
      return
    }
    do {
      let space = try await DocsAPI.space(api, id: page.spaceID)
      let unowned = ["ownerAgentId", "ownerUserId", "userId", "privateToAgentId", "deletedAt"]
        .allSatisfy { space[$0].text.isEmpty }
      offered = unowned && space["visibility"].text == "project" && space["sensitivityTier"].text == "normal"
        && space["projectId"].text == value["projectId"].text
    } catch {
      // A space that cannot be read offers nothing.
      offered = false
      NSLog("Docs: sharing could not be offered: %@", error.localizedDescription)
    }
  }

  @MainActor private func load() async {
    failure = nil
    do {
      let found = try await api.get(path)
      let body = found["body"].text
      content = await Task.detached(priority: .userInitiated) { DocsContent.read(body) }.value
      review = found
    } catch {
      guard api.isActive else { return }
      failure = (error as? ChatFailure)?.message ?? docsText("body.loadFailed")
    }
  }

  @MainActor private func share(_ review: ChatValue) async {
    let body = ["versionId", "projectId", "contentHash", "basisHash"].reduce(into: [String: Any]()) {
      $0[$1] = review[$1].text
    }
    await change { _ = try await api.get(path, "POST", body) }
  }

  @MainActor private func stop(_ grant: String) async {
    await change {
      _ = try await api.get("/api/v1/workflows/disclosure-grants/" + ClientsLink.segment(grant), "DELETE")
    }
  }

  @MainActor private func change(_ write: () async throws -> Void) async {
    guard !busy else { return }
    busy = true
    defer { busy = false }
    do {
      try await write()
      await load()
    } catch {
      guard api.isActive else { return }
      failure = (error as? ChatFailure)?.message ?? docsText("body.failed")
    }
  }
}
