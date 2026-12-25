import NessieUI
import SwiftUI

/// What an agent works from. The files themselves open in Docs, where they are read, written and kept.
struct AdminAgentKnowledge: View {
  let session: AdminSession
  let agent: AdminAgentRecord
  @ObservedObject var files: AdminAgentFiles
  @State private var listing: DocsListing?
  @State private var problem = false
  @State private var attempt = 0

  private var space: ChatValue { files.documents["space"] }
  private var core: ChatValue { files.documents["core"] }
  private var owner: DocsOwner { .agent(agent.id) }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      if files.failed {
        NessieErrorState(adminText("agents.documents.loadFailed"), layout: .inline) {
          Task { await files.readDocuments() }
        }
      } else if !files.documents["projectedCoreDocuments"].items.isEmpty {
        projected
      } else if space == .null {
        NessieEmptyState(
          adminText("agents.documents.homeUnavailable", ["name": agent.name]), icon: .document)
      } else if !space["canRead"].yes {
        NessieEmptyState(adminText("agents.documents.noAccess"), icon: .lock)
      } else {
        AdminAgentNote(
          core["state"].text == "long" || core["long"].yes
            ? adminText("agents.documents.longAdvice") : adminText("agents.documents.guidance"))
        documents.task(id: "\(space.id)|\(attempt)") { await read() }
      }
    }
  }

  /// Files an app writes for its agent, which nobody changes here.
  @ViewBuilder private var projected: some View {
    AdminAgentNote(adminText("agents.documents.projectedReadOnly"))
    ForEach(files.documents["projectedCoreDocuments"].items, id: \.agentRole) { file in
      let words = file["markdown"].text
      NessieSectionHeader(file["filename"].text)
      AdminAgentMarkdown(words: words.isEmpty ? adminText("agents.documents.empty") : words)
    }
  }

  @ViewBuilder private var documents: some View {
    if let listing {
      if !listing.writable { AdminAgentLine(adminText("agents.documents.readOnly")) }
      NessieSection {
        NessieListRow(
          adminText("knowledgeFinder.browse"), subtitle: listing.name, leading: .icon(.folder, tone: .accent),
          accessory: .chevron
        ) { session.open(owner.address(spaceID: listing.spaceID, chain: [])) }
      }
      let pages = listing.children(of: nil)
      if pages.isEmpty {
        NessieEmptyState(adminText("knowledgeFinder.empty"), icon: .document)
      } else {
        NessieSection(adminText("agents.memories.documents")) {
          ForEach(pages, id: \.id) { page in
            NessieListRow(
              page.title,
              subtitle: AdminAgentWords.joined([
                AdminAgentWords.day(page.updatedAt), DocsBadges.details(page.value),
              ]),
              leading: .icon(page.icon, tone: page.kind == "folder" ? .accent : .info),
              accessory: DocsBadges.accessory(page.value) ?? .chevron
            ) { session.open(owner.address(spaceID: listing.spaceID, chain: listing.chain(to: page))) }
          }
        }
      }
    } else if problem {
      NessieErrorState(adminText("agents.documents.spaceUnavailable"), layout: .inline) { attempt += 1 }
    } else {
      NessieSkeleton(.list, count: 4)
    }
  }

  private func read() async {
    problem = false
    do {
      let next = try await DocsAPI.listing(session.api, owner: .space(space.id), folder: nil)
      if !Task.isCancelled { listing = next }
    } catch {
      if Task.isCancelled { return }
      if DocsAPI.withdrawn(error) { listing = nil }
      problem = true
    }
  }
}

private extension ChatValue {
  var agentRole: String { self["role"].text }
}
