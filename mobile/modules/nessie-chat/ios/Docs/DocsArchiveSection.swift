import NessieUI
import SwiftUI

/// What an archive holds, read without unpacking it; a person who may write can unpack it beside itself.
struct DocsArchiveSection: View {
  let api: ChatAPI
  let page: DocsPage
  let version: DocsVersion
  let writable: Bool
  let extracted: () -> Void

  @State private var phase: NessieLoadPhase<ChatValue> = .loading
  @State private var entry: Entry?
  @State private var busy = false
  @State private var toast: NessieToast?
  @State private var revision = 0

  struct Entry: Identifiable {
    let id: String
    let text: String
    let truncated: Bool
  }

  var body: some View {
    VStack(spacing: NessieSpace.s16) {
      if writable {
        NessieButton(docsText("action.unarchive"), icon: .unfold, fullWidth: true, isLoading: busy) {
          Task { await unarchive() }
        }
        .nessiePageMargin()
      }
      NessieLoadState(phase, skeleton: .list, retry: { revision += 1 }, content: listed)
    }
    .nessieSheet(entry?.id ?? "", isPresented: showing, size: .large) {
      if let entry {
        if entry.truncated { NessieNotice(docsText("archive.truncated"), tone: .info) }
        Text(verbatim: entry.text)
          .font(.system(.footnote, design: .monospaced))
          .textSelection(.enabled)
          .frame(maxWidth: .infinity, alignment: .leading)
          .nessiePageMargin()
      }
    }
    .nessieToast($toast)
    .task(id: revision) { await reload() }
  }

  private var showing: Binding<Bool> {
    Binding(get: { entry != nil }, set: { if !$0 { entry = nil } })
  }

  @ViewBuilder private func listed(_ archive: ChatValue) -> some View {
    if archive["tooLarge"].yes {
      NessieNotice(docsText("archive.tooLarge"), tone: .info)
    } else {
      NessieSection(docsText("archive.title")) {
        ForEach(archive["entries"].items.filter { !$0["isDirectory"].yes }, id: \.entryName) { item in
          if item["isText"].yes {
            NessieListRow(
              item["name"].text, subtitle: DocsFiles.size(String(item["size"].count)),
              leading: .icon(.fileText), accessory: .chevron
            ) { Task { await open(item["name"].text) } }
          } else {
            NessieListRow(
              item["name"].text, subtitle: DocsFiles.size(String(item["size"].count)), leading: .icon(.file))
          }
        }
      }
    }
  }

  @MainActor private func reload() async {
    if case .loaded = phase {} else { phase = .loading }
    do {
      let archive = try await DocsAPI.archive(api, page: page, version: version)
      guard !Task.isCancelled, api.isActive else { return }
      phase = .loaded(archive)
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      phase = .failed((error as? ChatFailure)?.message ?? docsText("archive.error"))
    }
  }

  @MainActor private func open(_ name: String) async {
    do {
      let read = try await DocsAPI.archiveEntry(api, page: page, version: version, name: name)
      entry = Entry(id: name, text: read["text"].text, truncated: read["truncated"].yes)
    } catch {
      toast = NessieToast((error as? ChatFailure)?.message ?? docsText("archive.error"))
    }
  }

  @MainActor private func unarchive() async {
    guard !busy else { return }
    busy = true
    defer { busy = false }
    do {
      try await DocsAPI.unarchive(api, page: page, version: version)
      toast = NessieToast(docsText("toast.unarchived"))
      extracted()
    } catch {
      toast = NessieToast((error as? ChatFailure)?.message ?? docsText("error.unarchive"))
    }
  }
}

private extension ChatValue {
  /// An archive entry is named by its path inside the archive.
  var entryName: String { self["name"].text }
}
