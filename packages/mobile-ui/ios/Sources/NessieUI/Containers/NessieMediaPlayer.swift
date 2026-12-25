import AVFoundation
import SwiftUI
import UIKit

public enum NessieMediaKind: String, CaseIterable, Sendable {
  case audio, video
}

/// Where a recording stands. The host reads it from its player and passes it in.
public struct NessieMediaState: Equatable, Sendable {
  public enum Phase: Equatable, Sendable {
    /// Nothing is loaded. Play asks the host for it.
    case idle
    case loading
    case ready
    /// A sentence saying what went wrong, in the person's language.
    case failed(String)
  }

  public var phase: Phase
  public var isPlaying: Bool
  /// Seconds.
  public var position: Double
  /// Seconds, or 0 while it is not known.
  public var length: Double
  public var speed: Double
  public var isMuted: Bool
  public var isFullScreen: Bool
  /// Width over height of the picture, once known.
  public var aspectRatio: Double?

  public init(
    phase: Phase = .idle, isPlaying: Bool = false, position: Double = 0, length: Double = 0, speed: Double = 1,
    isMuted: Bool = false, isFullScreen: Bool = false, aspectRatio: Double? = nil
  ) {
    self.phase = phase
    self.isPlaying = isPlaying
    self.position = position
    self.length = length
    self.speed = speed
    self.isMuted = isMuted
    self.isFullScreen = isFullScreen
    self.aspectRatio = aspectRatio
  }
}

/// What a person asked of the player. The host does it and passes the new state back.
public enum NessieMediaAction: Equatable, Sendable {
  case play, pause, retry
  /// Seconds from the start.
  case seek(Double)
  case speed(Double)
  case mute(Bool)
  case fullScreen(Bool)
}

/// The host's words for the player.
public struct NessieMediaLabels: Sendable {
  let play: String
  let pause: String
  let position: String
  let positionOf: String
  let speed: String
  let mute: String
  let unmute: String
  let fullScreen: String
  let exitFullScreen: String

  /// In `positionOf`, `%1$s` is the position and `%2$s` the length, as they are spoken.
  public init(
    play: String, pause: String, position: String, positionOf: String, speed: String, mute: String, unmute: String,
    fullScreen: String, exitFullScreen: String
  ) {
    self.play = play
    self.pause = pause
    self.position = position
    self.positionOf = positionOf
    self.speed = speed
    self.mute = mute
    self.unmute = unmute
    self.fullScreen = fullScreen
    self.exitFullScreen = exitFullScreen
  }
}

/// A recording that plays where it stands: a voice note, a call, a video. The host owns the player, its
/// bytes and who may read them; this draws the picture and the controls.
public struct NessieMediaPlayer: View {
  @Environment(\.nessiePalette) private var palette
  @Environment(\.nessieStrings) private var strings
  private let title: String
  private let kind: NessieMediaKind
  private let state: NessieMediaState
  private let labels: NessieMediaLabels
  private let player: AVPlayer?
  private let poster: UIImage?
  private let onAction: (NessieMediaAction) -> Void

  /// `player` draws the picture of a video once there is one. `poster` stands in until then.
  public init(
    _ title: String, kind: NessieMediaKind, state: NessieMediaState, labels: NessieMediaLabels,
    player: AVPlayer? = nil, poster: UIImage? = nil, onAction: @escaping (NessieMediaAction) -> Void
  ) {
    self.title = title
    self.kind = kind
    self.state = state
    self.labels = labels
    self.player = player
    self.poster = poster
    self.onAction = onAction
  }

