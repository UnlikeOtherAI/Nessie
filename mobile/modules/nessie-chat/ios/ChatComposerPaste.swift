import SwiftUI
import UIKit
import UniformTypeIdentifiers

/// Lets the message box take a pasted picture or file. SwiftUI's field pastes words only, so this stands
/// behind it and, when the field starts editing, becomes the paste delegate of the text input UIKit drew
/// for it: words still go into the field, files are handed on to be attached.
struct ChatPasteCatcher: UIViewRepresentable {
  let attach: ([ChatIncomingFile]) -> Void

  func makeUIView(context: Context) -> Catcher { Catcher(frame: .zero) }
  func updateUIView(_ view: Catcher, context: Context) { view.attach = attach }

  final class Catcher: UIView, UITextPasteDelegate {
    var attach: (([ChatIncomingFile]) -> Void)?
    private var pasted: [NSItemProvider] = []

    override init(frame: CGRect) {
      super.init(frame: frame)
      isUserInteractionEnabled = false
      for name in [UITextView.textDidBeginEditingNotification, UITextField.textDidBeginEditingNotification] {
        NotificationCenter.default.addObserver(self, selector: #selector(began(_:)), name: name, object: nil)
      }
    }

    required init?(coder: NSCoder) { nil }

    @objc private func began(_ note: Notification) {
      guard let input = note.object as? (UIView & UITextPasteConfigurationSupporting), let window,
        input.window === window,
        convert(bounds, to: nil)
          .contains(input.convert(CGPoint(x: input.bounds.midX, y: input.bounds.midY), to: nil))
      else { return }
      input.pasteConfiguration = UIPasteConfiguration(
        acceptableTypeIdentifiers: [UTType.text, .url, .image, .data].map(\.identifier))
      input.pasteDelegate = self
    }

    func textPasteConfigurationSupporting(
      _ textPasteConfigurationSupporting: UITextPasteConfigurationSupporting, transform item: UITextPasteItem
    ) {
      guard Self.isFile(item.itemProvider) else { return item.setDefaultResult() }
      item.setNoResult()
      pasted.append(item.itemProvider)
      // Several items arrive one after another; they are attached together, so one refusal names them all.
      guard pasted.count == 1 else { return }
      Task { @MainActor [weak self] in
        guard let self else { return }
        let providers = pasted
        pasted = []
        attach?(providers.enumerated().map { Self.file($0.element, index: $0.offset) })
      }
    }

    /// A picture, a named file or anything that is neither words nor an address. Words that bring a picture of
    /// themselves, as a spreadsheet's cells do, are words, as on the web.
    private static func isFile(_ provider: NSItemProvider) -> Bool {
      let types = provider.registeredTypeIdentifiers.compactMap { UTType($0) }
      let named = provider.suggestedName?.isEmpty == false
      if !named, types.contains(where: { $0.conforms(to: .plainText) }) { return false }
      if types.contains(where: { $0.conforms(to: .image) }) { return true }
      let content = types.contains { $0.conforms(to: .data) && !$0.conforms(to: .url) }
      if content, named { return true }
      return content && !types.contains { $0.conforms(to: .text) || $0.conforms(to: .url) }
    }

    private static func file(_ provider: NSItemProvider, index: Int) -> ChatIncomingFile {
      let types = provider.registeredTypeIdentifiers.compactMap { UTType($0) }
      let type = types.first { $0.conforms(to: .image) }
        ?? types.first { $0.conforms(to: .data) && !$0.conforms(to: .url) } ?? .data
      var name = provider.suggestedName ?? "attachment-\(index + 1)"
      if (name as NSString).pathExtension.isEmpty, let ending = type.preferredFilenameExtension {
        name += "." + ending
      }
      nonisolated(unsafe) let held = provider
      return ChatIncomingFile(name: name) {
        let data: Data = try await withCheckedThrowingContinuation { done in
          _ = held.loadDataRepresentation(forTypeIdentifier: type.identifier) { data, error in
            if let data {
              done.resume(returning: data)
            } else {
              done.resume(throwing: error ?? CocoaError(.fileReadUnknown))
            }
          }
        }
        return (data, type.preferredMIMEType ?? "application/octet-stream")
      }
    }
  }
}
