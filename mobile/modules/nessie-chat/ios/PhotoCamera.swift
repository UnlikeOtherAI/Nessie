import AVFoundation
import SwiftUI
import UIKit

/// The system camera: the app's one way to take a photo. The chat's attachments opened it first, and
/// Finance's receipts and the family's lists take the same path.
enum PhotoCamera {
  enum Outcome: Equatable {
    /// The photo, as JPEG bytes.
    case taken(Data)
    /// The person backed out.
    case cancelled
    /// The camera was refused in this device's settings.
    case refused

    /// The photo, when one was taken.
    var data: Data? {
      if case .taken(let data) = self { return data }
      return nil
    }
  }

  /// Whether this device can take a photo at all.
  static var available: Bool { UIImagePickerController.isSourceTypeAvailable(.camera) }

  /// The person refused the camera in Settings. Before they choose, the system asks them itself.
  static var refused: Bool {
    let status = AVCaptureDevice.authorizationStatus(for: .video)
    return status == .denied || status == .restricted
  }
}

extension View {
  /// Opens the camera over this view while `isPresented`, and says how it ended. A camera refused in
  /// Settings is reported as that, instead of opening black.
  func photoCamera(isPresented: Binding<Bool>, taken: @escaping (PhotoCamera.Outcome) -> Void) -> some View {
    fullScreenCover(isPresented: Binding(
      get: { isPresented.wrappedValue && !PhotoCamera.refused },
      set: { isPresented.wrappedValue = $0 }
    )) {
      ClientsInboxCamera { data in taken(data.map(PhotoCamera.Outcome.taken) ?? .cancelled) }.ignoresSafeArea()
    }
    .onChange(of: isPresented.wrappedValue) { _, open in
      if open, PhotoCamera.refused {
        isPresented.wrappedValue = false
        taken(.refused)
      }
    }
  }
}
