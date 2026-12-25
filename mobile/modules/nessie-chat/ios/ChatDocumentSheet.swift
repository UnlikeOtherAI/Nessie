import NessieUI
import SwiftUI

/// The line in the conversation that stands for a document being written, or for what became of it.
struct ChatDocumentRow: View {
  @EnvironmentObject private var palette: ChatPalette
  let document: ChatLiveDocument
  let open: () -> Void

  var body: some View {
    Button(action: open) {
      HStack(spacing: 8) {
        Image(systemName: "doc.text").foregroundStyle(palette.textMuted)
        Text(line).font(.footnote).foregroundStyle(palette.textMuted).lineLimit(1)
        if document.state == .writing { ProgressView().controlSize(.mini).tint(palette.textMuted) }
      }.padding(10).frame(maxWidth: .infinity, alignment: .leading)
        .background(palette.controlSurface, in: RoundedRectangle(cornerRadius: 10))
    }
    .buttonStyle(.plain)
    .padding(.horizontal, 14).padding(.vertical, 4).accessibilityElement(children: .combine)
  }

  private var line: String {
    let title = document.title.isEmpty ? L("Untitled") : document.title
    switch document.state {
    case .writing:
      return document.title.isEmpty ? L("Writing document…") : String(format: L("Writing “%@”…"), title)
    case .saved: return title + " · " + L("Saved")
    case .stopped: return title + " · " + L("Stopped")
    case .failed: return title + " · " + L("Not saved")
    }
  }
}

extension ChatConversation {
  func documentSheet(_ session: String) -> some View {
    ChatDocumentSheet(
      api: api, thread: thread, session: session, revision: { live.revision(session) },
      stop: { run in
        try await api.get("/api/v1/agents/runs/" + ClientsLink.segment(run) + "/cancel", "POST", [:])
      },
      open: { path in
        written = nil
        navigate(path)
      },
      gone: {
        written = nil
        live.removeDocument(session)
      }
    )
    .environmentObject(palette)
    .presentationDragIndicator(.visible)
    .environment(\.colorScheme, palette.contentScheme)
  }
}

/// The document as it is written: the text so far, where the file will land, and the two
/// decisions the reader owns, hide or stop. It reads the server's copy again whenever the thread
/// stream says the document changed.
struct ChatDocumentSheet: View {
  @EnvironmentObject private var palette: ChatPalette
  @Environment(\.dismiss) private var dismiss
  let api: ChatAPI
  let thread: String
  let session: String
  let revision: @MainActor () -> Int
  let stop: (String) async throws -> Void
  let open: (String) -> Void
  /// The document is not one this person may read, or no longer exists.
  let gone: () -> Void

  @State private var detail: ChatValue = .null
  @State private var failure: String?
  @State private var choosing = false
  @State private var confirmStop = false
  @State private var busy = false

  private var info: ChatValue { detail["session"] }
  private var writing: Bool { ["", "streaming", "saving"].contains(info["status"].text) }
  private var title: String { info["title"].text.isEmpty ? L("Untitled") : info["title"].text }
  private var path: String {
    "/api/v1/messaging/threads/" + ClientsLink.segment(thread) + "/document-streams/"
      + ClientsLink.segment(session)
  }

  var body: some View {
    NavigationStack {
      Group {
        if choosing {
          ChatDocumentTargetPicker(api: api) { space, folder in retarget(space, folder) }
        } else {
          document
        }
      }
      .background(palette.surface)
      .navigationTitle(choosing ? L("Change where this document is saved") : title)
      .navigationBarTitleDisplayMode(.inline)
      .toolbar {
        ToolbarItem(placement: .cancellationAction) {
          if choosing {
            Button(L("Cancel")) { choosing = false }
          } else {
            Button(L(writing ? "Hide" : "Close")) { dismiss() }
          }
        }
      }
    }
    .task(id: session) { await follow() }
  }

  private var document: some View {
    VStack(spacing: 0) {
      ScrollView {
        VStack(alignment: .leading, spacing: NessieSpace.s12) {
          if detail["markdown"].text.isEmpty {
            Text(L("Waiting for the first words…")).font(.callout).foregroundStyle(palette.textMuted)
          } else {
            ChatMarkdown(text: detail["markdown"].text)
          }
        }
        .padding(NessieSpace.s16).frame(maxWidth: .infinity, alignment: .leading)
      }
      .defaultScrollAnchor(writing ? .bottom : .top)
      footer
    }
  }

  private var footer: some View {
    VStack(spacing: NessieSpace.s8) {
      if let refusal = Self.refusal(info["errorReason"].text) {
        NessieNotice(refusal + " " + L("The text above stays here until you close it."), tone: .warning)
      }
      if let failure { NessieNotice(failure, tone: .warning) }
      if detail != .null {
        NessieListRow(location, subtitle: L(busy ? "Moving…" : "Change"), leading: .icon(.folder, tone: .accent)) {
          if Self.refusal(info["errorReason"].text) == nil && !busy { choosing = true }
        }
      }
      if writing && detail != .null {
        NessieButton(
          L(confirmStop ? "Stop — nothing is saved" : "Stop"), variant: .secondary,
          destructive: confirmStop, fullWidth: true
        ) {
          if confirmStop { end() } else { confirmStop = true }
        }
      } else if !info["pageId"].text.isEmpty {
        NessieButton(L("Open document"), fullWidth: true) {
          open(
            "/knowledge-base?spaceId=" + ClientsLink.segment(info["target"]["spaceId"].text)
              + "&pageId=" + ClientsLink.segment(info["pageId"].text))
        }
      }
    }
    .padding(NessieSpace.s12)
  }

