package works.nessie.chat

import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.json.JSONObject

internal enum class AppConnectStep {
    Form, Probing, Authorizing, Verifying, NeedsSecret, NeedsClient, Connected, Failed,
}

private val appConnectCodes = mapOf(
    "AUTH_CANCELLED" to "authCancelled", "AUTH_EXPIRED" to "authExpired", "AUTH_FAILED" to "authFailed",
    "SERVER_UNREACHABLE" to "serverUnreachable", "SERVER_ACCESS_DENIED" to "serverAccessDenied",
    "SERVER_INVALID" to "serverInvalid", "MCP_INITIALIZATION_FAILED" to "initializationFailed",
    "CAPABILITY_DISCOVERY_FAILED" to "capabilityDiscoveryFailed",
    "OAUTH_DISCOVERY_FAILED" to "oauthDiscoveryFailed", "CLIENT_APPROVAL_REQUIRED" to "clientApprovalRequired",
    "CLIENT_REGISTRATION_FAILED" to "clientRegistrationFailed",
    "CONNECTION_FIELDS_INVALID" to "connectionFieldsInvalid",
    "CONNECTION_ADDRESS_DIFFERENT" to "connectionAddressDifferent", "CONNECTION_FAILED" to "connectionFailed",
)

/** One connection being made: the request, the sign-in that leaves the app, and the check that it took. */
@Stable
internal class AppConnectModel(
    private val session: AdminSession, private val scope: CoroutineScope, private val slug: String,
) {
    var step by mutableStateOf(AppConnectStep.Form)
        private set
    var connectionId by mutableStateOf("")
        private set
    var redirectUri by mutableStateOf("")
        private set
    var serviceAccount by mutableStateOf(false)
        private set
    var requiresAuthorization by mutableStateOf(false)
        private set
    var errorCode by mutableStateOf("")
        private set
    var errorDetail by mutableStateOf("")
        private set
    var slow by mutableStateOf(false)
        private set
    var fieldIssues by mutableStateOf(emptyList<Pair<String, String>>())
        private set

    private var authorizationUrl = ""
    private var work: Job? = null
    private var last: (() -> Unit)? = null

    fun stop() {
        work?.cancel()
        work = null
    }

    fun reset() {
        stop()
        step = AppConnectStep.Form
        connectionId = ""
        errorCode = ""
        errorDetail = ""
        slow = false
        requiresAuthorization = false
    }

    fun connect(body: JSONObject) {
        start { session.post("/api/v1/integrations/apps/${segment(slug)}/connect", body) }
    }

    fun reconnect(id: String) {
        connectionId = id
        start { session.post("/api/v1/integrations/app-connections/${segment(id)}/reconnect") }
    }

    fun saveClient(body: JSONObject) {
        val id = connectionId
        start { session.post("/api/v1/integrations/app-connections/${segment(id)}/client", body) }
    }

    fun retry() {
        last?.invoke()
    }

    fun reopen() {
        session.openExternal(authorizationUrl)
    }

    /** A key has been stored for this account; check it. */
    fun keySaved() {
        stop()
        work = scope.launch { verify() }
    }

    private fun start(request: suspend () -> JSONObject) {
        stop()
        last = { start(request) }
        step = AppConnectStep.Probing
        errorCode = ""
        slow = false
        fieldIssues = emptyList()
        work = scope.launch {
            try {
                handle(request())
            } catch (error: CancellationException) {
                throw error
            } catch (error: Exception) {
                fail(error)
            }
        }
    }

    private suspend fun handle(answer: JSONObject) {
        answer.appsText("connectionId")?.let { connectionId = it }
        when (answer.text("status")) {
            "connected" -> step = AppConnectStep.Connected
            "authorize" -> {
                val url = answer.text("authorizationUrl")
                if (!url.startsWith("https://") && !url.startsWith("http://")) {
                    failWith("CONNECTION_FAILED", "")
                    return
                }
                authorizationUrl = url
                requiresAuthorization = true
                step = AppConnectStep.Authorizing
                session.openExternal(url)
                await()
            }
            "needs_secret" -> step = AppConnectStep.NeedsSecret
            "needs_client" -> {
                redirectUri = answer.text("redirectUri")
                serviceAccount = answer.optBoolean("serviceAccount")
                step = AppConnectStep.NeedsClient
            }
            else -> failWith("CONNECTION_FAILED", "")
        }
    }

    /** Watches the account while the person signs in elsewhere. */
    private suspend fun await() {
        val began = System.currentTimeMillis()
        while (true) {
            delay(2_500)
            val waited = System.currentTimeMillis() - began
            if (waited >= 120_000) {
                failWith("AUTH_EXPIRED", "")
                return
            }
            if (waited >= 20_000) slow = true
            val app = try {
                session.get("/api/v1/integrations/apps/${segment(slug)}")
            } catch (error: CancellationException) {
                throw error
            } catch (_: Exception) {
                null
            }
            val row = app?.rows("connections")?.firstOrNull { it.id == connectionId }
            if (row?.text("status") == "connected") {
                verify()
                return
            }
        }
    }

    /** Asks the server to check the account answers; a sign-in that has just landed can take a moment. */
    private suspend fun verify() {
        step = AppConnectStep.Verifying
        val id = connectionId
        var refused: Exception? = null
        repeat(5) {
            try {
                val answer = session.post(
                    "/api/v1/integrations/app-connections/${segment(id)}/reconnect", appsBody("verify" to true),
                )
                if (answer.text("status") == "connected") {
                    step = AppConnectStep.Connected
                    return
                }
                if (answer.text("status") != "authorize") {
                    handle(answer)
                    return
                }
            } catch (error: CancellationException) {
                throw error
            } catch (error: Exception) {
                refused = error
            }
            delay(900)
        }
        refused?.let(::fail) ?: failWith("AUTH_FAILED", "")
    }

    private fun fail(error: Exception) {
        val failure = error as? PageFailure
        val issues = failure?.details?.rows("connectionFields").orEmpty()
            .map { it.text("key") to it.text("code") }
        fieldIssues = issues
        var code = error.appsCode
        if (code !in appConnectCodes) code = "CONNECTION_FAILED"
        if (code == "CONNECTION_FIELDS_INVALID" && issues.any { it.second == "different" }) {
            code = "CONNECTION_ADDRESS_DIFFERENT"
        }
        failWith(code, failure?.detail?.text("message").orEmpty())
    }

    private fun failWith(code: String, detail: String) {
        errorCode = code
        errorDetail = detail
        step = AppConnectStep.Failed
    }

    fun errorText(app: String): String {
        val key = appConnectCodes[errorCode] ?: "connectionFailed"
        return session.adminText("apps.connectFlow.${key}", "app" to app, "provider" to app)
    }

    val canRetry: Boolean
        get() = errorCode !in listOf(
            "CAPABILITY_DISCOVERY_FAILED", "CLIENT_APPROVAL_REQUIRED", "CONNECTION_FIELDS_INVALID",
            "CONNECTION_ADDRESS_DIFFERENT",
        )
}
