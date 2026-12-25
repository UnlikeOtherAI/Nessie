package works.nessie.ui.gallery

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import works.nessie.ui.NessieMediaAction
import works.nessie.ui.NessieMediaKind
import works.nessie.ui.NessieMediaLabels
import works.nessie.ui.NessieMediaPhase
import works.nessie.ui.NessieMediaPlayer
import works.nessie.ui.NessieMediaState

/** The words a host passes to the player. */
private val mediaLabels = NessieMediaLabels(
    play = "Play", pause = "Pause", position = "Position", positionOf = "%1\$s of %2\$s", speed = "Speed",
    mute = "Mute", unmute = "Unmute", fullScreen = "Full screen", exitFullScreen = "Leave full screen",
)

/** Answers the controls without a player, so each state can be tried here. */
@Composable
internal fun MediaSpecimen(title: String, kind: NessieMediaKind, start: NessieMediaState) {
    var state by remember { mutableStateOf(start) }
    NessieMediaPlayer(title, kind, state, mediaLabels, { action ->
        state = when (action) {
            NessieMediaAction.Play -> state.copy(phase = NessieMediaPhase.Ready, isPlaying = true)
            NessieMediaAction.Pause -> state.copy(isPlaying = false)
            NessieMediaAction.Retry -> state.copy(phase = NessieMediaPhase.Loading)
            is NessieMediaAction.Seek -> state.copy(position = action.position)
            is NessieMediaAction.Speed -> state.copy(speed = action.speed)
            is NessieMediaAction.Mute -> state.copy(isMuted = action.muted)
            is NessieMediaAction.FullScreen -> state.copy(isFullScreen = action.full)
        }
    })
}
