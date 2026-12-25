import PhotosUI
import SwiftUI
import UniformTypeIdentifiers

/// Attach a file, a picture from the library or one taken now, to a reply.
struct ClientsInboxAttachMenu: View {
  typealias Picked = (name: String, mime: String, data: Data)
  let remaining: Int
  let files: () -> Void
  let add: ([Picked]) async -> Void
  let failed: () -> Void
  @State private var library = false
  @State private var camera = false
  @State private var photos: [PhotosPickerItem] = []

  var body: some View {
    Menu {
      Button { files() } label: { Label(inboxText("composer.attachFiles"), systemImage: "doc") }
      Button { library = true } label: { Label(L("Photos and videos"), systemImage: "photo.on.rectangle") }
      if UIImagePickerController.isSourceTypeAvailable(.camera) {
        Button { camera = true } label: { Label(inboxText("composer.takePhoto"), systemImage: "camera") }
      }
    } label: { Image(systemName: "paperclip") }
      .accessibilityLabel(inboxText("composer.attachFiles"))
      .photosPicker(isPresented: $library, selection: $photos, maxSelectionCount: max(1, remaining),
        matching: .any(of: [.images, .videos]))
      .onChange(of: photos) { _, items in
        guard !items.isEmpty else { return }
        Task { await load(items) }
      }
      .fullScreenCover(isPresented: $camera) {
        ClientsInboxCamera { data in
          camera = false
          if let data { Task { await add([("photo.jpg", "image/jpeg", data)]) } }
        }.ignoresSafeArea()
      }
  }

  @MainActor private func load(_ items: [PhotosPickerItem]) async {
    var picked: [Picked] = []
    for (index, item) in items.enumerated() {
      let type = item.supportedContentTypes.first ?? .data
      guard let data = try? await item.loadTransferable(type: Data.self) else { failed(); continue }
      picked.append(("attachment-\(index + 1)." + (type.preferredFilenameExtension ?? "bin"),
        type.preferredMIMEType ?? "application/octet-stream", data))
    }
    photos = []
    await add(picked)
  }
}

/// The camera itself. `done` gets the photo as JPEG bytes, or nil when the person backs out.
struct ClientsInboxCamera: UIViewControllerRepresentable {
  let done: (Data?) -> Void

  func makeCoordinator() -> Delegate { Delegate(done) }

  func makeUIViewController(context: Context) -> UIImagePickerController {
    let camera = UIImagePickerController()
    camera.sourceType = .camera
    camera.delegate = context.coordinator
    return camera
  }

  func updateUIViewController(_ controller: UIImagePickerController, context: Context) {}

  @MainActor final class Delegate: NSObject, UIImagePickerControllerDelegate, UINavigationControllerDelegate {
    let done: (Data?) -> Void
    init(_ done: @escaping (Data?) -> Void) { self.done = done }

    func imagePickerControllerDidCancel(_ picker: UIImagePickerController) { done(nil) }

    func imagePickerController(
      _ picker: UIImagePickerController, didFinishPickingMediaWithInfo info: [UIImagePickerController.InfoKey: Any]
    ) {
      done((info[.originalImage] as? UIImage)?.jpegData(compressionQuality: 0.9))
    }
  }
}
