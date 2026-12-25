package works.nessie.ui

import android.graphics.SurfaceTexture
import android.media.MediaPlayer
import android.view.Surface
import android.view.TextureView
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.sizeIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.BiasAlignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.semantics.ProgressBarRangeInfo
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.progressBarRangeInfo
import androidx.compose.ui.semantics.setProgress
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.viewinterop.AndroidView
import java.util.Locale
import kotlin.math.abs

/** Internal: play, the track, the clock, speed, sound and full screen. */
@Composable
internal fun MediaControls(
    title: String, kind: NessieMediaKind, state: NessieMediaState, labels: NessieMediaLabels, locale: Locale,
    onAction: (NessieMediaAction) -> Unit, modifier: Modifier = Modifier,
) {
    // Where a finger holds the track. The player moves when it lets go.
    var held by remember { mutableStateOf<Double?>(null) }
    val position = held ?: state.position
    Row(modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(NessieSpace.s8)) {
        if (state.phase == NessieMediaPhase.Loading) {
            val loading = LocalNessieStrings.current.loading
            Box(
                Modifier.size(NessieSize.touchTarget).clearAndSetSemantics { contentDescription = "$loading, $title" },
                contentAlignment = Alignment.Center,
            ) { NessieActivityIndicator(LocalNessiePalette.current.inkSubtle) }
        } else {
            val name = if (state.isPlaying) labels.pause else labels.play
            NessieIconButton(
                if (state.isPlaying) NessieIconName.Pause else NessieIconName.Play, "$name, $title",
                { onAction(if (state.isPlaying) NessieMediaAction.Pause else NessieMediaAction.Play) },
                variant = NessieIconButtonVariant.Filled,
            )
        }
        Column(Modifier.weight(1f)) {
            val spoken = labels.positionOf
                .replace("%1\$s", mediaSpokenTime(position, locale))
                .replace("%2\$s", mediaSpokenTime(state.length, locale))
            MediaTrack(position, state.length, labels.position, spoken, { held = it }) {
                onAction(NessieMediaAction.Seek(it))
            }
            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Clock(position, state.length, Modifier.weight(1f))
                Speed(state.speed, labels.speed, locale, onAction)
                NessieIconButton(
                    if (state.isMuted) NessieIconName.SoundOff else NessieIconName.SoundOn,
                    if (state.isMuted) labels.unmute else labels.mute,
                    { onAction(NessieMediaAction.Mute(!state.isMuted)) },
                    size = NessieButtonSize.Compact,
                )
                if (kind == NessieMediaKind.Video && !state.isFullScreen) {
                    NessieIconButton(
                        NessieIconName.Expand, labels.fullScreen, { onAction(NessieMediaAction.FullScreen(true)) },
                        size = NessieButtonSize.Compact,
                    )
                }
            }
        }
    }
}

/** A clock reads left to right in every language. The track beside it speaks for it. */
@Composable
private fun Clock(position: Double, length: Double, modifier: Modifier) {
    Box(modifier.clearAndSetSemantics {}) {
        CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Ltr) {
            NessieText(
                "${mediaTime(position)} / ${mediaTime(length)}", role = NessieTextRole.Caption,
                color = NessieColorRole.InkMuted, tabularNumbers = true,
            )
        }
    }
}

@Composable
private fun Speed(speed: Float, label: String, locale: Locale, onAction: (NessieMediaAction) -> Unit) {
    val text = mediaSpeedText(speed, locale)
    val choices = mediaSpeeds.map { choice ->
        NessieMenuItem(mediaSpeedText(choice, locale), isSelected = choice == speed) {
            onAction(NessieMediaAction.Speed(choice))
        }
    }
    NessieMenu(listOf(choices), "$label, $text") {
        Box(
            Modifier.sizeIn(minWidth = NessieSize.touchTarget, minHeight = NessieSize.touchTarget),
            contentAlignment = Alignment.Center,
        ) { NessieText(text, role = NessieTextRole.CaptionStrong) }
    }
}

