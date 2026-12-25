import NessieUI
import SwiftUI

/// A customer's face beside their name: the picture the server serves, else their initials.
struct ClientsFace: View {
  let api: ChatAPI
  let name: String
  let path: String
  var mark: NessieMarkName?
  @State private var photo: UIImage?

  var body: some View {
    NessieAvatar(name: name, image: photo.map { Image(uiImage: $0) }, mark: mark)
      .accessibilityHidden(true)
      .task(id: path) {
        photo = nil
        guard path.hasPrefix("/api/"), let bytes = try? await api.bytes(path), !Task.isCancelled else { return }
        photo = ChatAvatarImages.downsample(bytes, maxPixelSize: 360)
      }
  }
}
