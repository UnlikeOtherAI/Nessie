import NessieUI
import SwiftUI

/// The text the server reads from a file the phone has no reader of its own for: its parts, and a search in them.
/// The system viewer above stays the way to see the page itself.
struct DocsReadablePreview: View {
  let api: ChatAPI
  let page: DocsPage
  let version: DocsVersion

  /// Files shown some other way, as on the web: pictures, PDFs, plain text and original workbooks.
  private static let without: Set<String> = [
    "pdf", "png", "jpg", "jpeg", "gif", "webp", "bmp", "avif", "xlsx",
    "txt", "csv", "tsv", "json", "jsonl", "yaml", "yml", "xml", "css", "ts", "tsx", "js", "jsx", "mjs", "cjs",
    "py", "rb", "php", "go", "rs", "java", "c", "h", "cpp", "hpp", "cs", "swift", "kt", "sh", "bash", "sql",
    "toml", "ini", "log", "env", "conf", "properties"
  ]

  static func offered(_ page: DocsPage) -> Bool {
    DocsFileKind(name: page.title) == .other && !without.contains(DocsFileNames.ending(page.title))
      && page.value["latestVersion"]["sourceContentHash"].text.isEmpty
  }

  @State private var draft = ""
  @State private var query = ""
  @State private var section = 0
  @State private var searchPage = 0
  @State private var jump = ""
  @State private var contents: ChatValue?
  @State private var unsupported = false
  @State private var tooLarge = false
  @State private var failed = false
  @State private var again = false
  @State private var revision = 0

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s12) {
      if tooLarge {
        NessieEmptyState(docsText("readable.tooLarge", ["limit": "128"]), icon: .document)
      } else if !unsupported {
        NessieNotice(docsText("readable.layoutNote"), title: docsText("readable.title"), tone: .info)
          .nessiePageMargin()
        NessieSearchField(text: $draft, placeholder: docsText("readable.searchLabel")) { search() }
          .nessiePageMargin()
        if failed {
          NessieErrorState(docsText("readable.loadFailed"), layout: .inline) { revision += 1 }
        }
        if let contents { found(contents) } else if !failed { NessieSpinner() }
      }
    }
    .task(id: "\(version.id):\(section):\(searchPage):\(revision):\(query)") { await load() }
  }

  private func search() {
    query = String(draft.trimmingCharacters(in: .whitespacesAndNewlines).prefix(300))
    searchPage = 0
    section = 0
    contents = nil
  }

  private func open(_ part: Int) {
    query = ""
    draft = ""
    section = part
    contents = nil
  }

  @ViewBuilder private func found(_ contents: ChatValue) -> some View {
    let status = contents["status"].text
    let parts = contents["sections"].items
    let total = contents["totalSections"].count
    if status == "queued" || status == "processing" {
      NessieNotice(docsText("readable.preparing"), tone: .info).nessiePageMargin()
    }
    if status == "failed" {
      NessieNotice(docsText("readable.failed"), tone: .warning) {
        NessieButton(docsText("readable.retry"), variant: .secondary) {
          again = true
          revision += 1
        }
      }
      .nessiePageMargin()
    }
    if parts.isEmpty, status == "ready" {
      NessieEmptyState(docsText(query.isEmpty ? "readable.noText" : "readable.noMatches"), icon: .document)
    }
    if query.isEmpty { reading(parts, total: total) } else { matches(contents, parts: parts) }
  }

  @ViewBuilder private func reading(_ parts: [ChatValue], total: Int) -> some View {
    ForEach(Array(parts.enumerated()), id: \.offset) { _, part in
      DocsBlocksView(blocks: DocsMarkdownReader.read(part["text"].text).blocks, api: api).nessiePageMargin()
    }
    if total > 1 {
      NessiePager(
        page: section + 1, pageCount: total, hasNext: section + 1 < total,
        onPrevious: { open(max(0, section - 1)) }, onNext: { open(section + 1) })
      NessieFormField(docsText("readable.part")) { NessieTextField(String(section + 1), text: $jump) }
        .nessiePageMargin()
      NessieButton(docsText("readable.go"), variant: .secondary, fullWidth: true) {
        guard let number = Int(jump), (1...total).contains(number) else { return }
        jump = ""
        open(number - 1)
      }
      .nessiePageMargin()
    }
  }

  @ViewBuilder private func matches(_ contents: ChatValue, parts: [ChatValue]) -> some View {
    let total = contents["totalMatches"].count
    if total > 0 {
      NessieNotice(docsText("readable.matchCount", ["count": String(total)]), tone: .info).nessiePageMargin()
    }
    ForEach(Array(parts.enumerated()), id: \.offset) { _, part in
      let number = part["index"].count + 1
      NessieNotice(excerpt(part), tone: .neutral) {
        NessieButton(docsText("readable.openPart", ["number": String(number)]), variant: .secondary) {
          open(number - 1)
        }
      }
      .nessiePageMargin()
    }
    let pages = max(1, (total + 9) / 10)
    if pages > 1 {
      NessiePager(
        page: searchPage + 1, pageCount: pages, hasNext: searchPage + 1 < pages,
        onPrevious: { searchPage = max(0, searchPage - 1) }, onNext: { searchPage += 1 })
    }
  }

  /// The server's excerpt, or the stretch of the part around the words.
  private func excerpt(_ part: ChatValue) -> String {
    let given = part["matchExcerpt"].text
    if !given.isEmpty { return given }
    let text = part["text"].text
    let hit = text.range(of: query, options: .caseInsensitive)?.lowerBound ?? text.startIndex
    let from = text.index(hit, offsetBy: -100, limitedBy: text.startIndex) ?? text.startIndex
    let to = text.index(from, offsetBy: 350, limitedBy: text.endIndex) ?? text.endIndex
    return (from == text.startIndex ? "" : "…") + text[from..<to] + (to == text.endIndex ? "" : "…")
  }

  @MainActor private func load() async {
    repeat {
      var input = [
        "draftRevision": String(version.draftRevision), "section": String(query.isEmpty ? section : 0),
        "take": query.isEmpty ? "1" : "10", "skip": String(query.isEmpty ? 0 : searchPage * 10)
      ]
      if !query.isEmpty { input["query"] = query }
      if again {
        input["retry"] = "1"
        again = false
      }
      let path = "/api/v1/knowledge/pages/" + ClientsLink.segment(page.id)
        + "/versions/" + ClientsLink.segment(version.id) + "/contents"
      do {
        let read = try await api.get(docsQuery(path, input), forceNetwork: true)
        guard !Task.isCancelled else { return }
        contents = read
        failed = false
        guard ["queued", "processing"].contains(read["status"].text) else { return }
        try await Task.sleep(for: .milliseconds(1500))
      } catch {
        guard !Task.isCancelled, api.isActive else { return }
        switch (error as? ChatFailure)?.code {
        case "DOCUMENT_PREVIEW_UNSUPPORTED": unsupported = true
        case "DOCUMENT_PROCESSING_LIMIT": tooLarge = true
        default: failed = true
        }
        return
      }
    } while !Task.isCancelled
  }
}
