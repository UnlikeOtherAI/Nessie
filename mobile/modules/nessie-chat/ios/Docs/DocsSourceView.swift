import NessieUI
import SwiftUI

/// The longest source that is laid out as text; the whole file still leaves through Share.
private let docsSourceShown = 200_000

/// A file as its own source, beside the picture of it or in place of one that cannot be drawn here.
struct DocsSourceView: View {
  let api: ChatAPI
  let page: DocsPage
  let version: DocsVersion
  /// The drawn page is shown too, so nothing is missing.
  var drawn = false

  @State private var source: String?
  @State private var truncated = false
  @State private var failure: String?

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s12) {
      if !drawn { NessieNotice(docsText("source.notDrawn"), tone: .info) }
      if let failure { NessieNotice(failure, tone: .warning) }
      if let source {
        DocsBlocksView(blocks: [.code(language: "", text: source)])
        if truncated { Text(docsText("source.truncated")).nessieText(.footnote, .inkMuted) }
      } else if failure == nil {
        NessieSkeleton(.detail)
      }
    }
    .nessiePageMargin()
    .task(id: version) { await read() }
  }

  @MainActor private func read() async {
    do {
      let url = try await DocsAPI.download(api, page: page, version: version)
      defer { DocsFiles.remove(url.deletingLastPathComponent()) }
      let text = String(decoding: try Data(contentsOf: url), as: UTF8.self)
      truncated = text.count > docsSourceShown
      source = String(text.prefix(docsSourceShown))
      failure = nil
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      failure = (error as? ChatFailure)?.message ?? docsText("error.fileLoad")
    }
  }
}
