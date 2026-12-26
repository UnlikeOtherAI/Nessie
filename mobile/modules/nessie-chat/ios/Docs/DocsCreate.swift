import NessieUI
import SwiftUI
import UniformTypeIdentifiers

/// What can be added to a folder: a document, a spreadsheet, a website, a wireframe, a folder, or files from this
/// device.
struct DocsCreate: ViewModifier {
  let api: ChatAPI
  let owner: DocsOwner
  let listing: DocsListing?
  let folder: DocsPage?
  @ObservedObject var queue: DocsUploadQueue
  let navigate: (String) -> Void
  /// What the screen adds to the same menu.
  var extra: [NessieMenuItem] = []
  let changed: () -> Void

  @State private var naming: Kind?
  @State private var designing: DocsDesignKind?
  @State private var name = ""
  @State private var saving = false
  @State private var picking = false
  /// The picker is choosing a spreadsheet to build from, not files to keep as they are.
  @State private var importing = false
  @State private var toast: NessieToast?
  @State private var tables = false
  @State private var imported: DocsSheetImported?

  private enum Kind: String {
    case document, folder, spreadsheet

    var heading: String {
      switch self {
      case .document: return docsText("action.newDocument")
      case .folder: return docsText("action.newFolder")
      case .spreadsheet: return docsText("ticket.newSpreadsheet")
      }
    }

    var field: String {
      switch self {
      case .document: return docsText("field.title")
      case .folder: return docsText("field.folderName")
      case .spreadsheet: return docsText("ticket.spreadsheetTitle")
      }
    }

    var hint: String {
      docsText(self == .spreadsheet ? "ticket.spreadsheetTitlePlaceholder" : "field.titlePlaceholder")
    }
  }

  private var target: DocsListing? { listing.flatMap { $0.writable ? $0 : nil } }

  func body(content: Content) -> some View {
    content
      .nessieFloating {
        if target != nil {
          NessieFAB(.plus, label: docsText("action.newDocument")) { ask(.document) }
        }
      }
      .background {
        DocsShortcut(
          title: docsText("action.newFolder"), key: "n", modifiers: .shift,
          action: target == nil ? nil : { ask(.folder) })
      }
      .toolbar {
        NessieBarItems {
          if target != nil || !extra.isEmpty {
            NessieMoreButton(items: additions + extra)
          }
        }
      }
      .fileImporter(
        isPresented: $picking, allowedContentTypes: importing ? Self.sheetTypes : [.item],
        allowsMultipleSelection: !importing
      ) { result in
        if importing { Task { await importSheet(result) } } else { upload(result) }
      }
      .nessieSheet(
        (naming ?? .document).heading, isPresented: asking, size: .medium,
        confirm: NessieSheetAction(
          docsText("action.create"),
          disabled: name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || saving, isLoading: saving
        ) { Task { await create() } }
      ) {
        NessieFormField((naming ?? .document).field, isRequired: true) {
          NessieTextField((naming ?? .document).hint, text: $name)
        }
        .nessiePageMargin()
      }
      .modifier(DocsDesignCreate(
        api: api, kind: $designing, place: designPlace.map { place in { place } }, created: open))
      .nessieToast($toast)
      .modifier(DocsSheetImportResult(api: api, imported: shownImport, open: navigate))
      .task { tables = await DocsAPI.tablesEnabled(api) }
  }

  /// The spreadsheet being told about: the one just imported, or the oldest an upload built.
  private var shownImport: Binding<DocsSheetImported?> {
    Binding(
      get: { imported ?? queue.imports.first.flatMap { spreadsheet($0) } },
      set: { value in
        guard value == nil else { return }
        if imported != nil { imported = nil } else { queue.dismissImport() }
      })
  }

  private func spreadsheet(_ made: ChatValue) -> DocsSheetImported? {
    guard let target else { return nil }
    return DocsSheetImported(made) { owner.address(spaceID: target.spaceID, chain: target.chain(to: folder) + [$0]) }
  }

