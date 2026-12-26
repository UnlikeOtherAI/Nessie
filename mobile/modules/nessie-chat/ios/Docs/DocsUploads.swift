import NessieUI
import SwiftUI

/// Files on their way into one folder, sent one at a time. A failed one stays listed with its reason.
@MainActor final class DocsUploadQueue: ObservableObject {
  struct Item: Identifiable {
    let id = UUID()
    let file: DocsPickedFile
    var failure: String?
  }

  @Published private(set) var items: [Item] = []
  /// How many files have arrived, so the listing knows to read itself again.
  @Published private(set) var arrived = 0
  /// What the server answered for each file that became a spreadsheet, until the person has been told.
  @Published private(set) var imports: [ChatValue] = []
  private var sending = false
  private static var queues: [String: DocsUploadQueue] = [:]

  /// The one queue of a folder, so its files keep going and are still listed when the person comes back.
  static func shared(api: ChatAPI, folder: String) -> DocsUploadQueue {
    let key = [api.endpoint.absoluteString, api.userID, api.organizationID, api.teamID, api.generation, folder]
      .joined(separator: "|")
    if let queue = queues[key] { return queue }
    let queue = DocsUploadQueue()
    queues[key] = queue
    return queue
  }

  func add(_ sources: [URL], api: ChatAPI, spaceID: String, parentID: String?) throws {
    for source in sources {
      items.append(Item(file: try DocsPickedFile(copying: source)))
    }
    guard !sending else { return }
    guard let kept = ChatSessions.shared.keep(api) else {
      for index in items.indices { items[index].failure = docsText("upload.failed") }
      return
    }
    sending = true
    Task {
      await send(kept.api, spaceID: spaceID, parentID: parentID)
      ChatSessions.shared.release(kept.id)
    }
  }

  func dismiss(_ id: UUID) {
    items.first { $0.id == id }?.file.discard()
    items.removeAll { $0.id == id }
  }

  func dismissImport() {
    if !imports.isEmpty { imports.removeFirst() }
  }

  /// Drops everything not already on its way. The file being sent finishes: half of it is on the server.
  func cancelWaiting() {
    let flying = sending ? items.first { $0.failure == nil }?.id : nil
    items.map(\.id).filter { $0 != flying }.forEach(dismiss)
  }

  private func send(_ api: ChatAPI, spaceID: String, parentID: String?) async {
    defer {
      sending = false
      // The sign-in or team ended: nothing of it is left to send.
      if !api.isActive { items.map(\.id).forEach(dismiss) }
    }
    while api.isActive, let next = items.first(where: { $0.failure == nil }) {
      do {
        if DocsFileKind.makesSpreadsheet(next.file.name) {
          imports.append(
            try await DocsAPI.importSpreadsheet(api, spaceID: spaceID, parentID: parentID, file: next.file))
        } else {
          try await DocsAPI.uploadFile(api, spaceID: spaceID, parentID: parentID, file: next.file)
        }
        dismiss(next.id)
        arrived += 1
      } catch {
        guard let index = items.firstIndex(where: { $0.id == next.id }) else { continue }
        items[index].failure = (error as? ChatFailure)?.message ?? docsText("upload.failed")
      }
    }
  }
}

struct DocsUploadSection: View {
  @ObservedObject var queue: DocsUploadQueue

  var body: some View {
    if !queue.items.isEmpty {
      NessieSection(docsText("upload.title")) {
        ForEach(queue.items) { item in
          if let failure = item.failure {
            NessieListRow(
              item.file.name, subtitle: failure, leading: .icon(.circleAlert, tone: .danger)
            ) { queue.dismiss(item.id) }
          } else {
            NessieListRow(item.file.name, subtitle: docsText("upload.waiting"), leading: .icon(.cloudUpload))
          }
        }
        if queue.items.count > 1 {
          NessieButton(docsText("upload.cancelAll"), variant: .secondary, fullWidth: true) { queue.cancelWaiting() }
            .nessiePageMargin()
        }
      }
    }
  }
}
