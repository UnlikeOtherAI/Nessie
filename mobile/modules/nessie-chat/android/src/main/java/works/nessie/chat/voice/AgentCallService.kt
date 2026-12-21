package works.nessie.chat

import android.app.*
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.IBinder
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.update
import java.util.UUID

internal data class AgentAudioState(
    val live: Boolean = false, val held: Boolean = false, val muted: Boolean = false,
    val ending: Boolean = false, val caption: String = "",
    val startedAt: Long? = null, val speaking: Boolean = false,
) {
    fun finishTurn() = copy(speaking = false, caption = "")
}

internal class AgentCall(
    val generation: String, val name: String, val words: PageCopy, val api: VoiceApi,
    val hostedOwner: String? = null,
) {
    val id = UUID.randomUUID().toString()
    val state = MutableStateFlow(AgentAudioState())
    val end = CompletableDeferred<Unit>()
    fun update(block: (AgentAudioState) -> AgentAudioState) = state.update(block)
    fun mute() = update { it.copy(muted = !it.muted) }
    fun stop() {
        update { it.copy(ending = true) }
        end.complete(Unit)
    }
}

internal object AgentCalls {
    val current = MutableStateFlow<AgentCall?>(null)
    val failure = MutableStateFlow<String?>(null)

    fun start(context: Context, call: AgentCall): Boolean {
        if (!current.compareAndSet(null, call)) return false
        failure.value = null
        // Only a random call identifier crosses the Android IPC boundary.
        val intent = Intent(context, AgentCallService::class.java).putExtra("call", call.id)
        try {
            if (Build.VERSION.SDK_INT >= 26) context.startForegroundService(intent)
            else context.startService(intent)
        } catch (error: Exception) {
            current.compareAndSet(call, null)
            throw error
        }
        return true
    }

    fun retire(generation: String? = null) {
        current.value?.takeIf { generation == null || it.generation == generation }?.stop()
        failure.compareAndSet(generation ?: failure.value, null)
    }
}

/** The notification and microphone live exactly as long as the call. No
 * background restart can re-acquire a microphone or reuse a credential. */
class AgentCallService : Service() {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private var running: AgentCall? = null
    override fun onBind(intent: Intent?): IBinder? = null

    @Suppress("DEPRECATION")
    private fun notification(call: AgentCall): Notification {
        val title = call.words("Voice call")
        val builder = if (Build.VERSION.SDK_INT >= 26) {
            getSystemService(NotificationManager::class.java).createNotificationChannel(
                NotificationChannel("nessie-agent-call", title, NotificationManager.IMPORTANCE_LOW))
            Notification.Builder(this, "nessie-agent-call")
        } else Notification.Builder(this)
        val flags = PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        val end = Intent(this, AgentCallService::class.java).setAction("end").putExtra("call", call.id)
        packageManager.getLaunchIntentForPackage(packageName)?.let {
            builder.setContentIntent(PendingIntent.getActivity(this, 0, it, flags))
        }
        return builder.setSmallIcon(android.R.drawable.stat_sys_phone_call)
            .setContentTitle(title).setVisibility(Notification.VISIBILITY_PRIVATE)
            .setContentText(call.name).setOngoing(true).setCategory(Notification.CATEGORY_CALL)
            .addAction(Notification.Action.Builder(null, call.words("End call"),
                PendingIntent.getService(this, call.id.hashCode(), end, flags)).build()).build()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val call = AgentCalls.current.value
        if (call == null || intent?.getStringExtra("call") != call.id) {
            if (running == null) stopSelf(startId)
            return START_NOT_STICKY
        }
        if (intent.action == "end") call.stop()
        else if (running == null) {
            running = call
            scope.launch {
                var fault: String? = null
                var foreground = false
                try {
                    startForeground(3742, notification(call))
                    foreground = true
                    withContext(Dispatchers.IO) { if (!call.end.isCompleted) AgentLiveSession(applicationContext, call).run() }
                } catch (cancelled: CancellationException) { throw cancelled }
                catch (error: Exception) {
                    if (!call.end.isCompleted) {
                        fault = when {
                            !foreground -> "controller"
                            error is VoiceAudioFailure -> "audio"
                            else -> "connection"
                        }
                        if (call.hostedOwner == null) AgentCalls.failure.value = call.generation
                    }
                }
                finally {
                    AgentCalls.current.compareAndSet(call, null)
                    finishHostedCall(call, fault)
                    running = null
                    stopForeground(STOP_FOREGROUND_REMOVE)
                    stopSelf()
                }
            }
        }
        return START_NOT_STICKY
    }

    override fun onDestroy() {
        running?.stop()
        scope.cancel()
        super.onDestroy()
    }
}
