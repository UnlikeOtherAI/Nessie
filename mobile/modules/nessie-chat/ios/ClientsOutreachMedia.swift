import SwiftUI
import UniformTypeIdentifiers

/// Inserts the same Markdown document links and attachment references the email sender resolves.
struct ReachMedia: View {
  let api: ChatAPI
  @Binding var words: String
  @State private var mode = ""
  @State private var pickingImage = false
  @State private var link = ""
  @State private var error = ""
  @State private var busy = false
  @State private var spaces: [ChatValue] = []
  @State private var pages: [ChatValue] = []
  @State private var space = ""
  @State private var page = ""
  var selected: ChatValue { pages.first { $0.id == page } ?? .null }
  var body: some View {
    Menu(reachText("m.insert")) {
      Button(reachText("m.insertPicture")) { mode = "picture"; pickingImage = true }
      Button(reachText("m.insertVideo")) { mode = "video"; link = "" }
      Button(reachText("m.insertDocument")) { mode = "document"; Task { await readSpaces() } }
    }.disabled(busy)
    if mode == "video" {
      TextField(reachText("m.videoLink"), text: $link).keyboardType(.URL).textInputAutocapitalization(.never)
      Button(reachText("m.add")) { Task { await addVideo() } }.disabled(busy || !validLink)
    } else if mode == "document" {
      Picker(reachText("m.documentSpace"), selection: $space) {
        Text(reachText("m.documentSpace")).tag("")
        ForEach(spaces, id: \.id) { Text($0.label).tag($0.id) }
      }
      Picker(reachText("m.document"), selection: $page) {
        Text(reachText("m.document")).tag("")
        ForEach(pages, id: \.id) { Text($0.label).tag($0.id) }
      }
      Button(reachText("m.add")) {
        append("[" + escaped(selected.label) + "](/documents/" + space + "/" + selected.id + ")")
      }.disabled(selected == .null || busy)
      .task(id: space) {
        page = ""; pages = []
        guard UUID(uuidString: space) != nil else { return }
        do {
          let result = try await api.get("/api/knowledge-base/spaces/" + space + "/page-summaries")
          try Task.checkCancellation()
          pages = result.items.filter { ["document", "file"].contains($0["kind"].text) }
        } catch { if !Task.isCancelled { self.error = error.localizedDescription } }
      }
    }
    if !error.isEmpty { Text(error).foregroundStyle(.red) }
    Color.clear.frame(height: 0).fileImporter(isPresented: $pickingImage, allowedContentTypes: [.png, .jpeg, .gif, .webP]) { result in
      guard case let .success(url) = result else { return }
      Task { await upload(url) }
    }
  }
  var validLink: Bool {
    guard let url = URL(string: link), ["http", "https"].contains(url.scheme?.lowercased() ?? ""),
      url.host != nil, url.user == nil, url.password == nil else { return false }
    return !link.contains(where: { $0.isWhitespace || "<>\\()".contains($0) })
  }
  private func escaped(_ label: String) -> String {
    label.reduce(into: "") { result, char in
      if "\\\u{0060}*_[]<>".contains(char) { result.append("\\") }
      result.append(char.isNewline ? " " : char)
    }
  }
  private func append(_ markup: String) {
    words += (words.isEmpty ? "" : "\n\n") + markup
    mode = ""; error = ""
  }
  @MainActor private func upload(_ url: URL) async {
    guard !busy else { return }
    busy = true
    defer { busy = false }
    let access = url.startAccessingSecurityScopedResource()
    defer { if access { url.stopAccessingSecurityScopedResource() } }
    do {
      let info = try url.resourceValues(forKeys: [.fileSizeKey, .contentTypeKey])
      guard let mime = info.contentType?.preferredMIMEType,
        ["image/png", "image/jpeg", "image/gif", "image/webp"].contains(mime),
        let size = info.fileSize, size <= 10_485_760 else { error = reachText("m.pictureFormat"); return }
      let file = try await api.upload(Data(contentsOf: url), name: url.lastPathComponent, mime: mime)
      guard UUID(uuidString: file.id) != nil else { throw URLError(.cannotParseResponse) }
      append("![" + escaped(url.lastPathComponent) + "](/api/attachments/" + file.id + ")")
    } catch { self.error = error.localizedDescription }
  }
  @MainActor private func addVideo() async {
    guard validLink && !busy else { return }
    let target = link
    busy = true
    defer { busy = false }
    do {
      let response = try await api.get("/api/email-media/link-preview", "POST", ["url": target])
      let id = response["attachmentId"].text
      guard UUID(uuidString: id) != nil else { throw URLError(.cannotParseResponse) }
      append("[![" + escaped(response["title"].text) + "](/api/attachments/" + id + "#play)](" + target + ")")
    } catch { self.error = error.localizedDescription }
  }
  @MainActor private func readSpaces() async {
    busy = true
    defer { busy = false }
    do {
      var next = ""
      var seen = Set<String>()
      var data: [ChatValue] = []
      repeat {
        let response = try await api.page(reachURL("/api/knowledge-base/spaces", ["includePersonal": "true", "cursor": next]))
        data += response["data"].items
        next = response["meta"]["nextCursor"].text
      } while !next.isEmpty && seen.insert(next).inserted
      spaces = data; error = ""
    } catch { self.error = error.localizedDescription }
  }
}
