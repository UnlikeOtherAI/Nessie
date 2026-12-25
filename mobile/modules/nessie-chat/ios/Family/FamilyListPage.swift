import NessieFamilyUI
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
  @State private var photoState = FamilyPhotoToList.State.idle

  private var loaded: FamilyListModel.Loaded? {
    if case .loaded(let value) = model.phase { return value }
    return nil
  }

  var body: some View {
    FamilyScreen(
      loaded?.list.name ?? familyText("lists.title"), spacing: FamSpace.pad,
      onRefresh: { await model.load(api, boardID: boardID) },
      actions: {
        if let loaded, loaded.viewer.parent {
          NessieMoreButton(items: manageItems(loaded)).accessibilityLabel(familyText("lists.manage.label"))
        }
      },
      content: {
        FamilyLoad(phase: model.phase, rows: 6, retry: { Task { await model.load(api, boardID: boardID) } }, content: {
          content($0)
        })
        .nessiePageMargin()
      })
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
      Task { await sendPhoto(selected, list: list) }
    }
    .modifier(ClientsInboxLive(
      api: api, key: "family-list:\(boardID)", interval: 60,
      events: ["task.updated", "task.activity", "board.updated", "directory.updated"]
    ) { await model.load(api, boardID: boardID) })
    .task { await model.load(api, boardID: boardID) }
  }

  private var refusals: [String] {
    [photoState == .failed ? familyText("lists.photo.failed") : nil, model.refusal, listError].compactMap { $0 }
  }

  @ViewBuilder private func content(_ loaded: FamilyListModel.Loaded) -> some View {
    let kind = loaded.list.kind
    let open = model.open
    let ticked = model.ticked
    FamilyAddItemField(
      text: $draft, placeholder: familyText(placeholderKey(kind)), busy: model.adding,
      photo: kind == .shopping ? FamilyAddItemField.Photo(sending: photoState == .sending) { picking = true } : nil
    ) { add() }
    ForEach(refusals, id: \.self) { FamilyRefusal($0) }
    if open.isEmpty {
      FamEmpty(familyText(ticked.isEmpty ? emptyKey(kind) : "lists.empty.allTicked"), icon: .checkCircle)
    } else {
      FamRows { ForEach(open) { row($0, people: loaded.people) } }
    }
    if !ticked.isEmpty {
      FamSection(
        familyText(kind == .shopping ? "lists.ticked.got" : "lists.ticked.done", ["n": String(ticked.count)]),
        trailing: { FamLink(familyText("lists.ticked.clear")) { confirmClear = true } },
        content: { FamRows { ForEach(ticked) { row($0, people: loaded.people) } } })
      .padding(.top, FamSpace.inner)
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
    if !(await model.clearTicked(api)) { listError = familyText("lists.clear.failed") }
  }

  @MainActor private func sendPhoto(_ selected: PhotosPickerItem, list: FamilyList) async {
    photoState = .sending
    var channel: String?
    if let file = try? await FamilyPhotoFile(selected) {
      channel = await FamilyPhotoToList.send(file, list: list, api: api)
    }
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
    let pick: () -> Void
  }

  @Binding var text: String
  let placeholder: String
  let busy: Bool
  let photo: Photo?
  let add: () -> Void

  var body: some View {
    FamField(placeholder, text: $text, label: familyText("lists.add.label"), icon: .plus, onSubmit: add) {
      if let photo {
        if photo.sending {
          ProgressView().frame(minWidth: 44, minHeight: 44).accessibilityLabel(familyText("lists.photo.sending"))
        } else {
          FamRoundButton(.camera, label: familyText("lists.photo.button"), action: photo.pick)
        }
      }
      if !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
        FamRoundButton(.arrowUp, label: familyText("lists.add.label"), tone: .action, action: add).disabled(busy)
      }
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
    FamTickRow(
      title, note: day?.text, isLate: day?.overdue ?? false, isDone: item.ticked,
      tickLabel: familyText(item.ticked ? "lists.item.untick" : "lists.item.tick", ["title": title]),
      openLabel: familyText("lists.item.open", ["title": title]), onToggle: onToggle, onOpen: onOpen
    ) {
      if let person {
        FamDisc(person.disc).accessibilityLabel(familyText("lists.item.for", ["name": person.name]))
      }
    }
  }
}
