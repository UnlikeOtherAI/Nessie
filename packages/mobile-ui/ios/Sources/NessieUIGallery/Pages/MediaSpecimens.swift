import NessieUI
import SwiftUI

/// The words a host passes to the player.
private let mediaLabels = NessieMediaLabels(
  play: "Play", pause: "Pause", position: "Position", positionOf: "%1$s of %2$s", speed: "Speed", mute: "Mute",
  unmute: "Unmute", fullScreen: "Full screen", exitFullScreen: "Leave full screen")

/// Answers the controls without a player, so each state can be tried here.
struct MediaSpecimen: View {
  let title: String
  let kind: NessieMediaKind
  @State var state: NessieMediaState

  var body: some View {
    NessieMediaPlayer(title, kind: kind, state: state, labels: mediaLabels) { action in
      switch action {
      case .play:
        state.phase = .ready
        state.isPlaying = true
      case .pause: state.isPlaying = false
      case .retry: state.phase = .loading
      case .seek(let position): state.position = position
      case .speed(let speed): state.speed = speed
      case .mute(let muted): state.isMuted = muted
      case .fullScreen(let full): state.isFullScreen = full
      }
    }
  }
}
