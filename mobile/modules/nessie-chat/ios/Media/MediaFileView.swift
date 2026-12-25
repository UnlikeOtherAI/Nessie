import NessieUI
import QuickLook
import SwiftUI

func mediaText(_ key: String) -> String { localizedText(key, table: "Media") }

@MainActor
private func mediaLabels() -> NessieMediaLabels {
  NessieMediaLabels(
    play: mediaText("play"), pause: mediaText("pause"), position: mediaText("position"),
    positionOf: mediaText("positionOf").replacingOccurrences(of: "{{position}}", with: "%1$s")
      .replacingOccurrences(of: "{{length}}", with: "%2$s"),
    speed: mediaText("speed"), mute: mediaText("mute"), unmute: mediaText("unmute"),
    fullScreen: mediaText("fullScreen"), exitFullScreen: mediaText("exitFullScreen"))
}

private struct MediaOutlivesRowKey: EnvironmentKey {
  static let defaultValue = false
}

extension EnvironmentValues {
  /// Whether a recording plays on while its row is scrolled out of sight.
  fileprivate var mediaOutlivesRow: Bool {
    get { self[MediaOutlivesRowKey.self] }
    set { self[MediaOutlivesRowKey.self] = newValue }
  }
}

/// One recording, played where it stands.
struct MediaFileView: View {
  let api: ChatAPI
  let file: MediaFile
  /// Reads it before anybody presses play, so its length shows.
  var eager = false
  /// The address of a still that stands in for a video.
  var posterPath = ""

  @Environment(\.mediaOutlivesRow) private var outlivesRow
  @StateObject private var playback = MediaPlayback()
  @State private var poster: UIImage?

  var body: some View {
    NessieMediaPlayer(
      file.name, kind: file.kind, state: playback.state, labels: mediaLabels(), player: playback.player,
      poster: poster
    ) { playback.perform($0) }
      .environment(\.locale, chatLocale())
      .onAppear { playback.open(file, api: api, eager: eager) }
      .onChange(of: file) { _, next in playback.open(next, api: api, eager: eager) }
      .onDisappear {
        // A full-screen picture stands over this view without ending it.
        if !outlivesRow, !playback.state.isFullScreen { playback.close() }
      }
      .task(id: posterPath) {
        guard !posterPath.isEmpty, poster == nil, let bytes = try? await api.bytes(posterPath) else { return }
        poster = ChatAvatarImages.downsample(bytes, maxPixelSize: 900)
      }
  }
}

/// A copy on this device, opened: sound and video play, and it can be passed on.
private struct MediaFileSheet: View {
  let api: ChatAPI
  let url: URL
  let kind: NessieMediaKind
  @State private var shared: DocsSharedFile?

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      MediaFileView(
        api: api, file: MediaFile(name: url.lastPathComponent, kind: kind, place: .local(url)), eager: true)
      NessieButton(L("Share"), icon: .share, fullWidth: true) {
        MediaPlayback.stop()
        shared = DocsSharedFile(url: url)
      }
    }
    .nessiePageMargin()
    .sheet(item: $shared) { DocsShareSheet(url: $0.url) }
  }
}

private struct FilePreviewModifier: ViewModifier {
  let api: ChatAPI
  @Binding var url: URL?

  private var kind: NessieMediaKind? { url.flatMap { mediaKind(name: $0.lastPathComponent) } }

  func body(content: Content) -> some View {
    content
      .quickLookPreview(Binding(get: { kind == nil ? url : nil }, set: { url = $0 }))
      .nessieSheet(
        url?.lastPathComponent ?? "", isPresented: Binding(get: { kind != nil }, set: { if !$0 { url = nil } })
      ) {
        if let url, let kind { MediaFileSheet(api: api, url: url, kind: kind) }
      }
  }
}

extension View {
  /// Opens a downloaded copy: sound and video in the app's own player, anything else in the system's viewer.
  /// The address turns nil when it is closed, and then the copy may go.
  func filePreview(_ url: Binding<URL?>, api: ChatAPI) -> some View {
    modifier(FilePreviewModifier(api: api, url: url))
  }

  /// A list whose recordings play on while their row is scrolled out of sight, until the screen goes away.
  func keepsMediaPlaying() -> some View {
    environment(\.mediaOutlivesRow, true).onDisappear { MediaPlayback.stopUnlessFullScreen() }
  }
}
