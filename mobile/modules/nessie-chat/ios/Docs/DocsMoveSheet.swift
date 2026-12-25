import NessieUI
import SwiftUI

/// Picks where pages go: a space, then a folder in it. Says who will read them there before anything is sent.
struct DocsMoveSheet: View {
  let api: ChatAPI
  let pages: [DocsPage]
  /// True when the pages left where they were.
  let moved: (Bool) -> Void

  @State private var spaces: [DocsDestinationSpace] = []
  @State private var space: DocsDestinationSpace?
  @State private var folders: [DocsPage] = []
  @State private var trail: [DocsPage] = []
  @State private var sourceWritable = false
  @State private var loading = true
  @State private var busy = false
  @State private var progress: String?
  @State private var failure: String?

  private var sourceID: String { pages.first?.spaceID ?? "" }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      if let failure { NessieNotice(failure, tone: .warning).nessiePageMargin() }
      if let progress { NessieNotice(progress, tone: .info).nessiePageMargin() }
      if loading {
        NessieSkeleton(.list)
      } else if let space {
        destination(space)
      } else {
        NessieSection(docsText("move.spaces")) {
          ForEach(spaces) { found in
            NessieListRow(found.name, leading: .icon(.folder, tone: .accent), accessory: .chevron) {
              Task { await open(found) }
            }
          }
        }
      }
    }
    .task { await load() }
  }

  @ViewBuilder private func destination(_ space: DocsDestinationSpace) -> some View {
    let parent = trail.last?.id
    NessieSection(trail.last?.title ?? space.name) {
      NessieListRow(
        trail.count > 1 ? trail[trail.count - 2].title : trail.isEmpty ? docsText("move.spaces") : space.name,
        leading: .icon(.chevronLeft, tone: .neutral)
      ) { back() }
      ForEach(children(of: parent), id: \.id) { folder in
        NessieListRow(folder.title, leading: .icon(.folder, tone: .accent), accessory: .chevron) {
          trail.append(folder)
        }
      }
    }
    if space.id != sourceID {
      NessieNotice(space.audience(of: pages.count), tone: .info).nessiePageMargin()
      let shares = pages.reduce(0) { $0 + $1.value["shareCount"].count }
      if shares > 0 { NessieNotice(docsCount("move.sharingEnds", shares), tone: .warning).nessiePageMargin() }
    }
    VStack(spacing: NessieSpace.s8) {
      if sourceWritable {
        NessieButton(docsText("action.moveHere"), fullWidth: true, isLoading: busy) {
          Task { await send("move", space: space, parent: parent) }
        }
        .disabled(space.id == sourceID && pages.allSatisfy { $0.parentID == parent })
      }
      // The server copies only into another space.
      if space.id != sourceID {
        NessieButton(docsText("action.copyHere"), variant: .secondary, fullWidth: true, isLoading: busy) {
          Task { await send("copy", space: space, parent: parent) }
        }
      }
    }
    .nessiePageMargin()
  }

  /// The folders directly in one, without the pages being moved: nothing goes into itself.
  private func children(of parent: String?) -> [DocsPage] {
    let moving = Set(pages.map(\.id))
    return folders.filter { $0.parentID == parent && !moving.contains($0.id) }
      .sorted { $0.title.localizedStandardCompare($1.title) == .orderedAscending }
  }

  private func back() {
    if trail.isEmpty {
      space = nil
    } else {
      trail.removeLast()
    }
  }

  @MainActor private func load() async {
    defer { loading = false }
    do {
      spaces = try await DocsAPI.destinations(api)
      sourceWritable = try await DocsAPI.canWrite(api, spaceID: sourceID)
    } catch {
      failure = (error as? ChatFailure)?.message ?? docsText("error.actionFailed")
    }
  }

  @MainActor private func open(_ found: DocsDestinationSpace) async {
    loading = true
    defer { loading = false }
    do {
      folders = try await DocsAPI.pages(api, spaceID: found.id).filter { $0.kind == "folder" }
      trail = []
      space = found
      failure = nil
    } catch {
      failure = (error as? ChatFailure)?.message ?? docsText("error.actionFailed")
    }
  }

  @MainActor private func send(_ operation: String, space: DocsDestinationSpace, parent: String?) async {
    guard !busy else { return }
    busy = true
    failure = nil
    defer { busy = false }
    do {
      if space.id == sourceID {
        for page in pages where page.parentID != parent { try await DocsAPI.move(api, page: page, parentID: parent) }
      } else if let job = try await DocsAPI.transfer(
        api, operation: operation, pageIDs: pages.map(\.id), spaceID: space.id, parentID: parent) {
        guard try await follow(job, operation: operation) else { return }
      }
      moved(operation == "move")
    } catch {
      failure = DocsAPI.moveRefusal(error)
    }
  }

  /// A large transfer runs as a job; the sheet stays until it ends. Closing it leaves the job running.
  @MainActor private func follow(_ job: String, operation: String) async throws -> Bool {
    let verb = docsText(operation == "move" ? "move.verbMove" : "move.verbCopy")
    let count = docsCount("delete.items", pages.count)
    progress = docsText("move.runningPlain", ["verb": verb, "count": count])
    while true {
      try await Task.sleep(for: .seconds(2))
      let state = try await DocsAPI.transferState(api, id: job)
      if state.status == "done" { return true }
      if state.status == "failed" {
        progress = nil
        let values = [
          "reason": docsText("move.unknownReason"), "done": String(state.done), "total": String(state.total),
          "source": space?.name ?? ""
        ]
        failure = docsText(operation == "move" ? "move.failedMove" : "move.failedCopy", values)
        return false
      }
      progress = docsText(
        "move.running", ["verb": verb, "count": count, "done": String(state.done), "total": String(state.total)])
    }
  }
}