  public var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s4) {
      if case .failed(let message) = state.phase {
        name
        NessieErrorState(message, layout: .inline) { onAction(.retry) }
      } else if kind == .video {
        picture
          .aspectRatio(state.aspectRatio ?? 16 / 9, contentMode: .fit)
          .frame(maxHeight: NessieSize.mediaHeight)
          .clipShape(RoundedRectangle.nessie(NessieRadius.md))
        if state.phase == .ready { controls }
      } else {
        name
        controls
      }
    }
    .fullScreenCover(isPresented: Binding(get: { state.isFullScreen }, set: { onAction(.fullScreen($0)) })) { cover }
  }

  private var name: some View {
    Text(title).nessieText(.captionStrong, .inkMuted).lineLimit(1).truncationMode(.middle)
  }

  private var controls: some View {
    MediaControls(title: title, kind: kind, state: state, labels: labels, onAction: onAction)
  }

  private var toggle: NessieMediaAction { state.isPlaying ? .pause : .play }

  /// The picture where it stands. A press anywhere on it plays or pauses.
  private var picture: some View {
    Button { onAction(toggle) } label: {
      ZStack {
        Color.black
        if state.phase == .ready {
          MediaPicture(player: state.isFullScreen ? nil : player)
        } else if let poster {
          Image(uiImage: poster).resizable().scaledToFit()
        }
        if state.phase == .loading {
          ProgressView().controlSize(.large).tint(.white)
        } else if !state.isPlaying {
          MediaPlayMark()
        }
      }
      .contentShape(Rectangle())
    }
    .buttonStyle(.nessieFade)
    .disabled(state.phase == .loading)
    .accessibilityLabel(title)
    .accessibilityValue(state.phase == .loading ? strings.loading : "")
    .accessibilityHint(state.isPlaying ? labels.pause : labels.play)
  }

  private var cover: some View {
    VStack(spacing: NessieSpace.s0) {
      HStack(spacing: NessieSpace.s8) {
        name
        Spacer(minLength: NessieSpace.s0)
        NessieIconButton(.collapse, label: labels.exitFullScreen) { onAction(.fullScreen(false)) }
      }
      .padding(.horizontal, NessieSpace.s16)
      ZStack {
        Color.black
        MediaPicture(player: player)
      }
      .contentShape(Rectangle())
      .onTapGesture { onAction(toggle) }
      .accessibilityElement()
      .accessibilityLabel(title)
      controls.padding(.horizontal, NessieSpace.s16).padding(.vertical, NessieSpace.s8)
    }
    .background(palette.surface)
  }
}

private struct MediaPlayMark: View {
  @Environment(\.nessiePalette) private var palette

  var body: some View {
    NessieIcon(.play, size: .xl)
      .foregroundStyle(palette.onAccent)
      .frame(width: NessieSize.fab, height: NessieSize.fab)
      .background(palette.accent, in: Circle())
  }
}

private struct MediaControls: View {
  @Environment(\.locale) private var locale
  let title: String
  let kind: NessieMediaKind
  let state: NessieMediaState
  let labels: NessieMediaLabels
  let onAction: (NessieMediaAction) -> Void
  /// Where a finger holds the track. The player moves when it lets go.
  @State private var held: Double?

  var body: some View {
    let position = held ?? state.position
    HStack(alignment: .top, spacing: NessieSpace.s8) {
      if state.phase == .loading {
        NessieSpinner().frame(width: NessieSize.touchTarget, height: NessieSize.touchTarget)
      } else {
        NessieIconButton(
          state.isPlaying ? .pause : .play, label: state.isPlaying ? labels.pause : labels.play, variant: .filled
        ) { onAction(state.isPlaying ? .pause : .play) }
          .accessibilityHint(title)
      }
      VStack(alignment: .leading, spacing: NessieSpace.s0) {
        MediaTrack(position: position, length: state.length, held: $held) { onAction(.seek($0)) }
          .accessibilityLabel(labels.position)
          .accessibilityValue(spoken(position))
        HStack(spacing: NessieSpace.s0) {
          Text(mediaTime(position) + " / " + mediaTime(state.length))
            .nessieText(.caption, .inkMuted).monospacedDigit()
            .environment(\.layoutDirection, .leftToRight)
            .accessibilityHidden(true)
          Spacer(minLength: NessieSpace.s0)
          speed
          NessieIconButton(
            state.isMuted ? .soundOff : .soundOn, label: state.isMuted ? labels.unmute : labels.mute, size: .compact
          ) { onAction(.mute(!state.isMuted)) }
          if kind == .video, !state.isFullScreen {
            NessieIconButton(.expand, label: labels.fullScreen, size: .compact) { onAction(.fullScreen(true)) }
          }
        }
      }
    }
  }

