import AVFoundation
import Combine
import NessieUI
import OSLog
import SwiftUI
#if canImport(NessieVoiceCall)
import NessieVoiceCall
#endif

/// Plays one recording for one view. Bytes come through the app's own download and stay in a private folder that
/// goes away with the player. One recording plays at a time, and none beside a call, in the background or after
/// the account has changed.
@MainActor
final class MediaPlayback: ObservableObject {
  private struct Unplayable: Error {}
  private struct Prepared {
    let asset: AVURLAsset
    let length: Double
    let aspectRatio: Double?
  }

  /// What has to be given back, whichever way the view goes away.
  private final class Held {
    var player: AVPlayer?
    var ticker: Any?
    var folder: URL?

    func release() {
      player?.pause()
      if let ticker { player?.removeTimeObserver(ticker) }
      ticker = nil
      player = nil
      if let folder { DocsFiles.remove(folder) }
      folder = nil
    }

    deinit { release() }
  }

  private static let log = Logger(subsystem: "com.unlikeotherai.nessie", category: "media")
  private static weak var current: MediaPlayback?

  @Published private(set) var state = NessieMediaState()
  @Published private(set) var player: AVPlayer?
  private var api: ChatAPI?
  private var file: MediaFile?
  private let held = Held()
  private var loading: Task<Void, Never>?
  private var watches: Set<AnyCancellable> = []
  private var seeks = 0
  private var ownsAudio = false
  /// Whether it plays once it has been read.
  private var wanted = false

  static func stop() { current?.pause() }

  /// For a screen that is leaving while its rows are not told. A full-screen picture is not a new screen.
  static func stopUnlessFullScreen() {
    if current?.state.isFullScreen == false { stop() }
  }

  /// Names the recording. `eager` reads it at once, so its length shows before anybody presses play.
  func open(_ file: MediaFile, api: ChatAPI, eager: Bool) {
    guard file != self.file || api !== self.api else { return }
    close()
    self.file = file
    self.api = api
    if eager { load(thenPlay: false) }
  }

  func close() {
    loading?.cancel()
    loading = nil
    pause()
    watches = []
    player = nil
    held.release()
    file = nil
    state = NessieMediaState()
  }

  func perform(_ action: NessieMediaAction) {
    switch action {
    case .play: if player == nil { load(thenPlay: true) } else { play() }
    case .pause: pause()
    case .retry:
      if player == nil { load(thenPlay: true) } else {
        state.phase = .ready
        play()
      }
    case .seek(let position): seek(position)
    case .speed(let speed):
      state.speed = speed
      if state.isPlaying { player?.rate = Float(speed) }
    case .mute(let muted):
      state.isMuted = muted
      player?.isMuted = muted
    case .fullScreen(let full): state.isFullScreen = full
    }
  }

  private func play() {
    guard let player, api?.isActive == true else { return close() }
    guard !CallRingSound.agentCallLive else {
      state.phase = .failed(mediaText("inCall"))
      return
    }
    takeTurn()
    takeAudio()
    if state.length > 0, state.position >= state.length - 0.05 { seek(0) }
    player.playImmediately(atRate: Float(state.speed))
    state.isPlaying = true
  }

  private func takeTurn() {
    if Self.current !== self { Self.current?.pause() }
    Self.current = self
  }

  /// Stops it, and stops one that is still being read from starting by itself.
  func pause() {
    wanted = false
    player?.pause()
    state.isPlaying = false
    if Self.current === self { Self.current = nil }
    leaveAudio()
  }

  private func seek(_ position: Double) {
    state.position = position
    seeks += 1
    player?.seek(
      to: CMTime(seconds: position, preferredTimescale: 600), toleranceBefore: .zero, toleranceAfter: .zero
    ) { [weak self] _ in
      Task { @MainActor in self?.seeks -= 1 }
    }
  }

  // MARK: Reading

  private func load(thenPlay: Bool) {
    guard let file, let api, state.phase != .loading else { return }
    watches = []
    player = nil
    state.phase = .loading
    if thenPlay {
      takeTurn()
      wanted = true
    }
    loading = Task {
      do {
        let url = try await read(file, api)
        let prepared = try await Self.prepare(url, kind: file.kind)
        guard !Task.isCancelled, api.isActive else { return }
        show(prepared)
        if wanted, UIApplication.shared.applicationState != .background { play() }
      } catch {
        guard !Task.isCancelled, api.isActive else { return }
        held.release()
        state.phase = .failed(mediaText(error is Unplayable ? "unsupported" : "failed"))
      }
    }
  }

