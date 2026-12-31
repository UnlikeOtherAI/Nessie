import NessieUI
import QuickLook
import SwiftUI

struct AttachmentFile: Identifiable {
  let id = UUID()
  /// Nil for sound and video: the player reads those itself.
  let url: URL?
}
struct FilePreview: UIViewControllerRepresentable {
  let url: URL
  final class Source: NSObject, QLPreviewControllerDataSource {
    let url: URL
    init(_ url: URL) { self.url = url }
    func numberOfPreviewItems(in controller: QLPreviewController) -> Int { 1 }
    func previewController(_ controller: QLPreviewController, previewItemAt index: Int)
      -> QLPreviewItem
    { url as NSURL }
  }
  func makeCoordinator() -> Source { Source(url) }
  func makeUIViewController(context: Context) -> QLPreviewController {
    let c = QLPreviewController()
    c.dataSource = context.coordinator
    return c
  }
  func updateUIViewController(_ uiViewController: QLPreviewController, context: Context) {}
}

struct ChatFile: View {
  @EnvironmentObject private var palette: ChatPalette
  let api: ChatAPI
  let file: ChatValue
  var detail: String?
  var onRemove: (() -> Void)?
  /// The composer's row: a pill that opens the file, with removing as its own control.
  var pill = false
  /// Opens a place in the app; without it a saved file is only said to be saved.
  var navigate: ((String) -> Void)?
  @State private var saving = false
  @State private var saved: MailBridgeResult?
  @State private var thumb: UIImage?
  @State private var preview: AttachmentFile?
  @State private var privateFolder: URL?
  @State private var busy = false
  @State private var error: String?
  var body: some View {
    VStack(alignment: .leading) {
      if pill {
        NessieAttachmentPill(name: file["filename"].text, detail: detail, action: open, onRemove: onRemove)
          .disabled(busy)
      } else {
        Button(action: open) {
          if let thumb {
            Image(uiImage: thumb).resizable().scaledToFit().frame(maxHeight: 200).clipShape(
              RoundedRectangle(cornerRadius: 9))
          } else {
            Label(file["filename"].text, systemImage: "paperclip")
              .foregroundStyle(palette.text)
              .padding(.horizontal, 9).frame(minHeight: 44)
              .background(palette.controlSurface, in: RoundedRectangle(cornerRadius: 8))
          }
        }.disabled(busy).accessibilityLabel(file["filename"].text)
      }
      if busy { ProgressView().tint(palette.link) }
      if let error { Text(error).font(.caption).foregroundStyle(palette.danger) }
    }
    .task(id: file.id) {
      guard file["mime"].text.hasPrefix("image/") || file["hasThumbnail"].yes else { return }
      if let data = try? await api.bytes("/api/attachments/" + file.id + "/thumbnail") {
        thumb = ChatAvatarImages.downsample(data, maxPixelSize: 600)
      }
    }
    .sheet(item: $preview, onDismiss: clean) { file in
      NavigationStack {
        shown(file)
          .navigationTitle(self.file["filename"].text).navigationBarTitleDisplayMode(.inline)
          .toolbar {
            if savable {
              Button(docsText(saved == nil ? "attach.saveToDocs" : "attach.savedToDocs")) { saving = true }
                .disabled(saved != nil)
            }
            Button(L("Done")) { preview = nil }
          }
          .safeAreaInset(edge: .bottom) { if let saved { savedNotice(saved) } }
          .sheet(isPresented: $saving) {
            ChatSaveToDocsSheet(api: api, attachmentID: self.file.id) { saved = $0 }.environmentObject(palette)
          }
      }
      .tint(palette.link)
    }
    .onDisappear(perform: clean)
  }
  private var played: NessieMediaKind? { mediaKind(name: file["filename"].text, mime: file["mime"].text) }