  private var additions: [NessieMenuItem] {
    guard let target else { return [] }
    var items = [
      NessieMenuItem(docsText("action.newFolder"), icon: .folderPlus) { ask(.folder) },
      NessieMenuItem(docsText("ticket.newSpreadsheet"), icon: .fileSpreadsheet) { ask(.spreadsheet) },
      NessieMenuItem(docsText("action.importSpreadsheet"), icon: .fileSpreadsheet) {
        importing = true
        picking = true
      },
      NessieMenuItem(docsText("design.website.title"), icon: .globe) { designing = .website },
      NessieMenuItem(docsText("wireframe.new"), icon: .shapes) { designing = .wireframe },
      NessieMenuItem(docsText("action.uploadFiles"), icon: .upload) {
        importing = false
        picking = true
      }
    ]
    if tables {
      let project = owner.projectID ?? target.tableProjectID
      items.insert(NessieMenuItem(docsText("action.newTable"), icon: .database) {
        navigate(DocsAPI.newTableAddress(projectID: project))
      }, at: 2)
    }
    return items
  }

  private var designPlace: DocsDesignPlace? {
    target.map { listing in
      let beside = listing.pages.filter { $0.parentID == folder?.id }.map(\.title)
      return DocsDesignPlace(spaceID: listing.spaceID, parentID: folder?.id, taken: Set(beside))
    }
  }

  /// The person arrives at the page as the designer begins. One it was not asked for stays in the folder, with the
  /// reason.
  private func open(_ design: DocsStartedDesign) {
    changed()
    guard design.asked else {
      toast = NessieToast(docsText("design.notAsked"))
      return
    }
    guard let target else { return }
    navigate(owner.address(spaceID: target.spaceID, chain: target.chain(to: folder) + [design.pageID]))
  }

  private var asking: Binding<Bool> {
    Binding(get: { naming != nil }, set: { if !$0 { naming = nil } })
  }

  private func ask(_ kind: Kind) {
    name = ""
    naming = kind
  }

  private static let sheetTypes = DocsFileKind.spreadsheetEndings.compactMap { UTType(filenameExtension: $0) }

  /// Builds a spreadsheet from a file, and says what the file held that it cannot.
  @MainActor private func importSheet(_ result: Result<[URL], Error>) async {
    guard let target else { return }
    do {
      guard let source = try result.get().first else { return }
      let file = try DocsPickedFile(copying: source)
      defer { file.discard() }
      let made = try await DocsAPI.importSpreadsheet(api, spaceID: target.spaceID, parentID: folder?.id, file: file)
      changed()
      imported = spreadsheet(made)
    } catch {
      toast = NessieToast((error as? ChatFailure)?.message ?? docsText("error.spreadsheetImport"))
    }
  }

  private func upload(_ result: Result<[URL], Error>) {
    guard let target else { return }
    do {
      try queue.add(result.get(), api: api, spaceID: target.spaceID, parentID: folder?.id)
    } catch {
      toast = NessieToast((error as? ChatFailure)?.message ?? docsText("upload.failed"))
    }
  }

  /// A new document starts empty and opens where it can be written.
  @MainActor private func create() async {
    let title = name.trimmingCharacters(in: .whitespacesAndNewlines)
    guard let target, let naming, !title.isEmpty, !saving else { return }
    saving = true
    defer { saving = false }
    do {
      let created = try await DocsAPI.createPage(
        api, spaceID: target.spaceID, parentID: folder?.id, kind: naming.rawValue, title: title)
      self.naming = nil
      changed()
      if naming != .folder {
        navigate(owner.address(spaceID: target.spaceID, chain: target.chain(to: folder) + [created.id]))
      }
    } catch {
      toast = NessieToast((error as? ChatFailure)?.message ?? docsText("error.actionFailed"))
    }
  }
}
