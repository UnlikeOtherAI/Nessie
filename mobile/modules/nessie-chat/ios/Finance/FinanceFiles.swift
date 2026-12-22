import SwiftUI
import UniformTypeIdentifiers

/// The system picker can take the app out of the foreground. Keep its result outside the
/// short-lived read, and only consume it after re-admitting this route.
@MainActor final class FinanceFiles: ObservableObject {
  @Published var issuerTab: String?
  var logoTarget: String?
  @Published var csv = false
  @Published var payroll = false
  var types: [UTType] {
    if payroll {
      return [.commaSeparatedText, .tabSeparatedText, UTType(filenameExtension: "xlsx") ?? .spreadsheet]
    }
    if logoTarget != nil { return [.png, .jpeg] }
    return csv ? [.commaSeparatedText] : [.pdf, .jpeg, .png, .xml]
  }
  @Published var picking = false
  @Published var camera = false
  @Published var failed = false
  @Published var selection: ReceiptSource?

  func read(_ result: Result<URL, Error>) {
    guard case .success(let url) = result else { return }
    failed = false
    let csv = self.csv
    let payroll = self.payroll
    Task {
      do {
        selection = try await Task.detached { try ReceiptSource.read(url, csv: csv, payroll: payroll) }.value
      } catch { failed = true }
    }
  }
}

struct FinanceFileHost: ViewModifier {
  @StateObject private var files = FinanceFiles()

  func body(content: Content) -> some View {
    content.environmentObject(files)
      .fileImporter(isPresented: $files.picking,
                    allowedContentTypes: files.types,
                    onCompletion: files.read)
      .sheet(isPresented: $files.camera) { ReceiptCamera(files: files) }
  }
}

/// Camera capture belongs to the host, just like the system document importer.
private struct ReceiptCamera: UIViewControllerRepresentable {
  let files: FinanceFiles

  func makeCoordinator() -> Delegate { Delegate(files) }

  func makeUIViewController(context: Context) -> UIImagePickerController {
    let camera = UIImagePickerController()
    camera.sourceType = .camera
    camera.delegate = context.coordinator
    return camera
  }

  func updateUIViewController(_ controller: UIImagePickerController, context: Context) {}

  @MainActor final class Delegate: NSObject, UIImagePickerControllerDelegate, UINavigationControllerDelegate {
    let files: FinanceFiles
    init(_ files: FinanceFiles) { self.files = files }

    func imagePickerControllerDidCancel(_ picker: UIImagePickerController) { files.camera = false }

    func imagePickerController(
      _ picker: UIImagePickerController, didFinishPickingMediaWithInfo info: [UIImagePickerController.InfoKey: Any]
    ) {
      files.camera = false
      let data = (info[.originalImage] as? UIImage)?.jpegData(compressionQuality: 0.9)
      files.selection = try? ReceiptSource(name: "receipt.jpg", data: data ?? Data())
      files.failed = files.selection == nil
    }
  }
}