  @ViewBuilder private func shown(_ preview: AttachmentFile) -> some View {
    if let url = preview.url {
      FilePreview(url: url)
    } else if let played {
      MediaFileView(
        api: api,
        file: MediaFile(
          name: file["filename"].text, kind: played, place: .server("/api/attachments/" + file.id),
          mime: file["mime"].text),
        eager: true
      )
      .nessiePageMargin()
      .frame(maxWidth: .infinity, maxHeight: .infinity)
      .background(palette.surface)
      .nessieAppearance(palette)
    }
  }

  /// The web offers it on a file of a message that is not already a document's.
  private var savable: Bool { !pill && !file["messageId"].text.isEmpty && file["knowledgePageId"].text.isEmpty }

  private func savedNotice(_ result: MailBridgeResult) -> some View {
    NessieNotice(result.sentence, tone: .success) {
      if let navigate {
        NessieLink(result.action, icon: .arrowUpRight) {
          preview = nil
          navigate(result.path)
        }
      }
    }
    .nessiePageMargin()
  }

  private func open() {
    if played != nil {
      preview = AttachmentFile(url: nil)
      return
    }
    Task {
      busy = true
      defer { busy = false }
      do {
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent(
          UUID().uuidString, isDirectory: true)
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        privateFolder = folder
        let name = (file["filename"].text as NSString).lastPathComponent
        let url = folder.appendingPathComponent(name.isEmpty || name == "." || name == ".." ? file.id : name)
        try await api.download("/api/attachments/" + file.id, to: url)
        preview = AttachmentFile(url: url)
      } catch { clean(); self.error = error.localizedDescription }
    }
  }
  private func clean() {
    if let privateFolder {
      try? FileManager.default.removeItem(at: privateFolder)
      self.privateFolder = nil
    }
  }
}
struct MessageFiles: View {
  @EnvironmentObject private var palette: ChatPalette
  let api: ChatAPI
  let messageID: String
  var navigate: ((String) -> Void)?
  @State private var items: [ChatValue] = []
  @State private var error: String?
  var body: some View {
    VStack(alignment: .leading) {
      ForEach(items, id: \.id) { ChatFile(api: api, file: $0, navigate: navigate) }
      if let error { Text(error).font(.caption).foregroundStyle(palette.danger) }
    }.task(id: messageID) {
      do { items = try await api.get("/api/v1/knowledge/messages/" + messageID + "/attachments").items } catch {
        self.error = error.localizedDescription
      }
    }
  }
}
private struct Glyph: Decodable, Identifiable {
  let glyph: String
  let name: String
  let keywords: String
  let variants: [String]
  var id: String { glyph }
}
private struct GlyphGroup: Decodable, Identifiable {
  let name: String
  let entries: [Glyph]
  var id: String { name }
}
struct ChatEmojiSheet: View {
  @EnvironmentObject private var palette: ChatPalette
  let select: (String) -> Void
  @State private var query = ""
  /// The hand the reader last chose, kept on this device as the web keeps it in the browser.
  @AppStorage("nessie.emoji.skin-tone") private var tone = 0
  @State private var category: String?
  private static let groups: [GlyphGroup] = {
    guard let url = nativeStrings.url(forResource: "Emoji", withExtension: "json"),
      let data = try? Data(contentsOf: url)
    else { return [] }
    return (try? JSONDecoder().decode([GlyphGroup].self, from: data)) ?? []
  }()
  var body: some View {
    NavigationStack {
      ScrollView {
        LazyVGrid(columns: [GridItem(.adaptive(minimum: 40))]) {
          ForEach(Self.groups.filter { category == nil || $0.name == category || !query.isEmpty }) {
            group in
            let results = group.entries.filter {
              query.isEmpty || $0.glyph == query
                || $0.keywords.localizedCaseInsensitiveContains(query)
            }
            if !results.isEmpty {
              Section {
                ForEach(results) { entry in
                  let glyph =
                    tone > 0 && entry.variants.count >= tone
                    ? entry.variants[tone - 1] : entry.glyph
                  Button(glyph) { select(glyph) }.font(.title2).frame(minHeight: 40)
                }
              } header: {
                Text(L(group.name)).font(.caption.bold()).foregroundStyle(palette.textMuted).frame(
                  maxWidth: .infinity, alignment: .leading)
              }
            }
          }
        }.padding()
      }.background(palette.surface)
        .toolbarBackground(palette.surface, for: .navigationBar)
        .toolbarBackground(.visible, for: .navigationBar)
        .toolbarColorScheme(palette.contentScheme, for: .navigationBar)
        .searchable(text: $query, prompt: L("Search emoji")).navigationTitle(L("Emoji"))
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
          Menu {
            Picker(L("Category"), selection: $category) {
              Text(L("All")).tag(nil as String?)
              ForEach(Self.groups) { Text(L($0.name)).tag(Optional($0.name)) }
            }
            Picker(L("Skin tone"), selection: $tone) {
              ForEach(Array(["✋", "✋🏻", "✋🏼", "✋🏽", "✋🏾", "✋🏿"].enumerated()), id: \.offset) { i, v in
                Text(v).tag(i)
              }
            }
          } label: {
            Image(systemName: "slider.horizontal.3")
          }
        }
    }.tint(palette.link).presentationBackground(palette.surface)
  }
}