/** The recording from its start to its end, always left to right, with a thumb to drag. */
@Composable
private fun MediaTrack(
    position: Double, length: Double, label: String, spoken: String, onHold: (Double?) -> Unit,
    onSeek: (Double) -> Unit,
) {
    val palette = LocalNessiePalette.current
    val seek by rememberUpdatedState(onSeek)
    val hold by rememberUpdatedState(onHold)
    val fraction = mediaFraction(position, length)
    val shape = RoundedCornerShape(NessieRadius.full)
    val gestures = if (length <= 0) Modifier else Modifier
        .pointerInput(length) {
            detectTapGestures { seek(mediaPositionAt(it.x, size.width.toFloat(), length)) }
        }
        .pointerInput(length) {
            var at = 0.0
            detectHorizontalDragGestures(
                onDragEnd = {
                    hold(null)
                    seek(at)
                },
                onDragCancel = { hold(null) },
            ) { change, _ ->
                change.consume()
                at = mediaPositionAt(change.position.x, size.width.toFloat(), length)
                hold(at)
            }
        }
    CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Ltr) {
        Box(
            Modifier
                .fillMaxWidth()
                .height(NessieSize.touchTarget)
                .then(gestures)
                .clearAndSetSemantics {
                    contentDescription = label
                    stateDescription = spoken
                    progressBarRangeInfo = ProgressBarRangeInfo(fraction, 0f..1f)
                    if (length > 0) setProgress { wanted ->
                        seek(mediaStepped(position, wanted, length))
                        true
                    }
                },
            contentAlignment = Alignment.CenterStart,
        ) {
            Box(Modifier.fillMaxWidth().height(NessieSpace.s4).background(palette.surfacePressed, shape))
            Box(Modifier.fillMaxWidth(fraction).height(NessieSpace.s4).background(palette.accent, shape))
            Box(
                Modifier.align(BiasAlignment(fraction * 2 - 1, 0f))
                    .size(NessieSpace.s12).background(palette.accent, CircleShape),
            )
        }
    }
}

/**
 * Where a screen reader's request lands. A swipe asks for a twentieth of the recording, which is too little to
 * hear in a short one, so anything smaller than a step becomes a step.
 */
internal fun mediaStepped(position: Double, wanted: Float, length: Double): Double {
    val target = wanted * length
    val step = mediaStep(length)
    val by = target - position
    return mediaPosition(if (abs(by) < step) position + (if (by < 0) -step else step) else target, length)
}

/** The player's own picture. The one behind a full-screen picture is given no player. */
@Composable
internal fun MediaPicture(player: MediaPlayer?, modifier: Modifier) {
    var surface by remember { mutableStateOf<Surface?>(null) }
    AndroidView(
        { context ->
            TextureView(context).apply {
                surfaceTextureListener = object : TextureView.SurfaceTextureListener {
                    override fun onSurfaceTextureAvailable(texture: SurfaceTexture, width: Int, height: Int) {
                        surface = Surface(texture)
                    }

                    override fun onSurfaceTextureSizeChanged(texture: SurfaceTexture, width: Int, height: Int) = Unit

                    override fun onSurfaceTextureDestroyed(texture: SurfaceTexture): Boolean {
                        surface = null
                        return true
                    }

                    override fun onSurfaceTextureUpdated(texture: SurfaceTexture) = Unit
                }
            }
        },
        modifier,
    )
    val shown = surface
    DisposableEffect(player, shown) {
        if (player != null && shown != null) attach(player, shown)
        onDispose { if (player != null && shown != null) attach(player, null) }
    }
}

/** A player the host has already released refuses a surface, and then there is nothing to draw. */
private fun attach(player: MediaPlayer, surface: Surface?) {
    try {
        player.setSurface(surface)
        // A paused player draws its frame on a new surface only when it is asked to go there.
        if (surface != null && !player.isPlaying) player.seekTo(player.currentPosition)
    } catch (_: IllegalStateException) {
        return
    }
}
