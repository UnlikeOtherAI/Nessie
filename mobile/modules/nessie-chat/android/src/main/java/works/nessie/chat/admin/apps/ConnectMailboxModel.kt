package works.nessie.chat

import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Deferred
import kotlinx.coroutines.async
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.json.JSONObject

/**
 * Discovery, the hand-off to Google or Microsoft, and the escalating connect attempts.
 * Credentials only go where the server's discovery decided they may.
 */
@Stable
internal class ConnectMailboxModel(
    private val session: AdminSession,
    private val work: CoroutineScope,
    val scope: String,
    val teamId: String,
    val clientsOnly: Boolean,
    initialProvider: String?,
) {
    var onConnected: (JSONObject) -> Unit = {}
    var onClose: () -> Unit = {}

    var step by mutableStateOf(ConnectMailboxStep.Start)
        private set
    var form by mutableStateOf(ConnectMailboxForm())
    var notice by mutableStateOf(
        if (initialProvider == "icloud") session.adminText("mailConnections.setup.icloudNotice") else null,
    )
        private set
    var invalid by mutableStateOf("")
        private set
    var discovery by mutableStateOf<JSONObject?>(null)
        private set
    var diagnosis by mutableStateOf<JSONObject?>(null)
        private set
    var error by mutableStateOf<String?>(null)
        private set
    var discovering by mutableStateOf(false)
        private set
    var submitting by mutableStateOf(false)
        private set
    var connecting by mutableStateOf(false)
        private set
    var adopting by mutableStateOf(false)
        private set
    var providers by mutableStateOf(emptyMap<String, Boolean>())
        private set

    private var errorCode by mutableStateOf<String?>(null)
    private var discovered: Pair<String, JSONObject>? = null
    private var inFlight: Pair<String, Deferred<JSONObject?>>? = null
    private var activeAddress = ""

    val busy: Boolean get() = submitting || connecting || adopting
    val legToFix: String? get() = diagnosis?.let(ConnectMailboxRules::failingLeg)
    val technicalDetails: List<String>
        get() = if (error == null && discovery == null) emptyList()
        else ConnectMailboxRules.technicalDetails(session, form.trimmedAddress, errorCode, discovery)

    suspend fun loadProviders() {
        providers = try {
            session.get("/api/v1/comms/providers").rows("providers")
                .associate { it.text("provider") to it.optBoolean("available") }
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            emptyMap()
        }
    }

    private fun clearFeedback() {
        error = null
        errorCode = null
        notice = null
    }

    private fun fail(cause: Throwable, fallback: String) {
        notice = null
        errorCode = ConnectMailboxRules.errorCode(cause)
        error = ConnectMailboxRules.errorMessage(session, cause, fallback)
    }

    fun guide(text: String) {
        error = null
        errorCode = null
        notice = text
    }

    /** Run after the address has rested on the first screen. */
    suspend fun addressRested() {
        if (step != ConnectMailboxStep.Start) return
        val address = form.trimmedAddress
        if (address != activeAddress) {
            error = null
            errorCode = null
        }
        activeAddress = address
        if (!ConnectMailboxRules.usableAddress(address)) {
            discovery = null
            return
        }
        val known = discovered
        if (known != null && known.first == address) {
            discovery = known.second
            return
        }
        discovery = null
        delay(350)
        discover(address)
    }

    private suspend fun discover(address: String): JSONObject? {
        activeAddress = address
        val known = discovered
        if (known != null && known.first == address) {
            discovery = known.second
            return known.second
        }
        inFlight?.let { if (it.first == address) return it.second.await() }
        discovering = true
        val body = appsBody("email" to address, "scope" to scope)
        if (scope == "team" && teamId.isNotEmpty()) body.put("teamId", teamId)
        val request = work.async {
            try {
                val result = session.post("/api/v1/comms/mailbox-connections/discover", body)
                discovered = address to result
                if (activeAddress == address) discovery = result
                result
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (cause: Exception) {
                if (activeAddress == address) {
                    discovery = null
                    fail(cause, session.adminText("mailConnections.setup.discoveryFailed"))
                }
                null
            } finally {
                // Settled here: the screen may have stopped waiting while the request was still out.
                if (activeAddress == address) discovering = false
                if (inFlight?.first == address) inFlight = null
            }
        }
        inFlight = address to request
        return request.await()
    }

    private suspend fun beginOAuth(provider: String, loginHint: String) {
        clearFeedback()
        submitting = true
        val body = JSONObject()
        if (provider == "google") {
            body.put(
                "capabilities",
                appsArray(listOf("gmail.read", "gmail.compose", "gmail.send", "gmail.modify")),
            )
            if (ConnectMailboxRules.usableAddress(loginHint)) body.put("loginHint", loginHint)
        } else if (loginHint.isNotEmpty()) {
            body.put("loginHint", loginHint)
        }
        try {
            val answer = session.post("/api/v1/comms/connections/$provider/start", body)
            session.openExternal(answer.text("authorizeUrl"))
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (cause: Exception) {
            step = ConnectMailboxStep.Start
            fail(cause, session.adminText("mailConnections.setup.connectionRetry"))
        } finally {
            submitting = false
        }
    }

    fun signIn(provider: String) {
        val hint = form.trimmedAddress
        work.launch { beginOAuth(provider, hint) }
    }

    private suspend fun continueWith(result: JSONObject, confirmed: Boolean) {
        val existing = result.optJSONObject("existingConnection")
        if (existing != null && (!clientsOnly || existing.text("scope") == "team")) {
            step = ConnectMailboxStep.Existing
            return
        }
        if (clientsOnly && result.text("provider") == "google" &&
            ConnectMailboxRules.isGmail(result.text("email"))
        ) {
            step = ConnectMailboxStep.Password
            return
        }
        val oauth = if (clientsOnly) null else ConnectMailboxRules.oauthProvider(result, scope)
        if (oauth != null && (!result.obj("ui").optBoolean("requiresProviderConfirmation") || confirmed)) {
            beginOAuth(oauth, result.text("email"))
            return
        }
        var next = ConnectMailboxRules.nextStep(result, scope, clientsOnly)
        if (next == ConnectMailboxStep.Confirmation) {
            if (!confirmed) {
                step = ConnectMailboxStep.Confirmation
                return
            }
            next = confirmedStep(result)
        }
        step = next
    }

    fun confirm(result: JSONObject) {
        work.launch { continueWith(result, confirmed = true) }
    }

    private fun confirmedStep(result: JSONObject): ConnectMailboxStep {
        val oauth = result.obj("authentication").text("strategy") == "oauth2"
        if (scope == "team" && oauth) return ConnectMailboxStep.SharedCredential
        if (result.obj("ui").optBoolean("requiresAdvancedSettings")) return ConnectMailboxStep.SharedCredential
        if (ConnectMailboxRules.hasTrustedSettings(result)) return ConnectMailboxStep.Password
        return if (oauth) ConnectMailboxStep.SharedCredential else ConnectMailboxStep.Manual
    }

    fun continueFromAddress() {
        val address = form.trimmedAddress
        if (!ConnectMailboxRules.usableAddress(address)) {
            notice = null
            errorCode = "INVALID_EMAIL_ADDRESS"
            error = session.adminText("mailConnections.setup.validEmail")
            return
        }
        clearFeedback()
        submitting = true
        work.launch {
            try {
                val result = discover(address)
                if (result == null) step = ConnectMailboxStep.Manual else continueWith(result, confirmed = false)
            } finally {
                submitting = false
            }
        }
    }

    fun showManual() {
        clearFeedback()
        step = ConnectMailboxStep.Manual
    }

    /** Back returns to the address and discards the verdict that put the person past it. */
    fun returnToAddress() {
        diagnosis = null
        invalid = ""
        form = form.copy(password = "")
        clearFeedback()
        step = ConnectMailboxStep.Start
    }

    fun adopt() {
        val existing = discovery?.optJSONObject("existingConnection") ?: return
        if (!existing.optBoolean("adoptable") || busy) return
        clearFeedback()
        adopting = true
        work.launch {
            try {
                val connection = session.post("/api/v1/comms/mailbox-connections/${segment(existing.id)}/adopt")
                onConnected(connection)
                onClose()
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (cause: Exception) {
                fail(cause, session.adminText("mailConnections.setup.adoptFailed"))
            } finally {
                adopting = false
            }
        }
    }

    fun openExisting() {
        val existing = discovery?.optJSONObject("existingConnection") ?: return
        val mailbox = existing.text("kind") == "mailbox_connection"
        val shared = mailbox && existing.text("scope") == "team"
        val root = if (shared) "/admin/connections" else "/settings/accounts"
        onClose()
        session.open("$root/${if (mailbox) "mailbox" else "comms"}:${existing.id}")
    }

    private fun missingField(): String? {
        val leg = legToFix
        return when {
            step == ConnectMailboxStep.Manual &&
                !ConnectMailboxRules.usableAddress(form.trimmedAddress) -> "address"
            step == ConnectMailboxStep.Server && form.server.isBlank() -> "server"
            step == ConnectMailboxStep.Leg && leg != null &&
                (if (leg == "imap") form.imapHost else form.smtpHost).isBlank() -> "host"
            form.password.isEmpty() -> "password"
            else -> null
        }
    }

    fun connect() {
        val missing = missingField()
        invalid = missing.orEmpty()
        if (missing != null || (scope == "team" && teamId.isEmpty()) || busy) return
        val from = step
        val body = payload()
        clearFeedback()
        connecting = true
        work.launch {
            try {
                val connection = session.post("/api/v1/comms/mailbox-connections", body)
                form = form.copy(password = "")
                onConnected(connection)
                onClose()
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (cause: Exception) {
                refused(cause, from)
            } finally {
                connecting = false
            }
        }
    }

    private fun refused(cause: Throwable, from: ConnectMailboxStep) {
        val detail = ConnectMailboxRules.diagnosis(cause)
        diagnosis = detail
        form = form.copy(password = "")
        val fallback = session.adminText("mailConnections.setup.genericConnectError")
        if (detail != null) {
            notice = null
            errorCode = ConnectMailboxRules.errorCode(cause)
            error = ConnectMailboxRules.connectFailureMessage(session, cause, detail, fallback)
        } else {
            fail(cause, fallback)
        }
        step = ConnectMailboxRules.stepAfterFailure(from, detail)
    }

    /** Only what the person stated: the server treats a present field as an instruction. */
    private fun payload(): JSONObject {
        val address = form.trimmedAddress
        val body = appsBody(
            "address" to address, "label" to form.label.trim().ifEmpty { address }, "password" to form.password,
            "scope" to scope, "teamId" to teamId.takeIf { scope == "team" && it.isNotEmpty() },
        )
        if (clientsOnly) body.put("clientsOnly", true)
        val password = step == ConnectMailboxStep.Password
        if (clientsOnly && password && discovery?.text("provider") == "google" &&
            ConnectMailboxRules.isGmail(address)
        ) {
            return body
        }
        val trusted = if (password) discovery?.optJSONObject("trustedImapSmtp") else null
        if (trusted != null) {
            listOf("imap", "smtp").forEach { leg ->
                body.put("${leg}Host", trusted.obj(leg).text("host"))
                body.put("${leg}Port", trusted.obj(leg).optInt("port"))
                body.put("${leg}Security", trusted.obj(leg).text("security"))
            }
            val local = trusted.text("username") == "local_part"
            body.put("username", if (local) address.substringBefore('@') else address)
            return body
        }
        val username = form.username.trim()
        if (username.isNotEmpty()) body.put("username", username)
        val leg = legToFix
        if (step == ConnectMailboxStep.Manual) {
            addLeg(body, "imap", form.imapHost, form.imapPort)
            addLeg(body, "smtp", form.smtpHost, form.smtpPort)
            if (form.imapSecurity.isNotEmpty()) body.put("imapSecurity", form.imapSecurity)
            if (form.smtpSecurity.isNotEmpty()) body.put("smtpSecurity", form.smtpSecurity)
        } else if (step == ConnectMailboxStep.Leg && leg != null) {
            pin(body, leg)
        } else {
            val server = form.server.trim()
            if (server.isNotEmpty()) body.put("server", server)
        }
        return body
    }

    private fun addLeg(body: JSONObject, leg: String, host: String, port: String) {
        body.put("${leg}Host", host.trim())
        val number = port.trim().toIntOrNull()
        if (number != null && number in 1..65_535) body.put("${leg}Port", number)
    }

    /** The leg that already resolved is pinned, so fixing the other cannot move it. */
    private fun pin(body: JSONObject, leg: String) {
        val imap = leg == "imap"
        addLeg(body, leg, if (imap) form.imapHost else form.smtpHost, if (imap) form.imapPort else form.smtpPort)
        val other = if (imap) "smtp" else "imap"
        val working = diagnosis?.optJSONObject(other) ?: return
        working.appsText("host")?.let { body.put("${other}Host", it) }
        val port = working.optInt("port")
        if (port > 0) body.put("${other}Port", port)
    }
}
