import NessieUI
import PhotosUI
import SwiftUI

/// `/family/lists/:id` — one list: add at the top, tick with one tap, ticked items folded below,
/// and each item's sheet. Parents rename a list and remove one of the family's own.
struct FamilyListPage: View {
  let api: ChatAPI
  let boardID: String
  let navigate: (String) -> Void
  let back: () -> Void

  @StateObject private var model = FamilyListModel()
  @State private var draft = ""
  @State private var showTicked = false
  @State private var openItem: FamilyListItem?
  @State private var renaming = false
  @State private var newName = ""
  @State private var renameError: String?
  @State private var saving = false
  @State private var confirmRemove = false
  @State private var confirmClear = false
  @State private var listError: String?
  @State private var picking = false
  @State private var photo: PhotosPickerItem?
  @State private var shooting = false
  @State private var photoState = FamilyPhotoToList.State.idle
  /// Said instead of the usual line when the camera, not the sending, was the problem.
  @State private var cameraProblem: String?

  private var loaded: FamilyListModel.Loaded? {
    if case .loaded(let value) = model.phase { return value }
    return nil
  }

  var body: some View {
    NessieScreen(surface: .grouped, onRefresh: { await model.load(api, boardID: boardID) }, content: {
      NessieLoadState(
        model.phase, skeleton: .list, retry: { Task { await model.load(api, boardID: boardID) } },
        content: { content($0) })
    })
    .navigationTitle(loaded?.list.name ?? familyText("lists.title"))
    .toolbar {
      if let loaded, loaded.viewer.parent {
        NessieBarItems {
          NessieMoreButton(items: manageItems(loaded)).accessibilityLabel(familyText("lists.manage.label"))
        }
      }
    }
    .sheet(item: $openItem) { item in
      FamilyListItemSheet(api: api, item: item.task, people: loaded?.people ?? []) { changed in
        openItem = nil
        if changed { Task { await model.changed(api) } }
      }
    }
    .nessieSheet(
      familyText("lists.name.renameTitle"), isPresented: $renaming, size: .medium,
      confirm: NessieSheetAction(familyText("lists.name.save"), disabled: saving, isLoading: saving) {
        Task { await rename() }
      }
    ) {
      NessieFormField(familyText("lists.name.label"), isRequired: true, error: renameError) {
        NessieTextField(familyText("lists.name.placeholder"), text: $newName)
      }
      .nessiePageMargin()
    }
    .nessieConfirm(
      familyText("lists.remove.title", ["list": loaded?.list.name ?? ""]), isPresented: $confirmRemove,
      message: familyText("lists.remove.body", ["list": loaded?.list.name ?? ""]),
      confirmTitle: familyText("lists.remove.confirm"), cancelTitle: familyText("lists.remove.cancel")
    ) { Task { await remove() } }
    .nessieConfirm(
      familyText("lists.clear.title"), isPresented: $confirmClear, message: clearBody,
      confirmTitle: familyText("lists.clear.confirm"), cancelTitle: familyText("lists.clear.cancel")
    ) { Task { await clear() } }
    .photosPicker(isPresented: $picking, selection: $photo, matching: .images, preferredItemEncoding: .compatible)
    .onChange(of: photo) { _, selected in
      guard let selected, let list = loaded?.list else { return }
      photo = nil
      Task {
        do {
          guard let file = try await FamilyPhotoFile(selected) else { throw URLError(.cannotDecodeContentData) }
          await sendPhoto(file, list: list)
        } catch {
          guard api.isActive else { return }
          photoState = .failed
        }
      }
    }
    .photoCamera(isPresented: $shooting) { outcome in
      if outcome == .refused { cameraProblem = familyText("native.camera.denied") }
      guard let data = outcome.data, let list = loaded?.list else { return }
      Task { await sendPhoto(.taken(data), list: list) }
    }
    .modifier(ClientsInboxLive(
      api: api, key: "family-list:\(boardID)", interval: 60,
      events: ["task.updated", "task.activity", "board.updated", "directory.updated"]
    ) { await model.load(api, boardID: boardID) })
    .task { await model.load(api, boardID: boardID) }
  }

