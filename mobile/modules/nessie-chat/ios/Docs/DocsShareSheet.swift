import SwiftUI
import UIKit

/// A file to hand to the system: save it, send it, or open it in another app.
struct DocsSharedFile: Identifiable {
  let id = UUID()
  let url: URL
}

struct DocsShareSheet: UIViewControllerRepresentable {
  let url: URL

  func makeUIViewController(context: Context) -> UIActivityViewController {
    UIActivityViewController(activityItems: [url], applicationActivities: nil)
  }

  func updateUIViewController(_ controller: UIActivityViewController, context: Context) {}
}
