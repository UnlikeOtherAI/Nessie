import NessieUI
import PhotosUI
import SwiftUI
import UniformTypeIdentifiers

/// An item's small sheet: its name, who it is for, a day and optional time, a note and photos,
/// through the ticket writers the work dialog uses (`PATCH /api/v1/tasks/:id`, `/assign`, the
/// one upload door). Remove asks first and archives the item, as a work ticket is put away.
struct FamilyListItemSheet: View {
  let api: ChatAPI
  let item: ChatValue
  let people: [FamilyPerson]
  /// Called once, with whether the list changed.
  let onClose: (Bool) -> Void

  @State private var title: String
  @State private var who: String
  @State private var hasDay: Bool
  @State private var day: Date
  @State private var hasTime: Bool
  @State private var time: Date
  @State private var note: String
  @State private var error: String?
  @State private var saving = false
  @State private var confirmRemove = false
  @State private var photos: [ChatValue] = []
  @State private var picking = false
  @State private var picked: PhotosPickerItem?
  @State private var shooting = false
  @State private var uploading = false
  @State private var changed = false

  init(api: ChatAPI, item: ChatValue, people: [FamilyPerson], onClose: @escaping (Bool) -> Void) {
    self.api = api
    self.item = item
    self.people = people
    self.onClose = onClose
    let due = FamilyDay.instant(item["dueDate"].text)
    _title = State(initialValue: item["title"].text)
    _who = State(initialValue: item["assigneeUserId"].text)
    _hasDay = State(initialValue: due != nil)
    _day = State(initialValue: due ?? Date())
    _hasTime = State(initialValue: due.map { !FamilyDay.isMidnight($0) } ?? false)
    _time = State(initialValue: due ?? Date())
    _note = State(initialValue: item["detail"].text)
  }

  var body: some View {
    NessieSheetScaffold(
      familyText("lists.sheet.title"),
      confirm: NessieSheetAction(
        familyText("lists.sheet.save"), disabled: saving || uploading, isLoading: saving
      ) { Task { await save() } },
      onClose: { onClose(changed) },
      content: { fields }
    )
    .nessieConfirm(
      familyText("lists.sheet.removeTitle"), isPresented: $confirmRemove,
      message: familyText("lists.sheet.removeBody", ["title": shownTitle]),
      confirmTitle: familyText("lists.sheet.removeConfirm"), cancelTitle: familyText("lists.sheet.keep")
    ) { Task { await remove() } }
    .photosPicker(isPresented: $picking, selection: $picked, matching: .images, preferredItemEncoding: .compatible)
    .onChange(of: picked) { _, selected in
      guard let selected else { return }
      picked = nil
      Task { await addPicked(selected) }
    }
    .photoCamera(isPresented: $shooting) { outcome in
      if outcome == .refused { error = familyText("native.camera.denied") }
      guard let data = outcome.data else { return }
      Task { await addPhoto(.taken(data)) }
    }
    .task { await loadPhotos() }
  }

  /// The item's fields, top to bottom.
  @ViewBuilder private var fields: some View {
    NessieFormField(familyText("lists.sheet.name"), isRequired: true, error: error) {
      NessieTextField(familyText("lists.sheet.name"), text: $title)
    }
    .nessiePageMargin()
    NessieFormField(familyText("lists.sheet.who")) {
      NessieSelect(familyText("lists.sheet.nobody"), selection: $who, options: whoOptions)
    }
    .nessiePageMargin()
    NessieSection(footer: familyText("lists.sheet.dayHelp")) {
      NessieSwitchRow(familyText("lists.sheet.day"), icon: .calendar, isOn: $hasDay)
      if hasDay {
        NessieDateField(familyText("lists.sheet.day"), selection: $day, mode: .date)
          .padding(.horizontal, NessieSpace.s16)
        NessieSwitchRow(familyText("lists.sheet.time"), icon: .clock, isOn: $hasTime)
        if hasTime {
          NessieDateField(familyText("lists.sheet.time"), selection: $time, mode: .time)
            .padding(.horizontal, NessieSpace.s16)
        }
      }
    }
    NessieFormField(familyText("lists.sheet.note")) {
      NessieTextArea(familyText("lists.sheet.note"), text: $note, minLines: 2, maxLines: 6)
    }
    .nessiePageMargin()
    photoRows
    NessieButton(
      familyText("lists.sheet.remove"), icon: .trash, variant: .plain, destructive: true, fullWidth: true
    ) { confirmRemove = true }
    .disabled(saving)
    .nessiePageMargin()
  }