  private func read(_ file: MediaFile, _ api: ChatAPI) async throws -> URL {
    let made = try DocsFiles.temporaryFolder()
    held.release()
    held.folder = made
    var url = made.appendingPathComponent(mediaCopyName(file.name, mime: file.mime))
    switch file.place {
    case .server(let path): try await api.download(path, to: url)
    case .local(let copy): url = copy
    }
    return await Self.playable(url, in: made)
  }

  /// The same file, or a voice note's packets in a file this system opens.
  private nonisolated static func playable(_ url: URL, in folder: URL) async -> URL {
    guard let bytes = try? Data(contentsOf: url, options: .mappedIfSafe), let sound = OggOpus.coreAudio(bytes) else {
      return url
    }
    let moved = folder.appendingPathComponent("voice.caf")
    do {
      try sound.write(to: moved, options: [.atomic, .completeFileProtection])
      return moved
    } catch {
      return url
    }
  }

  private nonisolated static func prepare(_ url: URL, kind: NessieMediaKind) async throws -> Prepared {
    let asset = AVURLAsset(url: url)
    guard let (plays, length) = try? await asset.load(.isPlayable, .duration), plays else { throw Unplayable() }
    var ratio: Double?
    if kind == .video, let track = try? await asset.loadTracks(withMediaType: .video).first,
      let (size, turn) = try? await track.load(.naturalSize, .preferredTransform) {
      let shown = CGRect(origin: .zero, size: size).applying(turn)
      if shown.height != 0 { ratio = abs(shown.width / shown.height) }
    }
    return Prepared(asset: asset, length: length.seconds.isFinite ? length.seconds : 0, aspectRatio: ratio)
  }

  private func show(_ prepared: Prepared) {
    let item = AVPlayerItem(asset: prepared.asset)
    // Speech keeps its pitch at every speed.
    item.audioTimePitchAlgorithm = .timeDomain
    let player = AVPlayer(playerItem: item)
    player.isMuted = state.isMuted
    held.player = player
    held.ticker = player.addPeriodicTimeObserver(
      forInterval: CMTime(value: 1, timescale: 4), queue: .main
    ) { [weak self] time in
      MainActor.assumeIsolated {
        guard let self, self.state.isPlaying else { return }
        guard self.api?.isActive == true else { return self.close() }
        if self.seeks == 0 { self.state.position = time.seconds }
      }
    }
    watch(player, item)
    self.player = player
    state.phase = .ready
    state.length = prepared.length
    state.aspectRatio = prepared.aspectRatio
  }

  private func watch(_ player: AVPlayer, _ item: AVPlayerItem) {
    // The system pauses a player too: for a phone call, or when headphones are pulled out.
    player.publisher(for: \.rate).receive(on: DispatchQueue.main).sink { [weak self, weak player] _ in
      guard let self, let player, player === self.player else { return }
      if player.rate == 0, self.state.isPlaying { self.pause() }
    }.store(in: &watches)
    item.publisher(for: \.status).receive(on: DispatchQueue.main).sink { [weak self] status in
      guard let self, status == .failed else { return }
      self.pause()
      self.player = nil
      self.state.isFullScreen = false
      self.state.phase = .failed(mediaText("unsupported"))
    }.store(in: &watches)
    let center = NotificationCenter.default
    center.publisher(for: Notification.Name.AVPlayerItemDidPlayToEndTime, object: item)
      .receive(on: DispatchQueue.main)
      .sink { [weak self] _ in
        guard let self else { return }
        self.state.position = self.state.length
        self.pause()
      }.store(in: &watches)
    center.publisher(for: UIApplication.didEnterBackgroundNotification)
      .sink { [weak self] _ in self?.pause() }.store(in: &watches)
#if canImport(NessieVoiceCall)
    VoiceCallController.shared.objectWillChange.receive(on: DispatchQueue.main).sink { [weak self] _ in
      if CallRingSound.agentCallLive, self?.state.isPlaying == true { self?.pause() }
    }.store(in: &watches)
#endif
  }

  // MARK: The device's audio

  /// Heard with the ringer off, as any recording is.
  private func takeAudio() {
    do {
      let session = AVAudioSession.sharedInstance()
      try session.setCategory(.playback, mode: file?.kind == .video ? .moviePlayback : .spokenAudio)
      try session.setActive(true)
      ownsAudio = true
    } catch {
      Self.log.error("The audio session refused a recording: \(error.localizedDescription, privacy: .public)")
    }
  }

  private func leaveAudio() {
    guard ownsAudio else { return }
    ownsAudio = false
    // A call that has started owns the audio until it ends.
    guard !CallRingSound.agentCallLive else { return }
    do {
      try AVAudioSession.sharedInstance().setActive(false, options: .notifyOthersOnDeactivation)
    } catch {
      Self.log.error("The audio session stayed active: \(error.localizedDescription, privacy: .public)")
    }
  }
}
