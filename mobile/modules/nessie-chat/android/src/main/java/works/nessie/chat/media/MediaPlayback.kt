package works.nessie.chat

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.media.MediaMetadataRetriever
import android.media.MediaPlayer
import android.os.Build
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.core.content.ContextCompat
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import works.nessie.ui.NessieMediaAction
import works.nessie.ui.NessieMediaKind
import works.nessie.ui.NessieMediaPhase
import works.nessie.ui.NessieMediaState
import java.io.File
import java.io.IOException

private const val MILLIS = 1000.0
private const val TICK_MS = 250L
/** This close to the end, play starts from the beginning. */
private const val AT_THE_END = 0.05

/**
 * Plays one recording for one view. Bytes come through the app's own download, whose copy goes away with the
 * player. One recording plays at a time, and none beside a call, in the background or after the account has
 * changed. Everything here runs on the main thread.
 */
internal class MediaPlayback(
    private val context: Context, private val kind: NessieMediaKind,
    private val active: () -> Boolean, private val word: (String) -> String,
) {
    var state by mutableStateOf(NessieMediaState())
        private set
    /** Set only while it can be played. */
    var player by mutableStateOf<MediaPlayer?>(null)
        private set
    /** Goes up each time the recording has to be read. 0 is not yet. */
    var reading by mutableIntStateOf(0)
        private set

    private val wanted = MutableStateFlow(false)
    private val focus = MediaFocus(context, kind) { pause() }
    private var seeking = false

    /** Reads it before anybody presses play, so its length shows. */
    fun open() {
        if (reading == 0) reading = 1
    }

    fun perform(action: NessieMediaAction) {
        when (action) {
            NessieMediaAction.Play -> play()
            NessieMediaAction.Pause -> pause()
            NessieMediaAction.Retry -> if (player == null) {
                wanted.value = true
                reading++
            } else {
                state = state.copy(phase = NessieMediaPhase.Ready)
                start()
            }
            is NessieMediaAction.Seek -> seek(action.position)
            is NessieMediaAction.Speed -> {
                state = state.copy(speed = action.speed)
                if (state.isPlaying) applySpeed()
            }
            is NessieMediaAction.Mute -> {
                state = state.copy(isMuted = action.muted)
                applyVolume()
            }
            is NessieMediaAction.FullScreen -> state = state.copy(isFullScreen = action.full)
        }
    }

    /** Stops it, and stops one that is still being read from starting by itself. */
    fun pause() {
        wanted.value = false
        player?.let { if (it.isPlaying) it.pause() }
        state = state.copy(isPlaying = false)
        if (current === this) current = null
        focus.leave()
    }

    /** Reads and holds the recording until the caller is cancelled. [download] keeps its copy as long as it runs. */
    suspend fun read(download: suspend (suspend (File) -> Unit) -> Unit) {
        state = state.copy(phase = NessieMediaPhase.Loading)
        var failure = "failed"
        try {
            download { file ->
                failure = "unsupported"
                hold(file)
            }
        } catch (cancelled: CancellationException) {
            state = NessieMediaState()
            throw cancelled
        } catch (_: Exception) {
            state = state.copy(phase = NessieMediaPhase.Failed(word(failure)), isFullScreen = false)
        }
    }

    private fun play() {
        wanted.value = true
        if (player != null) start() else open()
    }

    private suspend fun hold(file: File) {
        if (kind == NessieMediaKind.Audio && !wanted.value) {
            // A conversation can hold many voice notes, and a phone only so many players.
            val length = withContext(Dispatchers.IO) { recordedLength(file) }
            state = state.copy(phase = NessieMediaPhase.Ready, length = length)
            wanted.first { it }
        }
        val made = MediaPlayer()
        try {
            coroutineScope {
                val prepared = CompletableDeferred<Unit>()
                val broken = CompletableDeferred<Unit>()
                launch { broken.await() }
                made.setOnPreparedListener { prepared.complete(Unit) }
                made.setOnErrorListener { _, what, extra ->
                    broken.completeExceptionally(IOException("The player stopped: $what, $extra"))
                    true
                }
                made.setAudioAttributes(mediaAttributes(kind))
                withContext(Dispatchers.IO) { made.setDataSource(file.path) }
                made.prepareAsync()
                prepared.await()
                show(made)
                follow(made)
            }
        } finally {
            pause()
            player = null
            made.release()
        }
    }

    private fun show(made: MediaPlayer) {
        made.setOnSeekCompleteListener { seeking = false }
        made.setOnCompletionListener {
            pause()
            state = state.copy(position = state.length)
        }
        made.setOnVideoSizeChangedListener { _, width, height -> resize(width, height) }
        player = made
        state = state.copy(phase = NessieMediaPhase.Ready, length = maxOf(made.duration, 0) / MILLIS)
        resize(made.videoWidth, made.videoHeight)
        applyVolume()
        if (state.position > 0) seek(state.position)
        if (wanted.value) start()
    }

    private fun resize(width: Int, height: Int) {
        if (width > 0 && height > 0) state = state.copy(aspectRatio = width.toFloat() / height)
    }

    private suspend fun follow(made: MediaPlayer) {
        while (true) {
            if (!active()) throw CancellationException("The account has changed")
            if (state.isPlaying && !seeking) state = state.copy(position = made.currentPosition / MILLIS)
            delay(TICK_MS)
        }
    }

    private fun start() {
        val made = player ?: return
        if (!active()) return
        // The device's own phone call refuses the sound as well.
        if (AgentCalls.current.value != null || !focus.take()) {
            state = state.copy(phase = NessieMediaPhase.Failed(word("inCall")), isFullScreen = false)
            return
        }
        current?.takeIf { it !== this }?.pause()
        current = this
        if (state.length > 0 && state.position >= state.length - AT_THE_END) seek(0.0)
        made.start()
        state = state.copy(isPlaying = true)
        applySpeed()
    }

    private fun seek(position: Double) {
        state = state.copy(position = position)
        val made = player ?: return
        seeking = true
        val millis = (position * MILLIS).toLong()
        if (Build.VERSION.SDK_INT >= 26) made.seekTo(millis, MediaPlayer.SEEK_CLOSEST) else made.seekTo(millis.toInt())
    }

    /** A paused player starts when it is given a speed, so this is only for one that plays. */
    private fun applySpeed() {
        val made = player ?: return
        try {
            made.playbackParams = made.playbackParams.setSpeed(state.speed)
        } catch (_: IllegalArgumentException) {
            // The device cannot play this one any faster or slower.
            state = state.copy(speed = 1f)
        }
    }

    private fun applyVolume() {
        val volume = if (state.isMuted) 0f else 1f
        player?.setVolume(volume, volume)
    }

    companion object {
        private var current: MediaPlayback? = null
    }
}

