import NessieUI
import SwiftUI
import UIKit

/// A chosen photo waiting to be framed.
struct PhotoToCrop: Identifiable {
  let id = UUID()
  let photo: UIImage
}

/// What the sheet says about the picture it frames.
struct PhotoCropWords {
  let title, description, use, zoom, horizontal, vertical: String
}

/// Frames a photo before it becomes somebody's or something's picture: how much larger, and which part
/// is kept. The cut itself is the profile page's (`AdminCrop`).
struct PhotoCropSheet: View {
  let photo: UIImage
  let name: String
  let words: PhotoCropWords
  let saving: Bool
  let problem: String?
  let onClose: () -> Void
  /// The finished picture as PNG bytes.
  let use: (Data?) -> Void

  /// Per cent: 100 to 300 larger, and 0 to 100 across what is cut off.
  @State private var zoom = 100
  @State private var across = 50
  @State private var down = 50

  private var crop: AdminCrop {
    AdminCrop(zoom: Double(zoom) / 100, x: Double(across) / 100, y: Double(down) / 100)
  }

  var body: some View {
    NessieSheetScaffold(
      words.title,
      confirm: NessieSheetAction(words.use, disabled: saving, isLoading: saving) {
        use(crop.applied(to: photo).pngData())
      },
      onClose: { if !saving { onClose() } },
      content: {
        Text(words.description).nessieText(.footnote, .inkMuted).nessiePageMargin()
        NessieAvatar(name: name, image: Image(uiImage: crop.applied(to: photo)), size: .xxl, shape: .tile)
          .frame(maxWidth: .infinity)
        control(words.zoom, value: $zoom, in: 100...300, by: 10)
        // A side is moved only when something of it is cut off.
        if zoom > 100 || photo.size.width > photo.size.height {
          control(words.horizontal, value: $across, in: 0...100, by: 5)
        }
        if zoom > 100 || photo.size.height > photo.size.width {
          control(words.vertical, value: $down, in: 0...100, by: 5)
        }
        if let problem { NessieNotice(problem, tone: .danger).nessiePageMargin() }
      }
    )
    .interactiveDismissDisabled(saving)
  }

  private func control(_ label: String, value: Binding<Int>, in range: ClosedRange<Int>, by step: Int) -> some View {
    NessieFormField(label) {
      NessieSelect(
        label, selection: value,
        options: stride(from: range.lowerBound, through: range.upperBound, by: step).map {
          NessieOption($0, "\($0)%")
        })
    }
    .disabled(saving)
    .nessiePageMargin()
  }
}
