import NessieUI
import SwiftUI
import UniformTypeIdentifiers

/// Chooses one file. The system grants access to that file only; nothing leaves the device here.
struct AdvancedFilePick: View {
  let label: String
  let types: [UTType]
  let file: URL?
  var required = false
  var help: String?
  var error: String?
  var disabled = false
  /// Nothing when the system could not hand the file over.
  let picked: (URL?) -> Void
  @State private var picking = false

  var body: some View {
    AdvancedField(label, required: required, help: help, error: error) {
      NessieButton(file?.lastPathComponent ?? L("Choose file"), variant: .secondary, fullWidth: true) {
        picking = true
      }
      .disabled(disabled)
    }
    .fileImporter(isPresented: $picking, allowedContentTypes: types) { result in picked(try? result.get()) }
  }
}
