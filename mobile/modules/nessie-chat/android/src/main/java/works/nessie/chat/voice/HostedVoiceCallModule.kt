package works.nessie.chat

import android.Manifest
import android.content.pm.PackageManager
import androidx.core.content.ContextCompat
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.functions.Queues
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.*
import org.json.JSONObject

private val hostedCall = MutableStateFlow<AgentCall?>(null)
@Volatile private var terminalState = voiceSnapshot(null)

internal fun finishHostedCall(call: AgentCall, failed: Boolean) {
    if (hostedCall.value !== call) return
    terminalState = voiceSnapshot(call, if (failed) "failed" else "idle")
    hostedCall.value = null
}

class HostedVoiceCallModule : Module() {
    private var observer: Job? = null

    override fun definition() = ModuleDefinition {
        Name("NessieVoiceCall")
        Events("onCallState")

        OnStartObserving {
            observer?.cancel()
            observer = CoroutineScope(Dispatchers.Main.immediate).launch {
                hostedCall.collectLatest { call ->
                    if (call == null) {
                        sendEvent("onCallState", mapOf("state" to terminalState))
                    } else {
                        call.state.collect {
                            sendEvent("onCallState", mapOf("state" to voiceSnapshot(call)))
                        }
                    }
                }
            }
        }
        OnStopObserving { observer?.cancel(); observer = null }
        OnDestroy { observer?.cancel() }

        Function("getActiveCallState") { hostedCall.value?.let { voiceSnapshot(it) } ?: terminalState }
        Function("getPendingCallFaults") { emptyList<Map<String, String>>() }
        Function("acknowledgeCallFault") { _: String -> Unit }

        AsyncFunction("startCall") { provisioning: Map<String, String> ->
            val activity = requireNotNull(appContext.currentActivity)
            check(ContextCompat.checkSelfPermission(activity, Manifest.permission.RECORD_AUDIO) ==
                PackageManager.PERMISSION_GRANTED)
            val owner = provisioning.getValue("ownerKey")
            val token = provisioning.getValue("token")
            require(owner.isNotBlank() && token.startsWith("nvc1_"))
            val credential = JSONObject()
                .put("token", token)
                .put("installationId", provisioning.getValue("installationId"))
                .put("refreshAfter", provisioning.getValue("refreshAfter"))
            require(parseTime(credential.getString("refreshAfter")) != null)
            val context = activity.applicationContext
            val api = VoiceApi(provisioning.getValue("apiBaseUrl"), credential, "", "")
            val call = AgentCall(provisioning.getValue("generation"), provisioning.getValue("agentName"),
                PageCopy.read(context, activity.resources.configuration.locales[0].toLanguageTag(), false), api,
                hostedOwner = owner)
            check(AgentCalls.start(context, call))
            hostedCall.value = call
        }.runOnQueue(Queues.MAIN)

        AsyncFunction("endCall") { owner: String -> ownedCall(owner)?.stop() }
            .runOnQueue(Queues.MAIN)
        AsyncFunction("setMuted") { muted: Boolean, owner: String ->
            ownedCall(owner)?.update { it.copy(muted = muted) }
        }.runOnQueue(Queues.MAIN)
    }

    private fun ownedCall(owner: String) = hostedCall.value?.takeIf {
        it.hostedOwner == owner && AgentCalls.current.value === it
    }
}

private fun voiceSnapshot(call: AgentCall?, result: String? = null): Map<String, Any?> {
    val state = call?.state?.value
    val phase = result ?: when {
        state == null -> "idle"
        state.ending -> "ending"
        state.held -> "held"
        state.live -> "live"
        else -> "connecting"
    }
    val active = phase != "idle" && phase != "failed"
    return mapOf(
        "ownerKey" to call?.hostedOwner,
        "phase" to phase,
        "muted" to (active && state?.muted == true),
        "error" to if (phase == "failed") "call_start_failed" else null,
        "agentName" to call?.name?.takeIf { active },
        "startedAt" to state?.startedAt?.takeIf { active },
        "liveAssistantText" to state?.caption.orEmpty().takeIf { active }.orEmpty(),
        "assistantSpeaking" to false,
    )
}