  /// "Space › Folder › name.md", as the web's bar under the document reads.
  private var location: String {
    let target = info["target"]
    let space = !target["spaceName"].text.isEmpty
      ? target["spaceName"].text : L(target["spaceId"].text.isEmpty ? "Choose a location" : "Space")
    let name = title.lowercased().hasSuffix(".md") ? title : title + ".md"
    return [space, target["parentTitle"].text, name].filter { !$0.isEmpty }.joined(separator: " › ")
  }

  private static func refusal(_ reason: String) -> String? {
    switch reason {
    case "budget_stopped": return L("The run stopped at its budget before the document was saved.")
    case "cancelled": return L("You stopped this document. Nothing was saved.")
    case "executor_lost":
      return L("The machine writing this document stopped, so nothing was saved. Ask again.")
    case "invalid_args": return L("The location for this document was not valid, so nothing was saved.")
    case "run_failed": return L("The run failed before the document was saved.")
    case "save_failed": return L("The document could not be saved to the knowledge base.")
    case "superseded": return L("The agent restarted this document, so this attempt was dropped.")
    case "truncated": return L("The document was cut short, so nothing was saved.")
    default: return nil
    }
  }

  @MainActor private func follow() async {
    var seen = -1
    var idle = 0
    while !Task.isCancelled {
      let now = revision()
      idle += 1
      // A missed stream event is made up for by a slower read while the document is still open.
      if now != seen || (writing && idle >= 8) {
        seen = now
        idle = 0
        await read()
      }
      do { try await Task.sleep(nanoseconds: 700_000_000) } catch { return }
    }
  }

  @MainActor private func read() async {
    do {
      let next = try await api.get(path, forceNetwork: true)
      guard !Task.isCancelled, api.isActive else { return }
      detail = next
      if !writing { confirmStop = false }
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      if chatAccessLost(error) { gone() }
    }
  }

  private func end() {
    let run = info["runId"].text
    failure = nil
    Task {
      do {
        try await stop(run)
      } catch {
        failure = L("Could not stop this document run.")
      }
    }
  }

  private func retarget(_ space: String, _ folder: String?) {
    choosing = false
    busy = true
    failure = nil
    Task {
      defer { busy = false }
      do {
        _ = try await api.get(
          path + "/target", "POST",
          ["spaceId": space, "parentPageId": folder.map { $0 as Any } ?? NSNull()])
        await read()
      } catch {
        failure = L("Could not change where this document is saved.")
      }
    }
  }
}

/// A space this person can write to, then a folder in it.
private struct ChatDocumentTargetPicker: View {
  let api: ChatAPI
  let choose: (String, String?) -> Void

  @State private var spaces: [DocsDestinationSpace] = []
  @State private var space: DocsDestinationSpace?
  @State private var folders: [DocsPage] = []
  @State private var trail: [DocsPage] = []
  @State private var loading = true
  @State private var failure: String?

  var body: some View {
    ScrollView {
      VStack(spacing: NessieSpace.s16) {
        if let failure { NessieNotice(failure, tone: .warning).nessiePageMargin() }
        if loading {
          NessieSkeleton(.list)
        } else if let space {
          inside(space)
        } else if spaces.isEmpty {
          NessieNotice(L("No spaces you can write to."), tone: .info).nessiePageMargin()
        } else {
          NessieSection(L("Spaces")) {
            ForEach(spaces) { found in
              NessieListRow(found.name, leading: .icon(.folder, tone: .accent), accessory: .chevron) {
                Task { await enter(found) }
              }
            }
          }
        }
      }
      .padding(.vertical, NessieSpace.s12)
    }
    .task { await load() }
  }

  @ViewBuilder private func inside(_ space: DocsDestinationSpace) -> some View {
    let parent = trail.last?.id
    let children = folders.filter { $0.parentID == parent }
      .sorted { $0.title.localizedStandardCompare($1.title) == .orderedAscending }
    NessieSection(trail.last?.title ?? space.name) {
      NessieListRow(L("Back"), leading: .icon(.chevronLeft, tone: .neutral)) {
        if trail.isEmpty { self.space = nil } else { trail.removeLast() }
      }
      ForEach(children, id: \.id) { folder in
        NessieListRow(folder.title, leading: .icon(.folder, tone: .accent), accessory: .chevron) {
          trail.append(folder)
        }
      }
    }
    if children.isEmpty {
      NessieNotice(L("No folders here — the document saves at this level."), tone: .info).nessiePageMargin()
    }
    NessieButton(String(format: L("Save in %@"), trail.last?.title ?? space.name), fullWidth: true) {
      choose(space.id, parent)
    }
    .nessiePageMargin()
  }

  @MainActor private func load() async {
    defer { loading = false }
    do {
      spaces = try await DocsAPI.destinations(api)
    } catch {
      failure = L("Could not change where this document is saved.")
    }
  }

  @MainActor private func enter(_ found: DocsDestinationSpace) async {
    loading = true
    defer { loading = false }
    do {
      folders = try await DocsAPI.pages(api, spaceID: found.id).filter { $0.kind == "folder" }
      trail = []
      space = found
      failure = nil
    } catch {
      failure = L("Could not change where this document is saved.")
    }
  }
}
