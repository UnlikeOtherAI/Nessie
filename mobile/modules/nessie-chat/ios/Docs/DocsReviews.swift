import NessieUI
import SwiftUI

/// The newest review a document trigger started for a page, as the web's row badge says it.
struct DocsReview: Equatable {
  let label: String
  /// The address of the thread it happened in; nil when this person may not open it.
  let threadPath: String?

  init(_ value: ChatValue) {
    let words = ["agent": value["agent"]["name"].text, "version": String(value["versionNumber"].count)]
    label = docsText(value["state"].text == "reviewed" ? "review.reviewed" : "review.sent", words)
    let thread = value["thread"]
    threadPath = thread.id.isEmpty ? nil
      : "/channels/" + ClientsLink.segment(thread["channelId"].text) + "/threads/" + ClientsLink.segment(thread.id)
  }
}

extension DocsPage {
  /// A draft an agent wrote that no person has published.
  var isAgentDraft: Bool { status == "draft" && latestVersion?.authorType == "agent" }
}

extension DocsAPI {
  /// The reviews of at most the first hundred documents and files, by page. A reader who may not ask has none.
  static func reviews(_ api: ChatAPI, spaceID: String, pages: [DocsPage]) async throws -> [String: DocsReview] {
    let ids = pages.filter { $0.kind == "document" || $0.kind == "file" }.prefix(100).map(\.id).sorted()
    guard !ids.isEmpty else { return [:] }
    let path = docsQuery(
      "/api/v1/knowledge/spaces/" + ClientsLink.segment(spaceID) + "/document-triggers",
      ["pageIds": ids.joined(separator: ",")])
    do {
      let found = try await api.get(path)["reviews"].items
      return Dictionary(found.map { ($0["pageId"].text, DocsReview($0)) }, uniquingKeysWith: { first, _ in first })
    } catch let failure as ChatFailure where DocsAPI.withdrawn(failure) {
      return [:]
    }
  }
}

/// Above a page: an agent's draft waiting for a person, and the newest review of it.
struct DocsReviewNotices: View {
  let api: ChatAPI
  let page: DocsPage
  let writable: Bool
  var open: (DocsDestination) -> Void = { _ in }
  /// Called after a comment was written.
  var discussed: () -> Void = {}
  var publish: (() -> Void)?

  @State private var review: DocsReview?
  @State private var failure: String?
  @State private var commenting = false

  var body: some View {
    VStack(spacing: NessieSpace.s12) {
      if page.isAgentDraft { draft }
      if let review {
        NessieNotice(review.label, tone: .info) {
          if let path = review.threadPath {
            NessieButton(docsText("review.openThread"), variant: .secondary) { open(.address(path)) }
          }
        }
      }
      if let failure { NessieNotice(failure, tone: .warning) }
    }
    .nessiePageMargin()
    .nessieSheet(docsText("comments.title"), isPresented: $commenting, size: .large) {
      DocsCommentsSheet(api: api, page: page, writable: writable, changed: discussed)
    }
    .task(id: "\(page.id):\(page.revision)") { await load() }
  }

  private var draft: some View {
    NessieNotice(docsText("review.agentDraft"), title: docsText("badge.agentDraft"), tone: .info) {
      if writable {
        HStack(spacing: NessieSpace.s8) {
          NessieButton(docsText("review.requestChanges"), variant: .secondary) { commenting = true }
          if page.canPublish, let publish {
            NessieButton(docsText("action.publish"), variant: .primary, action: publish)
          }
        }
      }
    }
  }

  @MainActor private func load() async {
    do {
      review = try await DocsAPI.reviews(api, spaceID: page.spaceID, pages: [page])[page.id]
      failure = nil
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      failure = (error as? ChatFailure)?.message ?? docsText("error.documentLoad")
    }
  }
}