  private func spoken(_ position: Double) -> String {
    labels.positionOf
      .replacingOccurrences(of: "%1$s", with: mediaSpokenTime(position, locale: locale))
      .replacingOccurrences(of: "%2$s", with: mediaSpokenTime(state.length, locale: locale))
  }

  private var speed: some View {
    let text = mediaSpeedText(state.speed, locale: locale)
    return NessieMenu(
      items: mediaSpeeds.map { speed in
        NessieMenuItem(mediaSpeedText(speed, locale: locale), selected: speed == state.speed) {
          onAction(.speed(speed))
        }
      }
    ) {
      Text(text).nessieText(.captionStrong, .ink)
        .frame(minWidth: NessieSize.touchTarget, minHeight: NessieSize.touchTarget)
        .contentShape(Rectangle())
    }
    .accessibilityLabel(labels.speed)
    .accessibilityValue(text)
  }
}

/// The recording from its start to its end, always left to right, with a thumb to drag.
private struct MediaTrack: View {
  @Environment(\.nessiePalette) private var palette
  let position: Double
  let length: Double
  @Binding var held: Double?
  let seek: (Double) -> Void
  @State private var width: CGFloat = 0

  var body: some View {
    let fraction = mediaFraction(position, length: length)
    ZStack(alignment: .leading) {
      Capsule().fill(palette.surfacePressed).frame(height: NessieSpace.s4)
      Capsule().fill(palette.accent).frame(width: width * fraction, height: NessieSpace.s4)
      Circle().fill(palette.accent).frame(width: NessieSpace.s12, height: NessieSpace.s12)
        .offset(x: (width - NessieSpace.s12) * fraction)
    }
    .frame(maxWidth: .infinity, minHeight: NessieSize.touchTarget)
    .contentShape(Rectangle())
    .onGeometryChange(for: CGFloat.self, of: \.size.width) { width = $0 }
    .gesture(
      SpatialTapGesture().onEnded { seek(mediaPosition(at: $0.location.x, width: width, length: length)) }
    )
    .highPriorityGesture(
      DragGesture(minimumDistance: NessieSpace.s4)
        .onChanged { held = mediaPosition(at: $0.location.x, width: width, length: length) }
        .onEnded { value in
          held = nil
          seek(mediaPosition(at: value.location.x, width: width, length: length))
        }
    )
    .environment(\.layoutDirection, .leftToRight)
    .allowsHitTesting(length > 0)
    .accessibilityElement()
    .accessibilityAdjustableAction { direction in
      guard length > 0 else { return }
      let step = mediaStep(length: length)
      switch direction {
      case .increment: seek(mediaPosition(position + step, length: length))
      case .decrement: seek(mediaPosition(position - step, length: length))
      @unknown default: break
      }
    }
  }
}

/// The player's own picture. One layer draws at a time, so the one behind a full-screen picture has none.
private struct MediaPicture: UIViewRepresentable {
  let player: AVPlayer?

  final class Layer: UIView {
    override static var layerClass: AnyClass { AVPlayerLayer.self }
    var picture: AVPlayerLayer? { layer as? AVPlayerLayer }
  }

  func makeUIView(context: Context) -> Layer {
    let view = Layer()
    view.isUserInteractionEnabled = false
    view.picture?.videoGravity = .resizeAspect
    view.picture?.player = player
    return view
  }

  func updateUIView(_ view: Layer, context: Context) {
    if view.picture?.player !== player { view.picture?.player = player }
  }
}