struct ChannelDetails: View {
  @EnvironmentObject private var palette: ChatPalette
  let api: ChatAPI
  let channel: ChatValue
  let section: String
  let navigate: (String) -> Void
  /// The one agent this conversation is with, when there is one.
  var agent: ChatValue?
  var fileThread: String?
  var startInThread = false
  var startCursor: String?
  @State private var atNewest = false
  @State private var onlyThisChat: Bool?
  @State private var requestID = UUID()
  @State private var rows: [ChatValue] = []
  @State private var query = ""
  @State private var cursor: String?
  @State private var paging = NessiePagingState.more
  @State private var loaded = false
  @State private var problem: String?
  @State private var retry = 0
  @State private var selection: ChatValue?
  @State private var failedSelection: ChatValue?

  private var term: String { query.trimmingCharacters(in: .whitespacesAndNewlines) }
  private var selectedThread: String? { (onlyThisChat ?? startInThread) ? fileThread : nil }
  private var firstCursor: String? { atNewest || onlyThisChat != nil ? nil : startCursor }

  @MainActor private func load(append: Bool = false) async {
    let search = section == "search"
    guard section == "files" || search else { return }
    if !append {
      paging = .more
      rows = []
      cursor = nil
      loaded = false
      problem = nil
      selection = nil
      failedSelection = nil
      if search && term.isEmpty { return }
    }
    var url = URLComponents()
    url.path = "/api/v1/messaging/channels/" + channel.id + (search ? "/messages/search" : "/files")
    if search {
      url.queryItems = [.init(name: "query", value: term)]
    } else if append {
      guard let cursor, paging != .loading else { return }
      paging = .loading
      url.queryItems = [.init(name: "cursor", value: cursor)]
    } else if let firstCursor {
      url.queryItems = [.init(name: "cursor", value: firstCursor)]
    }
    if !search, let selectedThread {
      url.queryItems = (url.queryItems ?? []) + [.init(name: "threadId", value: selectedThread)]
    }
    // Load more can still be in flight when the reader changes the filter.
    let request = UUID()
    requestID = request
    defer { if request == requestID && paging == .loading { paging = .more } }
    do {
      if search { try await Task.sleep(nanoseconds: 250_000_000) }
      guard let path = url.string else { return }
      let page = try await api.page(path)
      try Task.checkCancellation()
      guard request == requestID else { return }
      rows = (append ? rows : []) + page["data"].items
      let next = page["meta"]["nextCursor"].text
      cursor = !search && page["meta"]["hasMore"].yes && !next.isEmpty ? next : nil
      paging = .more
      loaded = true
      problem = nil
    } catch where !Task.isCancelled && request == requestID {
      if chatAccessLost(error) {
        rows = []
        cursor = nil
        problem = error.localizedDescription
      } else if append {
        paging = .failed(error.localizedDescription)
      } else {
        problem = error.localizedDescription
      }
    } catch {}
  }

