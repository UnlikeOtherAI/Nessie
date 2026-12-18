import NessieUI
import NessieUIGallery
import SwiftUI

/// Shows the gallery. Started with `NESSIE_SNAPSHOT_DIR` set, it writes a picture of every page
/// and example to that folder and quits, which is how the approval screenshots are made.
@main
struct GalleryApp: App {
  var body: some Scene {
    WindowGroup {
      NessieGalleryView()
        .task {
          guard let folder = ProcessInfo.processInfo.environment["NESSIE_SNAPSHOT_DIR"] else { return }
          let written = await NessieGallerySnapshots.export(to: URL(fileURLWithPath: folder))
          print("NESSIE_SNAPSHOTS_WRITTEN \(written)")
          exit(written > 0 ? 0 : 1)
        }
    }
  }
}
