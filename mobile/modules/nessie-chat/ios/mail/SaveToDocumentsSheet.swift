import NessieUI
import SwiftUI

/// Saves one file of an email into Nessie Documents: its space, a folder there, and the name it gets.
struct SaveToDocumentsSheet: View {
  let source: MailBridgeSource
  let messageID: String
  let attachment: MailAttachmentItem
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
  @State private var title: String

  init(
    source: MailBridgeSource, messageID: String, attachment: MailAttachmentItem,
    made: @escaping (MailBridgeResult) -> Void
  ) {
    self.source = source
    self.messageID = messageID
    self.attachment = attachment
    self.made = made
    _title = State(initialValue: attachment.filename)
  }

  private var words: MailBridgeWords {
    MailBridgeWords(
      title: mailText("attachments.saveToDocs"), submit: L("Save"),
      confirmCode: "CONFIRM_SHARED_SPACE_REQUIRED",
      confirmTitle: mailText("attachments.confirmSharedSpaceTitle"),
      confirmBody: mailText("attachments.confirmSharedSpaceBody"),
      confirmAction: mailText("attachments.confirmSharedSpaceAction"),
      failure: mailText("attachments.saveToDocsFailed"))
  }

  var body: some View {
    MailBridgeForm(words: words, ready: space != nil, send: save, made: made) {
      MailBridgeChoice(
        label: mailText("attachments.selectSpace"), selection: $space, options: spaces, failure: failure,
        empty: L("No spaces you can write to.")
      ) { attempt += 1 }
      if space != nil {
        MailBridgeChoice(
          label: mailText("attachments.selectDestination"), selection: $folder,
          options: [NessieOption("", mailText("documentPicker.spaceRoot"))] + folders, failure: foldersFailure,
          empty: ""
        ) { folderAttempt += 1 }
      }
      NessieFormField(mailText("attachments.documentTitle")) {
        NessieTextField(mailText("attachments.documentTitle"), text: $title)
      }
      .nessiePageMargin()
    }
    .task(id: attempt) { await readSpaces() }
    .task(id: [space ?? "", String(folderAttempt)]) { await readFolders() }
  }

  private func readSpaces() async {
    failure = nil
    do {
      let found = try await DocsAPI.destinations(source.api)
      spaces = found.map { NessieOption($0.id, $0.name, detail: $0.projectName.isEmpty ? nil : $0.projectName) }
      if found.count == 1 { space = found.first?.id }
    } catch { if !Task.isCancelled { failure = mailText("documentPicker.loadError") } }
  }

  private func readFolders() async {
    folder = ""
    folders = []
    foldersFailure = nil
    guard let space else { return }
    do {
      let found = try await DocsAPI.pages(source.api, spaceID: space)
      guard !Task.isCancelled else { return }
      folders = found.filter { $0.kind == "folder" }.map { NessieOption($0.id, $0.title) }
    } catch { if !Task.isCancelled { foldersFailure = mailText("documentPicker.loadError") } }
  }

  private func save(_ confirmed: Bool) async throws -> MailBridgeResult {
    let chosen = space ?? ""
    var fields: [String: Any] = ["spaceId": chosen]
    let name = title.trimmingCharacters(in: .whitespacesAndNewlines)
    if !name.isEmpty { fields["title"] = String(name.prefix(300)) }
    if let folder, !folder.isEmpty { fields["parentPageId"] = folder }
    if confirmed { fields["confirmSharedSpace"] = true }
    let document = try await source.post(
      "messages/" + ChatPath.encodedRouteSegment(messageID) + "/attachments/\(attachment.index)/save-to-docs", fields)
    let place = document["spaceId"].text.isEmpty ? chosen : document["spaceId"].text
    return MailBridgeResult(
      mailText("attachments.savedToDocsTitle"), document["title"].text.isEmpty ? name : document["title"].text,
      action: mailText("attachments.openInDocs"), path: "/knowledge-base/spaces/" + ChatPath.encodedRouteSegment(place))
  }
}
