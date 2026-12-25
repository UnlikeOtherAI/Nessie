package works.nessie.chat

import android.content.Context
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.withTimeoutOrNull
import org.webrtc.AudioTrack
import org.webrtc.DataChannel
import org.webrtc.IceCandidate
import org.webrtc.Logging
import org.webrtc.MediaConstraints
import org.webrtc.MediaStream
import org.webrtc.PeerConnection
import org.webrtc.PeerConnectionFactory
import org.webrtc.SdpObserver
import org.webrtc.SessionDescription
import org.webrtc.audio.JavaAudioDeviceModule
import java.nio.ByteBuffer

private const val GATHER_TIMEOUT = 2_000L
private const val OPEN_TIMEOUT = 15_000L
private const val CLOSE_TIMEOUT = 2_000L

/** The microphone, the speaker and the connections of one OpenAI call. [VoiceAudio] holds the audio focus. */
internal class OpenAiMedia(context: Context, onMicrophoneFailure: () -> Unit) {
    private val device: JavaAudioDeviceModule
    private val factory: PeerConnectionFactory
    private val source: org.webrtc.AudioSource
    val microphone: AudioTrack

    init {
        // WebRTC would otherwise write session descriptions and addresses to the device log.
        PeerConnectionFactory.initialize(PeerConnectionFactory.InitializationOptions.builder(context)
            .setInjectableLogger({ _, _, _ -> }, Logging.Severity.LS_NONE).createInitializationOptions())
        val failures = object : JavaAudioDeviceModule.AudioRecordErrorCallback {
            override fun onWebRtcAudioRecordInitError(message: String?) = onMicrophoneFailure()
            override fun onWebRtcAudioRecordStartError(
                code: JavaAudioDeviceModule.AudioRecordStartErrorCode?, message: String?,
            ) = onMicrophoneFailure()
            override fun onWebRtcAudioRecordError(message: String?) = onMicrophoneFailure()
        }
        device = JavaAudioDeviceModule.builder(context).setAudioRecordErrorCallback(failures).createAudioDeviceModule()
        factory = PeerConnectionFactory.builder().setAudioDeviceModule(device).createPeerConnectionFactory()
        source = factory.createAudioSource(MediaConstraints())
        microphone = factory.createAudioTrack("nessie-microphone", source)
    }

    fun connect(observer: PeerConnection.Observer): PeerConnection =
        checkNotNull(factory.createPeerConnection(PeerConnection.RTCConfiguration(emptyList()), observer))

    fun setInput(silent: Boolean, held: Boolean) {
        microphone.setEnabled(!silent)
        device.setSpeakerMute(held)
    }

    /** Only once every connection is closed. */
    fun release() {
        microphone.dispose()
        source.dispose()
        factory.dispose()
        device.release()
    }
}

/**
 * One WebRTC connection to OpenAI (`openai-webrtc-connection.ts`): sound both ways and the `oai-events` channel.
 * A call renews by opening the next one before it closes this one. [report] gets each event, and `null` once when
 * an attached connection is lost. WebRTC calls back on its own threads, which never take [gate]: a call into
 * WebRTC made under it waits for those threads.
 */
internal class OpenAiPeer(media: OpenAiMedia, private val report: (OpenAiPeer, OpenAiEvent?) -> Unit) {
    private val gathered = CompletableDeferred<Unit>()
    private val opened = CompletableDeferred<Boolean>()
    private val finished = CompletableDeferred<Unit>()
    private val gate = Any()
    private var closed = false
    private var silent = false
    @Volatile private var started = false
    @Volatile private var attached = false
    @Volatile var lost = false
        private set

    private val connection = media.connect(object : PeerConnection.Observer {
        override fun onIceGatheringChange(state: PeerConnection.IceGatheringState?) {
            if (state == PeerConnection.IceGatheringState.COMPLETE) gathered.complete(Unit)
        }
        override fun onConnectionChange(state: PeerConnection.PeerConnectionState?) {
            if (state == PeerConnection.PeerConnectionState.FAILED ||
                state == PeerConnection.PeerConnectionState.CLOSED) lose()
        }
        override fun onSignalingChange(state: PeerConnection.SignalingState?) = Unit
        override fun onIceConnectionChange(state: PeerConnection.IceConnectionState?) = Unit
        override fun onIceConnectionReceivingChange(receiving: Boolean) = Unit
        override fun onIceCandidate(candidate: IceCandidate?) = Unit
        override fun onIceCandidatesRemoved(candidates: Array<out IceCandidate>?) = Unit
        override fun onAddStream(stream: MediaStream?) = Unit
        override fun onRemoveStream(stream: MediaStream?) = Unit
        override fun onDataChannel(channel: DataChannel?) = Unit
        override fun onRenegotiationNeeded() = Unit
    })
    private val channel: DataChannel