  @ViewBuilder private func content(_ loaded: FamilyListModel.Loaded) -> some View {
    let kind = loaded.list.kind
    let open = model.open
    let ticked = model.ticked
    Text(open.isEmpty ? familyText("lists.count.none") : familyCount("lists.count.left", open.count))
      .nessieText(.label, .inkMuted)
      .nessiePageMargin()
    FamilyAddItemField(
      api: api, text: $draft, placeholder: familyText(placeholderKey(kind)), busy: model.adding,
      photo: kind == .shopping
        ? FamilyAddItemField.Photo(
          sending: photoState == .sending, pick: { picking = true }, shoot: { shooting = true })
        : nil
    ) { add() }
    if let cameraProblem {
      FamilyRefusalLine(text: cameraProblem)
    } else if photoState == .failed {
      FamilyRefusalLine(text: familyText("lists.photo.failed"))
    }
    if let refusal = model.refusal { FamilyRefusalLine(text: refusal) }
    if let listError { FamilyRefusalLine(text: listError) }
    NessieSection {
      if open.isEmpty {
        NessieEmptyState(familyText(ticked.isEmpty ? emptyKey(kind) : "lists.empty.allTicked"), icon: .checkCircle)
      } else {
        ForEach(open) { row($0, people: loaded.people) }
      }
    }
    if !ticked.isEmpty {
      NessieSectionHeader(
        familyText(kind == .shopping ? "lists.ticked.got" : "lists.ticked.done", ["n": String(ticked.count)]),
        isExpanded: $showTicked
      ) {
        NessieLink(familyText("lists.ticked.clear")) { confirmClear = true }
      }
      if showTicked {
        NessieSection { ForEach(ticked) { row($0, people: loaded.people) } }
      }
    }
  }

  private func row(_ item: FamilyListItem, people: [FamilyPerson]) -> some View {
    FamilyListItemRow(
      item: item, person: people.first { $0.id == item.task["assigneeUserId"].text },
      onToggle: { model.toggle(item, api: api) }, onOpen: { openItem = item })
  }

  private func placeholderKey(_ kind: FamilyList.Kind) -> String {
    switch kind {
    case .shopping: return "lists.add.placeholderShopping"
    case .toDo: return "lists.add.placeholderToDo"
    case .other: return "lists.add.placeholder"
    }
  }

  private func emptyKey(_ kind: FamilyList.Kind) -> String {
    switch kind {
    case .shopping: return "lists.empty.shopping"
    case .toDo: return "lists.empty.toDo"
    case .other: return "lists.empty.other"
    }
  }

  private var clearBody: String {
    familyCount(
      loaded?.list.kind == .shopping ? "lists.clear.bodyGot" : "lists.clear.bodyDone", model.ticked.count)
  }

  /// Only a parent renames or removes a list, and Shopping and To do are never removed here.
  private func manageItems(_ loaded: FamilyListModel.Loaded) -> [NessieMenuItem] {
    var items = [
      NessieMenuItem(familyText("lists.manage.rename"), icon: .pencil) {
        newName = loaded.list.name
        renameError = nil
        renaming = true
      }
    ]
    if loaded.list.kind == .other {
      items.append(NessieMenuItem(familyText("lists.manage.remove"), icon: .trash, destructive: true) {
        confirmRemove = true
      })
    }
    return items
  }

  private func add() {
    let title = draft.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !title.isEmpty else { return }
    draft = ""
    Task { await model.add(title, api: api) }
  }

  @MainActor private func rename() async {
    let name = newName.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !name.isEmpty else {
      renameError = familyText("lists.name.required")
      return
    }
    saving = true
    defer { saving = false }
    if await model.rename(name, api: api) {
      renaming = false
    } else {
      renameError = familyText("lists.name.renameFailed")
    }
  }

  @MainActor private func remove() async {
    let name = loaded?.list.name ?? ""
    if await model.remove(api) {
      back()
    } else {
      listError = familyText("lists.remove.failed", ["list": name])
    }
  }

  @MainActor private func clear() async {
    listError = nil
    if await model.clearTicked(api) {
      showTicked = false
    } else {
      listError = familyText("lists.clear.failed")
    }
  }

  @MainActor private func sendPhoto(_ file: FamilyPhotoFile, list: FamilyList) async {
    cameraProblem = nil
    photoState = .sending
    let channel = await FamilyPhotoToList.send(file, list: list, api: api)
    guard api.isActive else { return }
    photoState = channel == nil ? .failed : .idle
    if let channel { navigate(FamilyRoute.conversation(channel)) }
  }
}

