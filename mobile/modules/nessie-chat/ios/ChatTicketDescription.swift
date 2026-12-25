import ImageIO
import PhotosUI
import SwiftUI
import UIKit
import UniformTypeIdentifiers

struct ChatTicketImage: Identifiable {
  static let limit = 10
  let id = UUID()
  let data: Data
  let mime: String
  let filename: String
  let preview: UIImage
  var uploadID: String?

  var markdown: String? {
    uploadID.map { "![\(filename)](/api/attachments/\($0.lowercased()))" }
  }

  init?(data: Data, name: String) {
    guard data.count <= ChatComposerLimits.fileBytes,
      let source = CGImageSourceCreateWithData(data as CFData, nil),
      let sourceType = CGImageSourceGetType(source),
      let type = UTType(sourceType as String), type.conforms(to: .image),
      let thumbnail = CGImageSourceCreateThumbnailAtIndex(source, 0, [
        kCGImageSourceCreateThumbnailFromImageAlways: true,
        kCGImageSourceCreateThumbnailWithTransform: true,
        kCGImageSourceThumbnailMaxPixelSize: 180
      ] as CFDictionary)
    else { return nil }

    if [.png, .jpeg, .gif].contains(type), let mime = type.preferredMIMEType,
      let ext = type.preferredFilenameExtension {
      self.data = data
      self.mime = mime
      filename = name + "." + ext
    } else {
      // Make iPhone photos readable in the web ticket too.
      guard let jpeg = UIImage(data: data)?.jpegData(compressionQuality: 0.9),
        jpeg.count <= ChatComposerLimits.fileBytes else { return nil }
      self.data = jpeg
      mime = "image/jpeg"
      filename = name + ".jpg"
    }
    preview = UIImage(cgImage: thumbnail)
  }
}

@MainActor struct ChatTicketDescription: View {
  @EnvironmentObject private var palette: ChatPalette
  @Binding var detail: String
  @Binding var images: [ChatTicketImage]
  @Binding var loading: Bool
  let report: (String?) -> Void
  let discard: (String?) -> Void
  @State private var photo: PhotosPickerItem?

  var body: some View {
    TicketDescriptionEditor(text: $detail, textColor: UIColor(palette.text), pasteImage: addScreenshot)
      .frame(minHeight: 110)
      .listRowBackground(palette.surface)
    ForEach(images) { image in
      HStack {
        Image(uiImage: image.preview).resizable().scaledToFit().frame(width: 48, height: 36)
          .accessibilityHidden(true)
        Text(image.filename).lineLimit(1)
        Spacer()
        Button(role: .destructive) {
          images.removeAll { $0.id == image.id }
          discard(image.uploadID)
        } label: {
          Image(systemName: "xmark.circle")
        }
        .buttonStyle(.borderless)
        .accessibilityLabel(L("Remove attachment") + ", " + image.filename)
      }
      .listRowBackground(palette.surface)
    }
    if loading {
      ProgressView().listRowBackground(palette.surface)
    }
    PhotosPicker(selection: $photo, matching: .images, preferredItemEncoding: .compatible) {
      Label(L("Add image"), systemImage: "photo")
    }
    .disabled(loading || images.count >= ChatTicketImage.limit)
    .listRowBackground(palette.surface)
    .onChange(of: photo) { _, selected in
      guard let selected else { return }
      loading = true
      Task {
        defer { loading = false; photo = nil }
        let bytes = try? await selected.loadTransferable(type: Data.self)
        addImage(bytes, name: "image")
      }
    }
  }

  private func addScreenshot(_ image: UIImage) {
    addImage(image.pngData(), name: "screenshot")
  }

  private func addImage(_ bytes: Data?, name: String) {
    guard images.count < ChatTicketImage.limit else {
      report(L("You can add up to 10 images."))
      return
    }
    guard let bytes, let image = ChatTicketImage(data: bytes, name: name) else {
      report(L("Could not read the selected file."))
      return
    }
    images.append(image)
    report(nil)
  }
}

private struct TicketDescriptionEditor: UIViewRepresentable {
  @Binding var text: String
  let textColor: UIColor
  let pasteImage: (UIImage) -> Void
  @Environment(\.isEnabled) private var isEnabled

  final class Editor: UITextView, UITextViewDelegate {
    var change: ((String) -> Void)?
    var pasteImage: ((UIImage) -> Void)?

    func textViewDidChange(_ textView: UITextView) { change?(textView.text) }

    override func canPerformAction(_ action: Selector, withSender sender: Any?) -> Bool {
      if action == #selector(paste(_:)), isEditable, UIPasteboard.general.hasImages { return true }
      return super.canPerformAction(action, withSender: sender)
    }

    override func paste(_ sender: Any?) {
      guard isEditable else { return }
      if UIPasteboard.general.hasImages, let image = UIPasteboard.general.image {
        pasteImage?(image)
      } else {
        super.paste(sender)
      }
    }
  }

  func makeUIView(context: Context) -> Editor {
    let view = Editor()
    view.delegate = view
    view.backgroundColor = .clear
    view.font = .preferredFont(forTextStyle: .body)
    view.adjustsFontForContentSizeCategory = true
    view.accessibilityLabel = L("Description")
    view.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
    return view
  }

  func updateUIView(_ view: Editor, context: Context) {
    view.followTextSize(context.environment.dynamicTypeSize)
    view.change = { text = $0 }
    view.pasteImage = pasteImage
    view.isEditable = isEnabled
    view.textColor = textColor
    if view.text != text, view.markedTextRange == nil { view.text = text }
  }
}
