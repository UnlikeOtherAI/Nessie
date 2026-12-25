package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import org.json.JSONException
import org.json.JSONObject
import works.nessie.ui.*

/** A public signing key is a flat JSON object of strings. */
private fun siteAgentPublicKey(text: String): JSONObject? {
    if (!text.startsWith("{") || !text.endsWith("}")) return null
    val value = try {
        JSONObject(text)
    } catch (_: JSONException) {
        return null
    }
    return value.takeIf { key -> key.keys().asSequence().all { key.opt(it) is String } }
}

/** Lets a product vouch for its own visitors: the exact site and public signing key it may use. */
@Composable
internal fun SiteAgentHostIdentity(session: AdminSession, path: String) {
    var current by remember { mutableStateOf<JSONObject?>(null) }
    var tenant by remember { mutableStateOf("") }
    var publicKey by remember { mutableStateOf("") }
    var tenantError by remember { mutableStateOf<String?>(null) }
    var keyError by remember { mutableStateOf<String?>(null) }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var saved by remember { mutableStateOf(false) }
    var failed by remember { mutableStateOf(false) }
    var attempt by remember { mutableIntStateOf(0) }
    val scope = rememberCoroutineScope()

    suspend fun read() {
        try {
            val answer = session.get(path)
            current = answer
            tenant = answer.text("externalTenantRef")
            publicKey = answer.optJSONObject("publicKey")?.toString(2).orEmpty()
            failed = false
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            failed = true
        }
    }

    LaunchedEffect(attempt) { read() }

    fun save(enabled: Boolean) {
        if (busy) return
        val reference = tenant.trim()
        val text = publicKey.trim()
        val parsed = siteAgentPublicKey(text)
        tenantError = if (reference.isEmpty()) session.adminText("siteAgents.requiredField") else null
        keyError = when {
            text.isEmpty() -> session.adminText("siteAgents.requiredField")
            parsed == null -> session.adminText("siteAgents.hostKeyInvalid")
            else -> null
        }
        saved = false
        error = null
        if (tenantError != null || keyError != null || parsed == null) return
        busy = true
        scope.launch {
            try {
                session.post(
                    path,
                    JSONObject().put("enabled", enabled).put("publicKey", parsed)
                        .put("externalTenantRef", reference),
                )
                saved = true
                read()
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                error = session.adminText("siteAgents.saveError")
            } finally {
                busy = false
            }
        }
    }

    NessieSectionHeader(session.adminText("siteAgents.hostIdentityTitle"))
    StoreNote(session.adminText("siteAgents.hostIdentityHelp"))
    val answer = current
    if (failed) {
        NessieErrorState(
            session.adminText("siteAgents.loadError"), layout = NessieStateLayout.Inline,
            onRetry = { attempt++ },
        )
    } else if (answer == null) {
        NessieSpinner()
    } else {
        val health = answer.text("health")
        StoreBlock {
            if (health == "reauthorization_required") {
                NessieNotice(session.adminText("siteAgents.hostReauthorize"), tone = NessieTone.Warning)
            } else if (health == "unavailable") {
                NessieNotice(session.adminText("siteAgents.hostUnavailable"), tone = NessieTone.Warning)
            }
            NessieFormField(
                session.adminText("siteAgents.hostTenant"), isRequired = true, error = tenantError,
            ) {
                NessieTextField(
                    tenant, { tenant = it }, session.adminText("siteAgents.hostTenant"),
                    hasError = tenantError != null,
                )
            }
            NessieFormField(session.adminText("siteAgents.hostKey"), isRequired = true, error = keyError) {
                NessieTextArea(
                    publicKey, { publicKey = it }, session.adminText("siteAgents.hostKey"), maxLines = 16,
                    hasError = keyError != null,
                )
            }
            error?.let { NessieNotice(it, tone = NessieTone.Danger) }
            if (saved) NessieNotice(session.adminText("siteAgents.saved"), tone = NessieTone.Success)
            val label = if (busy) session.adminText("siteAgents.saving")
            else session.adminText("siteAgents.hostAuthorize")
            NessieButton(
                label, { save(true) }, variant = NessieButtonVariant.Primary, fullWidth = true,
                isLoading = busy, enabled = !busy,
            )
            if (answer.opt("enabled") == true) {
                NessieButton(
                    session.adminText("siteAgents.hostDisable"), { save(false) }, destructive = true,
                    fullWidth = true, enabled = !busy,
                )
            }
        }
    }
}