  private var shownTitle: String { item["title"].text.isEmpty ? familyText("lists.untitled") : item["title"].text }

  private var whoOptions: [NessieOption<String>] {
    [NessieOption("", familyText("lists.sheet.nobody"))]
      + people.map { NessieOption($0.id, $0.isSelf ? familyText("lists.sheet.you") : $0.name) }
  }

  @ViewBuilder private var photoRows: some View {
    if !photos.isEmpty {
      ScrollView(.horizontal, showsIndicators: false) {
        HStack(spacing: NessieSpace.s8) {
          ForEach(photos, id: \.id) { FamilyPhotoThumb(api: api, attachment: $0) }
        }
        .nessiePageMargin()
      }
    }
    // The library, and the camera when the device has one: the two ways the web's one file control offers.
    NessieButtonRow {
      NessieButton(
        familyText(uploading ? "lists.sheet.photoAdding"
          : photos.isEmpty ? "lists.sheet.photoAdd" : "lists.sheet.photoAnother"),
        icon: .image, variant: .secondary, isLoading: uploading
      ) { picking = true }
      if PhotoCamera.available {
        NessieButton(familyText("native.camera.take"), icon: .camera, variant: .secondary) { shooting = true }
      }
    }
    .disabled(uploading)
    .nessiePageMargin()
  }

  private var taskPath: String { "/api/v1/tasks/" + ClientsLink.segment(item.id) }

  /// The instant the fields name: local midnight for a day with no time.
  private var due: Date? {
    guard hasDay else { return nil }
    return hasTime ? FamilyDay.joining(day: day, time: time) : FamilyDay.startOfDay(day)
  }

  @MainActor private func save() async {
    let name = title.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !name.isEmpty else {
      error = familyText("lists.sheet.nameRequired")
      return
    }
    var fields: [String: Any] = [:]
    if name != item["title"].text { fields["title"] = name }
    let detail = note.trimmingCharacters(in: .whitespacesAndNewlines)
    if detail != item["detail"].text { fields["detail"] = familyOrNull(detail) }
    if due != FamilyDay.instant(item["dueDate"].text) {
      fields["dueDate"] = familyOrNull(due.map { FamilyDay.iso($0) } ?? "")
    }
    error = nil
    saving = true
    defer { saving = false }
    do {
      if !fields.isEmpty { try await api.get(taskPath, "PATCH", fields) }
      if who != item["assigneeUserId"].text {
        try await api.get(
          taskPath + "/assign", "POST",
          ["assigneeUserId": familyOrNull(who), "assigneeAgentId": NSNull()])
      }
      guard api.isActive else { return }
      onClose(true)
    } catch {
      guard api.isActive else { return }
      self.error = familyText("lists.sheet.saveFailed")
    }
  }

  @MainActor private func remove() async {
    saving = true
    defer { saving = false }
    do {
      try await api.get(taskPath, "PATCH", ["archivedAt": FamilyDay.iso(Date())])
      guard api.isActive else { return }
      onClose(true)
    } catch {
      guard api.isActive else { return }
      self.error = familyText("lists.sheet.removeFailed")
    }
  }

  @MainActor private func loadPhotos() async {
    guard let list = try? await api.get(taskPath + "/attachments"), api.isActive else { return }
    photos = list["attachments"].items.filter { !$0["removed"].yes && $0["mime"].text.hasPrefix("image/") }
  }

  @MainActor private func addPicked(_ selected: PhotosPickerItem) async {
    do {
      guard let file = try await FamilyPhotoFile(selected) else { throw URLError(.cannotDecodeContentData) }
      await addPhoto(file)
    } catch {
      guard api.isActive else { return }
      self.error = familyText("lists.sheet.photoFailed")
    }
  }

