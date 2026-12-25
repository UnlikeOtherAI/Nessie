package works.nessie.chat

import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalView
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.findViewTreeLifecycleOwner
import kotlinx.coroutines.CancellationException
import works.nessie.ui.NessieMediaKind
import works.nessie.ui.NessieMediaLabels
import works.nessie.ui.NessieMediaPhase
import works.nessie.ui.NessieMediaPlayer

/** How a recording is played, or null for a file that is not one. */
internal val PreviewKind.media: NessieMediaKind?
    get() = when (this) {
        PreviewKind.Audio -> NessieMediaKind.Audio
        PreviewKind.Video -> NessieMediaKind.Video
        else -> null
    }

/** A recording that plays where its file is listed. [posterPath] is the address of a still for a video. */
internal data class MediaInline(val eager: Boolean = false, val posterPath: String = "")

private fun mediaLabels(copy: PageCopy) = NessieMediaLabels(
    play = copy.text("Media", "play"), pause = copy.text("Media", "pause"),
    position = copy.text("Media", "position"),
    positionOf = copy.text("Media", "positionOf", "position" to "%1\$s", "length" to "%2\$s"),
    speed = copy.text("Media", "speed"), mute = copy.text("Media", "mute"), unmute = copy.text("Media", "unmute"),
    fullScreen = copy.text("Media", "fullScreen"), exitFullScreen = copy.text("Media", "exitFullScreen"),
)

/**
 * One recording, played where it stands. [eager] reads it before anybody presses play, so its length shows.
 * [onReady] hears that it can be played, and [onFailure] that it cannot.
 */
@Composable
internal fun MediaFileView(
    session: PageSession, name: String, path: String, kind: NessieMediaKind, eager: Boolean = false,
    posterPath: String = "", onReady: () -> Unit = {}, onFailure: () -> Unit = {},
) {
    key(session.route.owner, LocalGrantRevision.current, path, kind) {
        val context = LocalContext.current
        val cache = context.cacheDir
        val latest by rememberUpdatedState(session)
        val ready by rememberUpdatedState(onReady)
        val failed by rememberUpdatedState(onFailure)
        val playback = remember {
            MediaPlayback(context.applicationContext, kind, { latest.active() }) { latest.copy.text("Media", it) }
        }
        val poster by produceState<ImageBitmap?>(null, posterPath) {
            if (posterPath.isEmpty()) return@produceState
            value = try {
                latest.attachmentImage(posterPath, cache).asImageBitmap()
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                null
            }
        }
        LaunchedEffect(eager) { if (eager) playback.open() }
        LaunchedEffect(playback.reading) {
            if (playback.reading == 0) return@LaunchedEffect
            playback.read { use -> latest.previewAttachment(path, cache, Long.MAX_VALUE) { use(it) } }
        }
        val phase = playback.state.phase
        LaunchedEffect(phase) {
            if (phase == NessieMediaPhase.Ready) ready()
            // Refused beside a call, the recording itself is fine.
            else if (phase is NessieMediaPhase.Failed && playback.player == null) failed()
        }
        StopMedia(playback)
        NessieMediaPlayer(
            name, kind, playback.state, remember(session.copy) { mediaLabels(session.copy) }, playback::perform,
            player = playback.player, poster = poster, locale = session.copy.locale,
        )
    }
}

/** Pauses a recording for a call, in the background, under another screen and when its own screen closes. */
@Composable
private fun StopMedia(playback: MediaPlayback) {
    val view = LocalView.current
    val presented = LocalPagePresented.current
    LaunchedEffect(presented) { if (!presented) playback.pause() }
    LaunchedEffect(Unit) { AgentCalls.current.collect { if (it != null) playback.pause() } }
    DisposableEffect(view) {
        val lifecycle = view.findViewTreeLifecycleOwner()?.lifecycle
        val observer = LifecycleEventObserver { _, event -> if (event == Lifecycle.Event.ON_STOP) playback.pause() }
        lifecycle?.addObserver(observer)
        onDispose {
            lifecycle?.removeObserver(observer)
            playback.pause()
        }
    }
    // A video keeps the screen lit while it plays.
    val watched = playback.state.isPlaying && playback.state.aspectRatio != null
    DisposableEffect(view, watched) {
        if (watched) view.keepScreenOn = true
        onDispose { if (watched) view.keepScreenOn = false }
    }
}