/// Add at the top of a list: one field, Return or the button adds, and the field stays ready
/// for the next item. Shopping also takes a photo of what is running out.
struct FamilyAddItemField: View {
  struct Photo {
    let sending: Bool
    /// The photo library.
    let pick: () -> Void
    /// The camera, when the device has one.
    let shoot: (() -> Void)?
  }

  @Binding private var text: String
  private let placeholder: String
  private let busy: Bool
  private let photo: Photo?
  private let add: () -> Void
  @State private var dictation: ChatDictation
  @Environment(\.scenePhase) private var scenePhase

  init(api: ChatAPI, text: Binding<String>, placeholder: String, busy: Bool, photo: Photo?, add: @escaping () -> Void) {
    _text = text
    self.placeholder = placeholder
    self.busy = busy
    self.photo = photo
    self.add = add
    _dictation = State(initialValue: ChatDictation(api: api))
  }

  var body: some View {
    NessieRowLayout {
      NessieIcon(.plus, role: .inkSubtle)
    } content: {
      NessieTextField(placeholder, text: $text)
        .submitLabel(.done)
        .onSubmit(add)
        .accessibilityLabel(familyText("lists.add.label"))
    } trailing: {
      HStack(spacing: NessieSpace.s4) {
        ChatDictationButton(dictation: dictation) { words in text = String(chatDictatedText(text, words).prefix(500)) }
        NessieIconButton(.arrowUp, label: familyText("lists.add.label"), variant: .filled, size: .compact, action: add)
          .disabled(busy || text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
      }
    }
    .chatDictationLifetime(dictation, phase: scenePhase)
    ChatDictationNotice(dictation: dictation)
    if let photo {
      // The library, and the camera when the device has one: the two ways the web's one file control offers.
      NessieButtonRow {
        NessieButton(
          familyText(photo.sending ? "lists.photo.sending" : "lists.photo.button"), icon: .image,
          variant: .plain, size: .compact, isLoading: photo.sending, action: photo.pick
        )
        if let shoot = photo.shoot, PhotoCamera.available {
          NessieButton(
            familyText("native.camera.take"), icon: .camera, variant: .plain, size: .compact, action: shoot
          )
        }
      }
      .disabled(photo.sending)
      .nessiePageMargin()
    }
  }
}

/// One item: the tick is its own target, and the rest of the row opens the item.
struct FamilyListItemRow: View {
  let item: FamilyListItem
  let person: FamilyPerson?
  let onToggle: () -> Void
  let onOpen: () -> Void

  var body: some View {
    let title = item.title.isEmpty ? familyText("lists.untitled") : item.title
    let day = FamilyLists.dayLine(item.task, now: Date())
    // A ticked item keeps its day, quietly said, as on the web; only an open one says it is late.
    let dayRole: NessieColorRole = !item.ticked && day?.overdue == true ? .dangerText : .inkMuted
    let hasPhoto = item.task["attachmentCount"].count >= 1
    NessieRowLayout {
      Button(action: onToggle) { NessieSelectionMark(.multiple, isOn: item.ticked) }
        .buttonStyle(.plain)
        .frame(minWidth: NessieSize.touchTarget, minHeight: NessieSize.touchTarget)
        .accessibilityLabel(familyText(item.ticked ? "lists.item.untick" : "lists.item.tick", ["title": title]))
    } content: {
      Button(action: onOpen) {
        VStack(alignment: .leading, spacing: NessieSpace.s2) {
          Text(title).nessieText(.body, item.ticked ? .inkSubtle : .ink).strikethrough(item.ticked)
          if day != nil || hasPhoto {
            HStack(spacing: NessieSpace.s8) {
              if let day { Text(day.text).nessieText(.footnote, dayRole) }
              if hasPhoto {
                NessieIcon(.image, size: .sm, role: .inkMuted, label: familyText("lists.item.hasPhoto"))
              }
            }
          }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .contentShape(Rectangle())
      }
      .buttonStyle(.plain)
      .accessibilityLabel(familyText("lists.item.open", ["title": title]))
    } trailing: {
      if let person {
        HStack(spacing: NessieSpace.s4) {
          FamilyColourDots(colours: [person.colour])
          NessieAvatar(name: person.name, size: .sm)
            .accessibilityLabel(familyText("lists.item.for", ["name": person.name]))
        }
      }
    }
  }
}
