import Foundation
import NessieUI
import PhotosUI
import SwiftUI
import UniformTypeIdentifiers

/// One file on its way to the server. It joins the draft once the server has it; until then it can be cancelled.
struct ChatUpload: Identifiable {
  let id = UUID()
  let name: String
  var bytes: Int?
  var progress = 0.0
  var task: Task<Void, Never>?
}

/// One file the person chose, read only when its turn to upload comes.
struct ChatIncomingFile {
  let name: String
  let load: @Sendable () async throws -> (data: Data, mime: String)
}

func chatFileSize(_ bytes: Int?) -> String? {
  bytes.map { Int64($0).formatted(.byteCount(style: .file).locale(localizedChat.withLock { $0.locale })) }
}

extension ChatComposerModel {
  /// Uploads the files side by side; the draft stays unsendable until every one has finished or been cancelled.
  func attach(_ incoming: [ChatIncomingFile]) async {
    guard !draft.locked, !draft.sending else { return }
    let room = ChatComposerLimits.files - draft.attachments.count - draft.busyFiles
    let accepted = Array(incoming.prefix(max(0, room)))
    error = accepted.count < incoming.count
      ? String(format: L("You can attach up to %lld files per message."), Int64(ChatComposerLimits.files)) : nil
    var failed: [String] = []
    var oversize: [String] = []
    let tasks = accepted.map { item in
      var upload = ChatUpload(name: item.name)
      let id = upload.id
      draft.busyFiles += 1
      let task = Task { @MainActor in
        defer {
          draft.busyFiles -= 1
          uploads.removeAll { $0.id == id }
        }
        do {
          if try await !send(item, upload: id) { oversize.append(item.name) }
        } catch {
          guard api.isActive, !Task.isCancelled, !(error is CancellationError) else { return }
          failed.append(item.name)
        }
      }
      upload.task = task
      uploads.append(upload)
      return task
    }
    for task in tasks { await task.value }
    var problems = error.map { [$0] } ?? []
    if !oversize.isEmpty {
      problems.append(String(
        format: L("composer.fileTooLarge"), oversize.formatted(.list(type: .and)),
        chatFileSize(ChatComposerLimits.fileBytes) ?? ""))
    }
    if !failed.isEmpty {
      problems.append(String(
        format: L("These files could not be attached: %@"), failed.formatted(.list(type: .and))))
    }
    error = problems.isEmpty ? nil : problems.joined(separator: " ")
  }

  /// False when the file is over the limit. A file cancelled while the server was answering is taken back.
  private func send(_ item: ChatIncomingFile, upload id: UUID) async throws -> Bool {
    let loaded = try await item.load()
    guard loaded.data.count <= ChatComposerLimits.fileBytes else { return false }
    try Task.checkCancellation()
    update(id) { $0.bytes = loaded.data.count }
    let saved = try await api.upload(
      loaded.data, name: item.name, mime: loaded.mime,
      progress: { share in Task { @MainActor [weak self] in self?.update(id) { $0.progress = share } } })
    guard !saved.id.isEmpty else { throw ChatFailure(message: L("Could not read the selected file.")) }
    if Task.isCancelled {
      let api = api
      Task { try? await api.get("/api/attachments/" + saved.id, "DELETE") }
      return true
    }
    draft.attachments.append(ChatDraftFile(
      id: saved.id, filename: saved["filename"].text.isEmpty ? item.name : saved["filename"].text,
      sizeBytes: loaded.data.count))
    return true
  }

  private func update(_ id: UUID, _ change: (inout ChatUpload) -> Void) {
    guard let index = uploads.firstIndex(where: { $0.id == id }) else { return }
    change(&uploads[index])
  }

  func cancel(_ upload: ChatUpload) {
    upload.task?.cancel()
    uploads.removeAll { $0.id == upload.id }
  }

  func attach(urls: [URL]) async {
    await attach(
      urls.map { url in
        ChatIncomingFile(name: url.lastPathComponent) {
          let access = url.startAccessingSecurityScopedResource()
          defer { if access { url.stopAccessingSecurityScopedResource() } }
          let mime = UTType(filenameExtension: url.pathExtension)?.preferredMIMEType ?? "application/octet-stream"
          return (try Data(contentsOf: url), mime)
        }
      })
  }

  func attach(photos: [PhotosPickerItem]) async {
    await attach(
      photos.enumerated().map { index, item in
        let type = item.supportedContentTypes.first ?? .data
        return ChatIncomingFile(name: "attachment-\(index + 1)." + (type.preferredFilenameExtension ?? "bin")) {
          guard let data = try await item.loadTransferable(type: Data.self) else {
            throw ChatFailure(message: L("Could not read the selected file."))
          }
          return (data, type.preferredMIMEType ?? "application/octet-stream")
        }
      })
  }
}
