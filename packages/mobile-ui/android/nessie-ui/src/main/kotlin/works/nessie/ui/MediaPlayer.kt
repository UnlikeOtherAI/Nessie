package works.nessie.ui

import android.media.MediaPlayer
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import java.util.Locale

enum class NessieMediaKind { Audio, Video }

sealed interface NessieMediaPhase {
    /** Nothing is loaded. Play asks the host for it. */
    data object Idle : NessieMediaPhase

    data object Loading : NessieMediaPhase

    data object Ready : NessieMediaPhase

    /** A sentence saying what went wrong, in the person's language. */
    data class Failed(val message: String) : NessieMediaPhase
}

/**
 * Where a recording stands. The host reads it from its player and passes it in. [position] and [length] are
 * seconds, [length] is 0 while it is not known, and [aspectRatio] is width over height of the picture.
 */
@Immutable
data class NessieMediaState(
    val phase: NessieMediaPhase = NessieMediaPhase.Idle,
    val isPlaying: Boolean = false,
    val position: Double = 0.0,
    val length: Double = 0.0,
    val speed: Float = 1f,
    val isMuted: Boolean = false,
    val isFullScreen: Boolean = false,
    val aspectRatio: Float? = null,
)

/** What a person asked of the player. The host does it and passes the new state back. */
sealed interface NessieMediaAction {
    data object Play : NessieMediaAction

    data object Pause : NessieMediaAction

    data object Retry : NessieMediaAction

    /** Seconds from the start. */
    data class Seek(val position: Double) : NessieMediaAction

    data class Speed(val speed: Float) : NessieMediaAction

    data class Mute(val muted: Boolean) : NessieMediaAction

    data class FullScreen(val full: Boolean) : NessieMediaAction
}

/** The host's words. In [positionOf], `%1$s` is the position and `%2$s` the length, as they are spoken. */
@Immutable
class NessieMediaLabels(
    val play: String,
    val pause: String,
    val position: String,
    val positionOf: String,
    val speed: String,
    val mute: String,
    val unmute: String,
    val fullScreen: String,
    val exitFullScreen: String,
)

private const val WIDE_PICTURE = 16f / 9f

/**
 * A recording that plays where it stands: a voice note, a call, a video. The host owns the player, its bytes
 * and who may read them; this draws the picture and the controls. [player] draws the picture of a video, and
 * is passed only once it is prepared. [poster] stands in until then.
 */
@Composable
fun NessieMediaPlayer(
    title: String,
    kind: NessieMediaKind,
    state: NessieMediaState,
    labels: NessieMediaLabels,
    onAction: (NessieMediaAction) -> Unit,
    modifier: Modifier = Modifier,
    player: MediaPlayer? = null,
    poster: ImageBitmap? = null,
    locale: Locale = Locale.getDefault(),
) {
    Column(modifier, verticalArrangement = Arrangement.spacedBy(NessieSpace.s4)) {
        val phase = state.phase
        when {
            phase is NessieMediaPhase.Failed -> {
                MediaName(title)
                NessieErrorState(phase.message, layout = NessieStateLayout.Inline) {
                    onAction(NessieMediaAction.Retry)
                }
            }
            kind == NessieMediaKind.Video -> {
                Picture(title, state, labels, player, poster, onAction)
                if (phase == NessieMediaPhase.Ready) MediaControls(title, kind, state, labels, locale, onAction)
            }
            else -> {
                MediaName(title)
                MediaControls(title, kind, state, labels, locale, onAction)
            }
        }
    }
    if (state.isFullScreen) FullScreen(title, state, labels, player, locale, onAction)
}

@Composable
private fun MediaName(title: String, modifier: Modifier = Modifier) {
    NessieText(
        title, modifier, role = NessieTextRole.CaptionStrong, color = NessieColorRole.InkMuted, maxLines = 1,
        overflow = TextOverflow.MiddleEllipsis,
    )
}

private fun toggle(state: NessieMediaState): NessieMediaAction =
    if (state.isPlaying) NessieMediaAction.Pause else NessieMediaAction.Play

/** The picture where it stands. A press anywhere on it plays or pauses. */
@Composable
private fun Picture(
    title: String, state: NessieMediaState, labels: NessieMediaLabels, player: MediaPlayer?, poster: ImageBitmap?,
    onAction: (NessieMediaAction) -> Unit,
) {
    val palette = LocalNessiePalette.current
    val loading = state.phase == NessieMediaPhase.Loading
    val doing = when {
        loading -> LocalNessieStrings.current.loading
        state.isPlaying -> labels.pause
        else -> labels.play
    }
    NessiePressable(
        { onAction(toggle(state)) },
        Modifier
            .heightIn(max = NessieSize.mediaHeight)
            .aspectRatio(state.aspectRatio ?: WIDE_PICTURE)
            .clip(RoundedCornerShape(NessieRadius.md))
            .background(Color.Black),
        feedback = NessieFeedback.Fade,
        enabled = !loading,
        label = "$doing, $title",
        contentAlignment = Alignment.Center,
    ) {
        if (state.phase == NessieMediaPhase.Ready) {
            MediaPicture(if (state.isFullScreen) null else player, Modifier.fillMaxSize())
        } else if (poster != null) {
            Image(poster, contentDescription = null, Modifier.fillMaxSize(), contentScale = ContentScale.Fit)
        }
        if (loading) {
            NessieActivityIndicator(Color.White, diameter = NessieSize.iconXl)
        } else if (!state.isPlaying) {
            Box(
                Modifier.size(NessieSize.fab).background(palette.accent, CircleShape),
                contentAlignment = Alignment.Center,
            ) {
                NessieIcon(NessieIconName.Play, size = NessieIconSize.Xl, tint = palette.onAccent)
            }
        }
    }
}

@Composable
private fun FullScreen(
    title: String, state: NessieMediaState, labels: NessieMediaLabels, player: MediaPlayer?, locale: Locale,
    onAction: (NessieMediaAction) -> Unit,
) {
    val leave = { onAction(NessieMediaAction.FullScreen(false)) }
    Dialog(leave, DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false)) {
        Column(Modifier.fillMaxSize().background(LocalNessiePalette.current.surface).safeDrawingPadding()) {
            Row(
                Modifier.fillMaxWidth().padding(horizontal = NessieSpace.s16),
                horizontalArrangement = Arrangement.spacedBy(NessieSpace.s8),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                MediaName(title, Modifier.weight(1f))
                NessieIconButton(NessieIconName.Collapse, labels.exitFullScreen, leave)
            }
            NessiePressable(
                { onAction(toggle(state)) },
                Modifier.weight(1f).fillMaxWidth().background(Color.Black),
                feedback = NessieFeedback.Fade,
                label = "${if (state.isPlaying) labels.pause else labels.play}, $title",
                contentAlignment = Alignment.Center,
            ) {
                MediaPicture(player, Modifier.aspectRatio(state.aspectRatio ?: WIDE_PICTURE))
            }
            MediaControls(
                title, NessieMediaKind.Video, state, labels, locale, onAction,
                Modifier.padding(horizontal = NessieSpace.s16, vertical = NessieSpace.s8),
            )
        }
    }
}
