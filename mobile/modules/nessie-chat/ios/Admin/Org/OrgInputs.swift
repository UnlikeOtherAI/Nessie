import NessieUI
import PhotosUI
import SwiftUI
import UniformTypeIdentifiers

/// One of a long list, chosen in a searchable sheet.
struct OrgPickRow: View {
  let label: String
  let value: String
  /// What the row says while nothing in `options` is chosen.
  var empty: String?
  let options: [NessieOption<String>]
  var busy = false
  let choose: (String) -> Void
  @State private var picking = false

  var body: some View {
    NessieListRow(
      label, subtitle: options.first { $0.value == value }?.title ?? empty ?? value,
      accessory: .chevron, subtitleLines: 2
    ) { if !busy { picking = true } }
    .disabled(busy)
    .nessieSelectSheet(
      label, isPresented: $picking, options: options,
      selection: Binding(get: { value }, set: { if let next = $0, next != value { choose(next) } }),
      emptyTitle: adminText("common.noMatches")
    )
  }
}

/// Any number of a long list, chosen in a searchable sheet.
struct OrgPickManyRow: View {
  let label: String
  @Binding var values: Set<String>
  let options: [NessieOption<String>]
  var empty: String?
  @State private var picking = false

  var body: some View {
    let names = options.filter { values.contains($0.value) }.map(\.title)
    NessieListRow(
      label, subtitle: names.isEmpty ? empty : names.joined(separator: ", "), accessory: .chevron, subtitleLines: 4
    ) { picking = true }
    .nessieSelectSheet(
      label, isPresented: $picking, options: options, selection: $values, emptyTitle: adminText("common.noMatches")
    )
  }
}

/// How a setting that saves at once is doing, at the page margin.
struct OrgSaved: View {
  @ObservedObject var action: OrgAction

  var body: some View {
    if let error = action.error {
      NessieNotice(error, tone: .danger) {
        NessieButton(adminText("common.autosave.retry"), variant: .plain, size: .compact) { action.retry() }
      }
      .nessiePageMargin()
    } else if action.state != .idle {
      NessieSaveStatus(action.state).nessiePageMargin()
    }
  }
}

/// Chooses one file and hands over its bytes.
struct OrgFileButton: View {
  let title: String
  let types: [UTType]
  let limit: Int
  var busy = false
  let refused: () -> Void
  let chosen: (_ data: Data, _ name: String, _ mime: String) -> Void
  @State private var picking = false
  @State private var reading = false

  var body: some View {
    OrgButton(title: title, loading: busy || reading) { picking = true }
      .fileImporter(isPresented: $picking, allowedContentTypes: types) { result in
        guard case .success(let url) = result else { return refused() }
        Task { await read(url) }
      }
  }

  @MainActor private func read(_ url: URL) async {
    reading = true
    defer { reading = false }
    guard let data = try? await AdminFilePicker.read(url, limit: limit), !data.isEmpty,
      let mime = UTType(filenameExtension: url.pathExtension)?.preferredMIMEType
    else { return refused() }
    chosen(data, url.lastPathComponent, mime)
  }
}

/// Picks a photo, frames it, and saves the framed square as a PNG.
struct OrgPhotoPicker: ViewModifier {
  @Binding var picking: Bool
  let name: String
  let title: String
  let use: String
  let failure: String
  let save: (Data) async throws -> Void
  let saved: () -> Void
  @StateObject private var action = OrgAction()
  @State private var selection: PhotosPickerItem?
  @State private var cropping: PhotoToCrop?
  @State private var unreadable = false

  func body(content: Content) -> some View {
    content
      .photosPicker(
        isPresented: $picking, selection: $selection, matching: .images, preferredItemEncoding: .compatible
      )
      .onChange(of: selection) { _, chosen in
        guard let chosen else { return }
        selection = nil
        Task { await open(chosen) }
      }
      .sheet(item: $cropping) { chosen in
        PhotoCropSheet(
          photo: chosen.photo, name: name, words: words, saving: action.busy, problem: action.error,
          onClose: { cropping = nil },
          use: { png in
            action.run(message: { ($0 as? ChatFailure)?.message ?? failure }) {
              guard let png else { throw ChatFailure(message: failure) }
              try await save(png)
              cropping = nil
              saved()
            }
          }
        )
      }
      .alert(failure, isPresented: $unreadable) {
        Button(adminText("common.close"), role: .cancel) {}
      }
  }

  private var words: PhotoCropWords {
    PhotoCropWords(
      title: title, description: adminText("common.crop.descriptionRounded"), use: use,
      zoom: adminText("common.crop.zoom"), horizontal: adminText("settings.avatar.horizontal"),
      vertical: adminText("settings.avatar.vertical"))
  }

  @MainActor private func open(_ item: PhotosPickerItem) async {
    action.reset()
    guard let bytes = try? await item.loadTransferable(type: Data.self), let photo = AdminCrop.photo(bytes) else {
      unreadable = true
      return
    }
    cropping = PhotoToCrop(photo: photo)
  }
}

extension View {
  /// Asks for a photo to frame while `picking` is true.
  func orgPhoto(
    picking: Binding<Bool>, name: String, title: String, use: String, failure: String,
    save: @escaping (Data) async throws -> Void, saved: @escaping () -> Void
  ) -> some View {
    modifier(
      OrgPhotoPicker(
        picking: picking, name: name, title: title, use: use, failure: failure, save: save, saved: saved))
  }
}
