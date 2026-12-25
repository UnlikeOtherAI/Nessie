import NessieUI
import SwiftUI

/// An SVG file: the drawing, a larger copy of it to move around in, and its source.
struct DocsDrawingView: View {
  let api: ChatAPI
  let page: DocsPage
  let version: DocsVersion

  @State private var drawing: NessieVectorDocument?
  @State private var failure: String?
  @State private var unreadable = false
  @State private var source = false
  @State private var expanded = false

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s12) {
      if unreadable {
        DocsSourceView(api: api, page: page, version: version)
      } else {
        NessieSegmentedControl(docsText("view.label"), selection: $source, options: [
          NessieOption(false, docsText("view.preview")), NessieOption(true, docsText("view.code"))
        ])
        .nessiePageMargin()
        if source { DocsSourceView(api: api, page: page, version: version, drawn: true) } else { picture }
      }
    }
    .task(id: version) { await read() }
    .nessieSheet(page.title, isPresented: $expanded, size: .large, scrolls: false) {
      if let drawing {
        NessieVectorImage(drawing, label: page.title, style: .explorable, labels: NativeCardDiagram.labels)
      }
    }
  }

  @ViewBuilder private var picture: some View {
    Group {
      if let drawing {
        NessieVectorImage(drawing, label: page.title) { expanded = true }
          .frame(maxWidth: .infinity)
        if !drawing.isComplete { NessieNotice(docsText("drawing.partly"), tone: .info) }
      } else if let failure {
        NessieNotice(failure, tone: .warning)
      } else {
        NessieSkeleton(.detail)
      }
    }
    .nessiePageMargin()
  }

  @MainActor private func read() async {
    do {
      let url = try await DocsAPI.download(api, page: page, version: version)
      let found = await Task.detached(priority: .userInitiated) { () -> NessieVectorDocument? in
        defer { DocsFiles.remove(url.deletingLastPathComponent()) }
        return (try? Data(contentsOf: url)).flatMap { NessieVectorDocument($0) }
      }.value
      guard !Task.isCancelled else { return }
      drawing = found
      unreadable = found == nil
      failure = nil
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      failure = (error as? ChatFailure)?.message ?? docsText("error.fileLoad")
    }
  }
}