    init {
        connection.addTrack(media.microphone, listOf("nessie"))
        channel = connection.createDataChannel("oai-events", DataChannel.Init())
        channel.registerObserver(object : DataChannel.Observer {
            override fun onBufferedAmountChange(previous: Long) = Unit
            override fun onStateChange() = when (channel.state()) {
                DataChannel.State.OPEN -> { opened.complete(true); Unit }
                DataChannel.State.CLOSED -> lose()
                else -> Unit
            }
            override fun onMessage(buffer: DataChannel.Buffer) {
                if (buffer.binary) return
                val bytes = ByteArray(buffer.data.remaining()).also { buffer.data.get(it) }
                val event = openAiEvent(bytes.decodeToString()) ?: return
                if (event == OpenAiEvent.Started) started = true
                if (event == OpenAiEvent.Closed) finished.complete(Unit)
                report(this@OpenAiPeer, event)
            }
        })
    }

    private fun lose() {
        opened.complete(false)
        finished.complete(Unit)
        val first = !lost
        lost = true
        if (first && attached) report(this, null)
    }

    /** The offer, with the addresses found in the first two seconds. */
    suspend fun offer(): String {
        val created = checkNotNull(exchange { connection.createOffer(it, MediaConstraints()) })
        exchange { connection.setLocalDescription(it, created) }
        withTimeoutOrNull(GATHER_TIMEOUT) { gathered.await() }
        return ask { connection.localDescription }?.description ?: created.description
    }

    /** Takes OpenAI's answer and waits until the channel is open. */
    suspend fun attach(answer: String) {
        check(answer.isNotEmpty()) { "Voice connection refused" }
        exchange { connection.setRemoteDescription(it, SessionDescription(SessionDescription.Type.ANSWER, answer)) }
        check(withTimeoutOrNull(OPEN_TIMEOUT) { opened.await() } == true) { "Voice connection refused" }
        attached = true
        check(!lost) { "Voice connection ended" }
    }

    private suspend fun exchange(start: (SdpObserver) -> Unit): SessionDescription? {
        val done = CompletableDeferred<SessionDescription?>()
        val observer = object : SdpObserver {
            override fun onCreateSuccess(description: SessionDescription?) { done.complete(description) }
            override fun onSetSuccess() { done.complete(null) }
            // WebRTC's own words can quote the description, so they go no further.
            override fun onCreateFailure(reason: String?) = refuse()
            override fun onSetFailure(reason: String?) = refuse()
            private fun refuse() {
                done.completeExceptionally(IllegalStateException("Voice connection refused"))
            }
        }
        checkNotNull(ask { start(observer) }) { "Voice connection ended" }
        return done.await()
    }

    /** Runs [block] against WebRTC unless this connection is closed, when its objects are gone. */
    private fun <T> ask(block: () -> T): T? = synchronized(gate) { if (closed) null else block() }

    private fun send(frame: String) {
        if (!started) return
        ask {
            if (channel.state() == DataChannel.State.OPEN) {
                channel.send(DataChannel.Buffer(ByteBuffer.wrap(frame.toByteArray()), false))
            }
        }
    }

    fun say(text: String, delegation: String? = null) {
        openAiCommentary(text, delegation)?.let(::send)
    }

    /** OpenAI is told as well, so silence is not taken for the end of a sentence. */
    fun setSilent(next: Boolean) {
        if (next == silent) return
        silent = next
        send(openAiMute(next))
    }

    /** The session began: a call that was muted before then still has to say so. */
    fun begin() {
        if (silent) send(openAiMute(true))
    }

    /** Tells OpenAI the call is over, waits briefly for it to agree, then closes. */
    suspend fun finish() {
        if (started && !lost) {
            send(openAiClose())
            withTimeoutOrNull(CLOSE_TIMEOUT) { finished.await() }
        }
        close()
    }

    /** Never from one of WebRTC's own threads. */
    fun close() = synchronized(gate) {
        if (closed) return@synchronized
        closed = true
        attached = false
        channel.unregisterObserver()
        channel.close()
        channel.dispose()
        connection.dispose()
    }
}
