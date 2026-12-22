import Foundation
import NessieUI
import SwiftUI

private func releaseText(_ key: String) -> String {
  localizedText(key, table: "ReleaseNotes")
}

extension InstalledRelease {
  static let current: InstalledRelease = {
    let info = Bundle.main.infoDictionary
    let version = info?["CFBundleShortVersionString"] as? String ?? ""
    let build = info?["CFBundleVersion"] as? String ?? ""
    let notes = nativeStrings.url(forResource: "release-notes.generated", withExtension: "json")
      .flatMap { try? Data(contentsOf: $0) }
      .flatMap { try? JSONDecoder().decode([ChatValue].self, from: $0) }
    return InstalledRelease(version: version, build: build, notes: notes ?? [])
  }()
}

struct InstalledReleasePrompt: ViewModifier {
  @EnvironmentObject private var palette: ChatPalette
  @Environment(\.scenePhase) private var phase
  let user: String?
  private struct Prompt {
    let user: String
    let notes: [ChatValue]
  }
  @State private var prompt: Prompt?

  func body(content: Content) -> some View {
    let active = phase == .active ? user : nil
    // Read the payload here so SwiftUI updates the sheet's content and its
    // presentation together. A separate flag can present an empty first frame.
    let current = prompt
    let presented = Binding(
      get: { current != nil && current?.user == user },
      set: { if !$0 { prompt = nil } })
    content
      .task(id: active) {
        guard let active else { return }
        let added = InstalledRelease.current.claim(user: active)
        if !added.isEmpty { prompt = Prompt(user: active, notes: added) }
      }
      .nessieSheet(releaseText("title"), isPresented: presented,
        subtitle: InstalledRelease.current.version, size: .large) {
        if let current { ReleaseNotesBody(user: current.user, notes: current.notes) }
      }
      .nessieTheme(palette.conversationTheme)
      .environment(\.nessieStrings, palette.conversationStrings)
  }
}

private struct ReleaseNotesBody: View {
  @AppStorage private var muted: Bool
  let notes: [ChatValue]
  @State private var limit = 10

  init(user: String, notes: [ChatValue]) {
    _muted = AppStorage(wrappedValue: false, InstalledRelease.muteKey(user))
    self.notes = notes
  }

  var body: some View {
    NessieSection(footer: releaseText("english")) {
      NessieSwitchRow(releaseText("mute"), isOn: $muted)
    }
    if notes.isEmpty { NessieEmptyState(releaseText("empty"), icon: .announcements) }
    ReleaseEntries(notes: Array(notes.prefix(limit)))
    NessieLoadMore(limit < notes.count ? .more : .finished) { limit += 10 }
  }
}

private struct ReleaseEntries: View {
  let notes: [ChatValue]

  var body: some View {
    ForEach(notes, id: \.id) { note in
      NessieCard {
        NessieCardHeader(note["title"].text, eyebrow: note["date"].text)
        ForEach(Array(note["changes"].items.enumerated()), id: \.offset) { _, line in
          Text(line.text).nessieText(.body, .ink)
        }
      }
      .nessiePageMargin()
    }
  }
}

/// A person can always read the installed snapshot or undo a previous opt-out.
struct NewsReleaseRows: View {
  let api: ChatAPI
  let showsInternal: Bool
  @State private var reading = false
  @State private var readingInternal = false

  var body: some View {
    NessieSection {
      NessieListRow(releaseText("title"), accessory: .chevron) { reading = true }
      if showsInternal {
        NessieListRow(releaseText("internal"), accessory: .chevron) { readingInternal = true }
          .nessieSheet(releaseText("internal"), isPresented: $readingInternal, size: .large) {
            InternalReleaseNotes(api: api)
          }
      }
    }
    .nessieSheet(releaseText("title"), isPresented: $reading,
      subtitle: InstalledRelease.current.version, size: .large) {
      ReleaseNotesBody(user: api.userID, notes: InstalledRelease.current.notes)
    }
  }
}

private struct InternalReleaseNotes: View {
  @ObservedObject var api: ChatAPI
  @State private var notes: [ChatValue] = []
  @State private var before = ""
  @State private var paging: NessiePagingState = .loading
  @State private var attempt = 0

  var body: some View {
    NessieNotice(releaseText("internalAudience")).nessiePageMargin()
    ReleaseEntries(notes: notes)
    NessieLoadMore(paging) { attempt += 1 }
      .task(id: attempt) {
        paging = .loading
        do {
          let path = "/api/v1/billing-platform/news/internal-release-notes"
          let page = try await api.get(path + (before.isEmpty ? "" : "?before=" + before))
          guard api.isActive, !Task.isCancelled else { return }
          notes += page["notes"].items
          before = page["before"].text
          paging = before.isEmpty ? .finished : .more
        } catch {
          guard !Task.isCancelled else { return }
          notes = []
          before = ""
          paging = .failed(releaseText("failed"))
        }
      }
  }
}