private fun recordedLength(file: File): Double {
    val reader = MediaMetadataRetriever()
    try {
        reader.setDataSource(file.path)
        val length = reader.extractMetadata(MediaMetadataRetriever.METADATA_KEY_DURATION)
        return (length?.toLongOrNull() ?: 0) / MILLIS
    } finally {
        reader.release()
    }
}

private fun mediaAttributes(kind: NessieMediaKind): AudioAttributes = AudioAttributes.Builder()
    .setUsage(AudioAttributes.USAGE_MEDIA)
    .setContentType(
        if (kind == NessieMediaKind.Video) AudioAttributes.CONTENT_TYPE_MOVIE else AudioAttributes.CONTENT_TYPE_SPEECH,
    )
    .build()

/** The device's sound while a recording plays. [lost] hears that something else took it, or headphones came out. */
private class MediaFocus(private val context: Context, kind: NessieMediaKind, private val lost: () -> Unit) {
    private val audio = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager
    private val listener = AudioManager.OnAudioFocusChangeListener { change -> if (change < 0) lost() }
    private val request = if (Build.VERSION.SDK_INT >= 26) {
        AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)
            .setAudioAttributes(mediaAttributes(kind)).setOnAudioFocusChangeListener(listener).build()
    } else null
    private val unplugged = object : BroadcastReceiver() {
        override fun onReceive(context: Context, intent: Intent) = lost()
    }
    private var held = false

    fun take(): Boolean {
        if (held) return true
        @Suppress("DEPRECATION")
        val answer = if (Build.VERSION.SDK_INT >= 26) audio.requestAudioFocus(requireNotNull(request))
            else audio.requestAudioFocus(listener, AudioManager.STREAM_MUSIC, AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)
        if (answer != AudioManager.AUDIOFOCUS_REQUEST_GRANTED) return false
        held = true
        ContextCompat.registerReceiver(
            context, unplugged, IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY),
            ContextCompat.RECEIVER_NOT_EXPORTED,
        )
        return true
    }

    fun leave() {
        if (!held) return
        held = false
        context.unregisterReceiver(unplugged)
        @Suppress("DEPRECATION")
        if (Build.VERSION.SDK_INT >= 26) audio.abandonAudioFocusRequest(requireNotNull(request))
        else audio.abandonAudioFocus(listener)
    }
}
