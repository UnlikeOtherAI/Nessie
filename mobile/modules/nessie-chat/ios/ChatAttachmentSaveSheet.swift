import NessieUI
import SwiftUI

/// The key of a save the server has not answered, so that trying again cannot file the same file twice.
@MainActor private var chatSaveKeys: [String: String] = [:]

/// Copies a file of a message into Nessie Documents: the space, then a folder in it.
struct ChatSaveToDocsSheet: View {
  let api: ChatAPI
  let attachmentID: String
  let made: (MailBridgeResult) -> Void
  @State private var spaces: [NessieOption<String>]?
  @State private var failure: String?
  @State private var attempt = 0
  @State private var space: String?
  @State private var folders: [NessieOption<String>] = []
  @State private var foldersFailure: String?
  @State private var folderAttempt = 0
  /// Empty is the top of the space.
  @State private var folder: String? = ""

  private var words: MailBridgeWords {
    MailBridgeWords(
      title: docsText("attach.chooseFolder"), submit: docsText("attach.saveHere"), confirmCode: "",
      confirmTitle: "", confirmBody: "", confirmAction: "", failure: docsText("attach.saveFailed"))
  }

  var body: some View {
    MailBridgeForm(words: words, ready: space != nil, send: save, made: made) {
      MailBridgeChoice(
        label: mailText("attachments.selectSpace"), selection: $space, options: spaces, failure: failure,
        empty: docsText("attach.noFolders")
      ) { attempt += 1 }
      if space != nil {
        Text(L("files.copyAccess")).font(.footnote).foregroundStyle(.secondary)
        MailBridgeChoice(
          label: mailText("attachments.selectDestination"), selection: $folder,
          options: [NessieOption("", mailText("documentPicker.spaceRoot"))] + folders, failure: foldersFailure,
          empty: ""
        ) { folderAttempt += 1 }
      }
    }
    .task(id: attempt) { await readSpaces() }
    .task(id: [space ?? "", String(folderAttempt)]) { await readFolders() }
  }

  private func readSpaces() async {
    failure = nil
    do {
      let found = try await DocsAPI.destinations(api)
      spaces = found.map { NessieOption($0.id, $0.name, detail: $0.projectName.isEmpty ? nil : $0.projectName) }
      if found.count == 1 { space = found.first?.id }
    } catch { if !Task.isCancelled { failure = docsText("attach.foldersFailed") } }
  }

  private func readFolders() async {
    folder = ""
    folders = []
    foldersFailure = nil
    guard let space else { return }
    do {
      let found = try await DocsAPI.pages(api, spaceID: space)
      guard !Task.isCancelled else { return }
      folders = found.filter { $0.kind == "folder" }.map { NessieOption($0.id, $0.title) }
    } catch { if !Task.isCancelled { foldersFailure = docsText("attach.foldersFailed") } }
  }

  @MainActor private func save(_: Bool) async throws -> MailBridgeResult {
    let chosen = space ?? ""
    let parent = folder ?? ""
    let target = [api.userID, api.teamID, attachmentID, chosen, parent].joined(separator: "|")
    let key = chatSaveKeys[target] ?? UUID().uuidString.lowercased()
    chatSaveKeys[target] = key
    let body: [String: Any] = [
      "spaceId": chosen, "parentPageId": parent.isEmpty ? NSNull() : parent as Any, "key": key,
    ]
    let saved = try await api.get(
      "/api/attachments/" + ClientsLink.segment(attachmentID) + "/save-to-docs", "POST", body)
    chatSaveKeys[target] = nil
    return MailBridgeResult(
      docsText("attach.savedToDocs"), "", action: mailText("attachments.openInDocs"), path: saved["path"].text)
  }
}