  @MainActor private func openSelection() async {
    guard let row = selection else { return }
    failedSelection = nil
    problem = nil
    let thread = row["threadId"].text
    let messageID = section == "files" ? row["messageId"].text : row.id
    do {
      let message = try await api.get("/api/v1/messaging/threads/" + thread + "/messages/" + messageID)["message"]
      guard !Task.isCancelled, selection?.id == row.id else { return }
      let root = message["rootMessageId"].text
      let room = "/channels/" + channel.id + "/threads/" + thread
      selection = nil
      navigate((root.isEmpty ? room : room + "/replies/" + root) + "?message=" + messageID)
    } catch {
      guard !Task.isCancelled, selection?.id == row.id else { return }
      selection = nil
      failedSelection = row
      problem = error.localizedDescription
    }
  }

  var body: some View {
    List {
      if section == "info" {
        LabeledContent(L("Name"), value: channel.label).listRowBackground(palette.surface)
        if !channel["description"].text.isEmpty {
          Text(channel["description"].text).listRowBackground(palette.surface)
        }
        if !channel["topic"].text.isEmpty { Text(channel["topic"].text).listRowBackground(palette.surface) }
      } else {
        if section == "search" {
          NessieSearchField(text: $query, placeholder: L("Search messages"))
            .listRowBackground(palette.surface)
          if !term.isEmpty && !loaded && problem == nil {
            NessieSpinner(L("Searching…")).listRowBackground(palette.surface)
          }
        }
        if section == "files" {
          VStack(alignment: .leading, spacing: 8) {
            if fileThread != nil {
              NessieSegmentedControl(
                L("Files"), selection: Binding(
                  get: { onlyThisChat ?? startInThread },
                  set: { if $0 != (onlyThisChat ?? startInThread) { onlyThisChat = $0 } }
                ), options: [
                  NessieOption(false, L("files.allChats")), NessieOption(true, L("files.thisChat"))
                ])
            } else {
              Text(L("files.scope")).font(.subheadline).foregroundStyle(palette.textMuted)
            }
            if firstCursor != nil {
              NessieLink(L("files.newest")) { atNewest = true }
            }
            if let agent { ChatAgentDocumentsLink(api: api, agent: agent, navigate: navigate) }
          }.listRowBackground(palette.surface)
        }
        ForEach(rows, id: \.id) { row in
          if section == "files" {
            ChannelFileRow(api: api, file: row, navigate: navigate, opening: selection != nil) {
              selection = row
            }.listRowBackground(palette.surface)
          } else {
            Button { selection = row } label: {
              VStack(alignment: .leading) {
                Text(row["authorName"].text).font(.headline)
                if let sent = chatDate(row["createdAt"].text) {
                  Text(sent.formatted(Date.FormatStyle(date: .abbreviated, time: .shortened).locale(chatLocale())))
                    .font(.caption).foregroundStyle(palette.textMuted)
                }
                Text(row["snippet"].text).foregroundStyle(palette.textMuted)
              }
            }.disabled(selection != nil).listRowBackground(palette.surface)
          }
        }
        if loaded && rows.isEmpty && cursor == nil {
          Text(L(section == "files" ? "No files yet" : "No matching messages")).foregroundStyle(
            palette.textMuted).listRowBackground(palette.surface)
        }
        if cursor != nil {
          if section == "files" && rows.isEmpty {
            Text(L("files.emptyPage")).foregroundStyle(palette.textMuted).listRowBackground(palette.surface)
          }
          NessieLoadMore(paging, title: L("Load more")) { Task { await load(append: true) } }
            .listRowBackground(palette.surface)
        }
        if let problem {
          NessieErrorState(problem, layout: .inline) {
            if let failedSelection { selection = failedSelection } else { retry += 1 }
          }.listRowBackground(palette.surface)
        }
      }
    }
    .foregroundStyle(palette.text).tint(palette.link)
    .scrollContentBackground(.hidden).background(palette.surface)
    .task(id: [api.generation, channel.id, section, term, selectedThread ?? "", firstCursor ?? "", String(retry)]) {
      await load()
    }
    .task(id: selection?.id) { await openSelection() }
  }
}
