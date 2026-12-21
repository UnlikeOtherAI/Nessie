package works.nessie.chat

import android.annotation.SuppressLint
import android.content.Context
import android.media.*
import android.media.audiofx.AcousticEchoCanceler
import android.os.Build
import kotlinx.coroutines.*
import kotlinx.coroutines.channels.Channel

/** One bidirectional PCM stream. Keep the output queue away from both the
 * socket's receive loop and the input recorder so barge-in remains immediate. */
internal class VoiceAudio(context: Context, private val call: AgentCall) {
    private val audio = context.getSystemService(AudioManager::class.java)
    private val attributes = AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION)
        .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build()
    private val originalMode = audio.mode
    private var focused = false
    private var player: AudioTrack? = null
    private var recorder: AudioRecord? = null
    private var echo: AcousticEchoCanceler? = null
    private val output = Channel<Pair<Int, ByteArray>>(256)
    @Volatile private var epoch = 0
    private val listener = AudioManager.OnAudioFocusChangeListener { change ->
        when (change) {
            AudioManager.AUDIOFOCUS_LOSS -> call.stop()
            AudioManager.AUDIOFOCUS_GAIN -> call.update { it.copy(held = false) }
            else -> {
                call.update { it.copy(held = true) }
                interrupt()
            }
        }
    }
    private val focus = if (Build.VERSION.SDK_INT >= 26) AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)
        .setAudioAttributes(attributes).setOnAudioFocusChangeListener(listener).build() else null

    fun start(scope: CoroutineScope, send: (ByteArray) -> Unit) {
        try {
            startCapture(scope, send)
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            throw VoiceAudioFailure(error)
        }
    }

    @SuppressLint("MissingPermission")
    @Suppress("DEPRECATION")
    private fun startCapture(scope: CoroutineScope, send: (ByteArray) -> Unit) {
        val grant = if (Build.VERSION.SDK_INT >= 26) audio.requestAudioFocus(requireNotNull(focus))
            else audio.requestAudioFocus(listener, AudioManager.STREAM_VOICE_CALL, AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)
        check(grant == AudioManager.AUDIOFOCUS_REQUEST_GRANTED)
        focused = true
        audio.mode = AudioManager.MODE_IN_COMMUNICATION
        val pcm = AudioFormat.ENCODING_PCM_16BIT
        val input = AudioFormat.CHANNEL_IN_MONO
        val mono = AudioFormat.CHANNEL_OUT_MONO
        val track = AudioTrack.Builder().setAudioAttributes(attributes)
            .setAudioFormat(AudioFormat.Builder().setEncoding(pcm).setSampleRate(24000).setChannelMask(mono).build())
            .setBufferSizeInBytes(maxOf(8192, AudioTrack.getMinBufferSize(24000, mono, pcm) * 2))
            .setTransferMode(AudioTrack.MODE_STREAM).build()
        player = track
        track.play()
        val microphone = AudioRecord(MediaRecorder.AudioSource.VOICE_COMMUNICATION, 16000, input, pcm,
            maxOf(4096, AudioRecord.getMinBufferSize(16000, input, pcm) * 2))
        recorder = microphone
        if (AcousticEchoCanceler.isAvailable()) {
            echo = runCatching { AcousticEchoCanceler.create(microphone.audioSessionId)?.apply { enabled = true } }.getOrNull()
        }
        microphone.startRecording()
        check(microphone.recordingState == AudioRecord.RECORDSTATE_RECORDING)
        scope.launch(Dispatchers.IO) {
            val buffer = ByteArray(1280)
            while (isActive) {
                val count = microphone.read(buffer, 0, buffer.size)
                if (count <= 0) throw VoiceAudioFailure()
                val state = call.state.value
                if (!state.muted && !state.held && !state.ending && state.live) send(buffer.copyOf(count))
            }
        }
        scope.launch(Dispatchers.IO) {
            for ((turn, bytes) in output) {
                var offset = 0
                while (isActive && turn == epoch && !call.state.value.held && offset < bytes.size) {
                    val count = track.write(bytes, offset, minOf(1920, bytes.size - offset), AudioTrack.WRITE_NON_BLOCKING)
                    if (count < 0) throw VoiceAudioFailure()
                    offset += count
                    if (count == 0) delay(8)
                }
            }
        }
    }

    fun play(data: ByteArray) {
        if (!call.state.value.held && !output.trySend(epoch to data).isSuccess) interrupt()
    }

    @Synchronized fun interrupt() {
        epoch++
        call.update { it.finishTurn() }
        player?.let { runCatching { it.pause(); it.flush(); it.play() } }
    }

    @Suppress("DEPRECATION")
    @Synchronized fun release() {
        output.close()
        runCatching { recorder?.stop() }
        recorder?.release()
        echo?.release()
        player?.release()
        player = null
        if (!focused) return
        audio.mode = originalMode
        if (Build.VERSION.SDK_INT >= 26) audio.abandonAudioFocusRequest(requireNotNull(focus))
        else audio.abandonAudioFocus(listener)
        focused = false
    }
}

internal class VoiceAudioFailure(cause: Exception? = null) : Exception(cause)
