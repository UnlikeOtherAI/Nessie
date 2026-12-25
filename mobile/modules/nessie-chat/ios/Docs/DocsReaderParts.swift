import NessieUI
import SwiftUI

/// A picture that travels inside the document, decoded on this device. Nothing is fetched to draw it.
struct DocsPictureView: View {
  let source: String
  let alternate: String
  @State private var image: UIImage?
  @State private var failed = false

  var body: some View {
    NessieAttachmentPreview(
      title: alternate, image: image, loadingLabel: docsText("state.loading"),
      error: failed ? docsText("picture.notShown") : nil)
      .frame(maxHeight: NessieSize.readableWidth)
      .task(id: source) {
        let encoded = source.split(separator: ",", maxSplits: 1).last.map(String.init) ?? ""
        let bytes = Data(base64Encoded: encoded)
        let decoded = await Task.detached(priority: .userInitiated) {
          bytes.flatMap { ChatAvatarImages.downsample($0, maxPixelSize: 1600) }
        }.value
        if let decoded {
          image = decoded
        } else {
          failed = true
        }
      }
  }
}

/// A dashboard widget the page refers to. The widget itself is drawn on its dashboard; this is the way there.
struct DocsEmbedView: View {
  let api: ChatAPI?
  let identifier: String
  var open: (DocsDestination) -> Void = { _ in }
  @State private var projection: ChatValue?
  @State private var unavailable = false

  var body: some View {
    NessieCard {
      NessieCardHeader(projection?["definition"]["presentation"]["title"].text ?? docsText("widget.title"))
      if let projection {
        NessiePill(docsText("widget.state." + projection["state"].text), tone: .neutral)
        NessieLink(docsText("widget.openDashboard"), icon: .externalLink) {
          open(.address(destination(projection)))
        }
      } else if unavailable {
        Text(docsText("widget.unavailable")).nessieText(.label, .inkMuted)
      } else {
        NessieSpinner()
      }
    }
    .task(id: identifier) { await load() }
  }

  private func destination(_ projection: ChatValue) -> String {
    ProjectsRoute.dashboard(projection["projectId"].text, projection["dashboardId"].text)
  }

  private func load() async {
    guard let api, !identifier.isEmpty else {
      unavailable = true
      return
    }
    do {
      let answer = try await api.get("/api/v1/integrations/dashboard-embeds/" + ClientsLink.segment(identifier))
      guard !Task.isCancelled else { return }
      if answer["visible"].yes {
        projection = answer["projection"]
      } else {
        unavailable = true
      }
    } catch {
      if !Task.isCancelled { unavailable = true }
    }
  }
}
