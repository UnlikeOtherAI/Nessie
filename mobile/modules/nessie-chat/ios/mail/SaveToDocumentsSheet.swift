import SwiftUI

struct SaveToDocumentsSheet: View {
  @EnvironmentObject private var palette: ChatPalette
  @Environment(\.dismiss) private var dismiss

  let api: ChatAPI
  let accountRef: ChatPath.MailAccountRouteRef
  let threadID: String
  let folder: String?
  let messageID: String
  let attachment: MailAttachmentItem
  let isPersonalMailbox: Bool
  let onSaved: (String) -> Void

  @State private var spaces: [ChatValue] = []
  @State private var selectedSpaceID = ""
  @State private var pages: [ChatValue] = []
  @State private var selectedParentPageID = ""
  @State private var title: String
  @State private var loadingSpaces = true
  @State private var loadingPages = false
  @State private var saving = false
  @State private var confirmSharedSpace = false
  @State private var error: String?

  init(
    api: ChatAPI,
    accountRef: ChatPath.MailAccountRouteRef,
    threadID: String,
    folder: String?,
    messageID: String,
    attachment: MailAttachmentItem,
    isPersonalMailbox: Bool,
    onSaved: @escaping (String) -> Void
  ) {
    self.api = api
    self.accountRef = accountRef
    self.threadID = threadID
    self.folder = folder
    self.messageID = messageID
    self.attachment = attachment
    self.isPersonalMailbox = isPersonalMailbox
    self.onSaved = onSaved
    _title = State(initialValue: attachment.filename)
  }

  private var selectedSpace: ChatValue? {
    spaces.first { $0.id == selectedSpaceID }
  }

  private var spaceIsPersonalOnly: Bool {
    guard let space = selectedSpace else { return false }
    let vis = space["visibility"].text
    let owner = space["userId"].text
    let members = space["memberUserIds"].items.map(\.text)
    let agents = space["memberAgentIds"].items
    return vis == "private" && owner == api.userID && members.allSatisfy { $0 == api.userID } && agents.isEmpty
  }

  var body: some View {
    NavigationStack {
      Form {
        Section(L("File")) {
          TextField(L("Document title"), text: $title)
            .listRowBackground(palette.surface)
          LabeledContent(L("Attachment"), value: attachment.filename)
            .listRowBackground(palette.surface)
        }

        Section(L("Destination space")) {
          if loadingSpaces {
            ProgressView().listRowBackground(palette.surface)
          } else if spaces.isEmpty {
            Text(L("No document spaces available"))
              .foregroundStyle(palette.textMuted)
              .listRowBackground(palette.surface)
          } else {
            Picker(L("Space"), selection: $selectedSpaceID) {
              ForEach(spaces, id: \.id) { space in
                Text(space["name"].text.isEmpty ? space.label : space["name"].text)
                  .tag(space.id)
              }
            }
            .listRowBackground(palette.surface)
          }
        }

        if !selectedSpaceID.isEmpty {
          Section(L("Folder")) {
            if loadingPages {
              ProgressView().listRowBackground(palette.surface)
            } else {
              Picker(L("Parent folder"), selection: $selectedParentPageID) {
                Text(L("Top level")).tag("")
                ForEach(pages.filter { $0["kind"].text != "file" }, id: \.id) { page in
                  Text(page["title"].text.isEmpty ? page.label : page["title"].text)
                    .tag(page.id)
                }
              }
              .listRowBackground(palette.surface)
            }
          }
        }

        if isPersonalMailbox && !selectedSpaceID.isEmpty && !spaceIsPersonalOnly {
          Section {
            Label {
              Text(L("This attachment comes from an Only you mailbox. Saving it to a shared space lets its members read it."))
                .font(.caption)
                .foregroundStyle(palette.warning)
            } icon: {
              Image(systemName: "lock.open.trianglebadge.exclamationmark")
                .foregroundStyle(palette.warning)
            }
            .listRowBackground(palette.surface)
          }
        }

        if let error {
          Section {
            Text(error)
              .font(.caption)
              .foregroundStyle(palette.danger)
              .listRowBackground(palette.surface)
          }
        }
      }
      .scrollContentBackground(.hidden)
      .background(palette.groupedSurface)
      .foregroundStyle(palette.text)
      .navigationTitle(L("Save to Nessie Documents"))
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          Button(L("Cancel")) { dismiss() }
        }
        ToolbarItem(placement: .confirmationAction) {
          Button(L("Save")) { Task { await submit(confirmedSharedSpace: false) } }
            .disabled(saving || selectedSpaceID.isEmpty || title.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
        }
      }
      .task { await loadSpaces() }
      .onChange(of: selectedSpaceID) { _, nextID in
        selectedParentPageID = ""
        guard !nextID.isEmpty else { pages = []; return }
        Task { await loadPages(spaceID: nextID) }
      }
      .alert(L("Save to shared team space?"), isPresented: $confirmSharedSpace) {
        Button(L("Save to shared space")) {
          Task { await submit(confirmedSharedSpace: true) }
        }
        Button(L("Cancel"), role: .cancel) {}
      } message: {
        Text(L("This attachment is from an Only you mailbox. Confirm before copying it into a shared space."))
      }
    }
    .tint(palette.link)
    .presentationBackground { palette.groupedSurface }
  }

  private func loadSpaces() async {
    loadingSpaces = true
    defer { loadingSpaces = false }
    do {
      spaces = try await api.get("/api/v1/knowledge/spaces?includePersonal=true").items
      if selectedSpaceID.isEmpty, let first = spaces.first {
        selectedSpaceID = first.id
      }
    } catch {
      self.error = error.localizedDescription
    }
  }

  private func loadPages(spaceID: String) async {
    loadingPages = true
    defer { loadingPages = false }
    pages = (try? await api.get("/api/v1/knowledge/spaces/\(spaceID)/page-summaries").items) ?? []
  }

  private func submit(confirmedSharedSpace: Bool) async {
    guard !saving, !selectedSpaceID.isEmpty else { return }
    saving = true
    error = nil
    defer { saving = false }

    let src = encoded(accountRef.source)
    let acc = encoded(accountRef.accountID)
    let th = encoded(threadID)
    let msg = encoded(messageID)
    let path = "/api/v1/comms/mail/accounts/\(src)/\(acc)/threads/\(th)/messages/\(msg)/attachments/\(attachment.index)/save-to-docs"

    var body: [String: Any] = ["spaceId": selectedSpaceID]
    let trimmedTitle = title.trimmingCharacters(in: .whitespacesAndNewlines)
    if !trimmedTitle.isEmpty { body["title"] = String(trimmedTitle.prefix(300)) }
    if !selectedParentPageID.isEmpty { body["parentPageId"] = selectedParentPageID }
    if let folder, !folder.isEmpty { body["folder"] = folder }
    if confirmedSharedSpace { body["confirmSharedSpace"] = true }

    do {
      let res = try await api.get(path, "POST", body)
      let savedTitle = res["title"].text.isEmpty ? trimmedTitle : res["title"].text
      onSaved(savedTitle)
      dismiss()
    } catch let failure as ChatFailure where failure.status == 409 && failure.code == "CONFIRM_SHARED_SPACE_REQUIRED" {
      confirmSharedSpace = true
    } catch {
      self.error = error.localizedDescription
    }
  }

  private func encoded(_ value: String) -> String {
    value.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed.subtracting(CharacterSet(charactersIn: "/"))) ?? value
  }
}