  @MainActor private func addPhoto(_ file: FamilyPhotoFile) async {
    uploading = true
    error = nil
    defer { uploading = false }
    do {
      let saved = try await api.upload(file.bytes, name: file.name, mime: file.mime)
      try await api.get(taskPath + "/attachments", "POST", ["attachmentIds": [saved.id]])
      changed = true
      await loadPhotos()
    } catch {
      guard api.isActive else { return }
      self.error = familyText("lists.sheet.photoFailed")
    }
  }
}

/// A text the server takes, or JSON null for none.
func familyOrNull(_ text: String) -> Any {
  if text.isEmpty { return NSNull() }
  return text
}

/// A picked photo as the one upload door takes it.
struct FamilyPhotoFile {
  let bytes: Data
  let name: String
  let mime: String
}

extension FamilyPhotoFile {
  init?(_ item: PhotosPickerItem) async throws {
    guard let bytes = try await item.loadTransferable(type: Data.self) else { return nil }
    let type = item.supportedContentTypes.first { $0.conforms(to: .image) }
    self.init(
      bytes: bytes, name: "photo." + (type?.preferredFilenameExtension ?? "jpg"),
      mime: type?.preferredMIMEType ?? "image/jpeg")
  }

  /// A photo the camera just took.
  static func taken(_ bytes: Data) -> FamilyPhotoFile {
    FamilyPhotoFile(bytes: bytes, name: "photo.jpg", mime: "image/jpeg")
  }
}

/// One photo of an item, read with the person's own access.
struct FamilyPhotoThumb: View {
  let api: ChatAPI
  let attachment: ChatValue
  @State private var image: UIImage?

  var body: some View {
    Group {
      if let image {
        Image(uiImage: image).resizable().scaledToFill()
      } else {
        NessieIcon(.fileImage, size: .lg, role: .inkSubtle)
      }
    }
    .frame(width: NessieSize.avatarXxl, height: NessieSize.avatarXxl)
    .clipShape(RoundedRectangle(cornerRadius: NessieRadius.md))
    .accessibilityLabel(attachment["filename"].text)
    .task {
      let thumbnail = attachment["thumbnailPath"].text
      let path = thumbnail.isEmpty ? attachment["downloadPath"].text : thumbnail
      guard path.hasPrefix("/"), let bytes = try? await api.bytes(path) else { return }
      image = UIImage(data: bytes)
    }
  }
}

/// A photo of the fridge or a recipe, sent to whoever reads it for the Shopping list: the
/// family's hired meals-and-shopping helper when there is one, otherwise the person's own
/// assistant, which holds the list tools already. The chat it lands in opens next.
enum FamilyPhotoToList {
  enum State { case idle, sending, failed }

  /// The Nessie recruit whose job is the family's meals and shopping (`NessieRecruitKey`).
  private static let listsHelper = "basil"

  /// Returns the chat the photo was sent to, or nil when it was not sent.
  static func send(_ file: FamilyPhotoFile, list: FamilyList, api: ChatAPI) async -> String? {
    do {
      async let upload = api.upload(file.bytes, name: file.name, mime: file.mime)
      let channel = try await conversation(api)
      let saved = try await upload
      let thread = channel["defaultThreadId"].text
      guard !thread.isEmpty, !channel.id.isEmpty, !saved.id.isEmpty else { return nil }
      try await api.get(
        "/api/v1/messaging/threads/" + ClientsLink.segment(thread) + "/messages", "POST",
        ["content": familyText("lists.photo.line", ["list": list.name]), "attachmentIds": [saved.id]])
      return channel.id
    } catch {
      return nil
    }
  }

  private static func conversation(_ api: ChatAPI) async throws -> ChatValue {
    let recruits = (try? await api.get("/api/v1/agents/recruits"))?["recruits"].items ?? []
    let hired = recruits.first { $0["key"].text == listsHelper }?["hiredAgentId"].text ?? ""
    if !hired.isEmpty {
      return try await api.get(
        "/api/v1/messaging/channels/conversations", "POST", ["agentIds": [hired], "userIds": [String]()])
    }
    return try await FamilyHelpers.assistantChat(api)
  }
}
