package works.nessie.chat

import android.net.Uri
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.text.input.KeyboardType
import org.json.JSONObject
import works.nessie.ui.*
import java.util.UUID

/** The shell owns the platform authentication session and brokered callback. */
internal data class ClientsAccountAuthorization(
    val app: String,
    val scheme: String,
    val authenticate: suspend (launchUrl: String, state: String) -> String?,
)

internal val LocalClientsAccountAuthorization = staticCompositionLocalOf<ClientsAccountAuthorization?> { null }

/** Why completing was refused, in the web's words. */
private val accountsWhatsAppRefusals = mapOf(
    "NUMBER_IN_USE" to "duplicate", "SETUP_EXPIRED" to "expired", "MEMBER_REQUIRED" to "member",
    "TRY_LATER" to "limited", "PIN_REQUIRED" to "pinRequired", "PIN_MISMATCH" to "pinMismatch",
    "SETUP_PENDING" to "finishing",
)

@Composable
internal fun ClientsAccountsWhatsApp(session: PageSession, actions: PageActions, fixedAudience: String? = null) {
    fun label(key: String) = clientsAccountsCopy(session, key)
    val host = LocalClientsAccountAuthorization.current
    val status = readPage("whatsapp-configuration", actions.version) { session.get(
        "$clientMarketingApi/whatsapp/status") }
    if (status.failed) NessieErrorState(label("whatsappSetup.unavailable"), onRetry = actions::refresh)
    val config = status.value ?: return
    if (!config.optBoolean("configured")) {
        PageNote(label("accounts.add.whatsappUnavailable"))
        return
    }
    if (host == null) {
        PageNote(label("whatsappSetup.unavailable"))
        return
    }
    var audience by remember { mutableStateOf(fixedAudience ?: "personal") }
    var review by remember { mutableStateOf<Pair<String, JSONObject>?>(null) }
    var pin by remember { mutableStateOf("") }
    var needsPin by remember { mutableStateOf(false) }
    var refused by remember { mutableStateOf("") }
    val urls = LocalUriHandler.current
    val team = session.route.teams.firstOrNull { it.id == session.route.team }?.clientMarketingLabel().orEmpty()
    fun hint(choice: String) = clientsAccountsCopy(session, "audience.${choice}Hint", "team" to team)
    fun startAgain() {
        review = null
        pin = ""
        refused = ""
        actions.clearError()
    }
    val candidate = review
    if (candidate == null) {
        if (fixedAudience == null) ClientMarketingChoice(label("audience.question"), audience,
            listOf("personal", "team").map { it to label("audience.$it") }) { audience = it }
        PageNote(hint(audience))
        PageButton(label("whatsappSetup.meta"), actions.busy == null) {
            val selectedAudience = audience
            refused = ""
            actions.submit("whatsapp", label("whatsappSetup.unavailable")) {
                val state = UUID.randomUUID().toString()
                val result = session.post("$clientMarketingApi/whatsapp/native/start", clientMarketingBody(
                    "app" to host.app, "state" to state, "audience" to selectedAudience, "transport" to "session",
                ))
                val attempt = result.text("attempt")
                require(attempt.isNotEmpty())
                val api = Uri.parse(session.route.origin)
                val launch = Uri.parse(result.text("launchUrl"))
                require(launch.scheme == "https" && launch.host == api.host && launch.port == api.port &&
                    launch.userInfo == null && launch.fragment == null &&
                        launch.path == "$clientMarketingApi/whatsapp/signup" &&
                    launch.queryParameterNames == setOf("state") &&
                        launch.getQueryParameters("state") == listOf(state))
                val returned = host.authenticate(launch.toString(), state) ?: return@submit
                val uri = Uri.parse(returned)
                require(uri.scheme == host.scheme && uri.host == "consent" && uri.path == "/callback" &&
                    uri.port == -1 && uri.userInfo == null && uri.fragment == null &&
                    uri.queryParameterNames == setOf("state", "receipt") &&
                        uri.getQueryParameters("state") == listOf(state))
                val receipt = uri.getQueryParameters("receipt").single()
                UUID.fromString(receipt)
                val number = session.post("$clientMarketingApi/whatsapp/native/preview", clientMarketingBody(
                    "attempt" to attempt, "state" to state, "receipt" to receipt,
                ))
                require(number.text("proof").isNotEmpty() && number.text("address").isNotEmpty())
                needsPin = number.optBoolean("needsRegistration")
                review = selectedAudience to number
            }
        }
    } else {
        val (choice, number) = candidate
        PageNote(clientsAccountsCopy(session, "whatsappSetup.number", "digits" to number.text("address").takeLast(4)))
        PageNote(label("audience.$choice") + " · " + hint(choice))
        if (needsPin) NessiePageMargin {
            SecretOnScreen(pin.isNotEmpty())
            NessieFormField(label("whatsappSetup.pin"), help = label("whatsappSetup.pinHelp")) {
                NessieTextField(pin, { pin = it.filter { char -> char in '0'..'9' }.take(6) },
                    label("whatsappSetup.pin"), isSecure = true, enabled = actions.busy == null,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.NumberPassword))
            }
        }
        val confirm = when {
            refused.isNotEmpty() -> label("whatsappSetup.retry")
            else -> clientsAccountsCopy(session,
                if (choice == "team") "audience.connectTeam" else "audience.connectPersonal", "team" to team)
        }
        val blocked = refused in setOf("limited", "expired", "duplicate", "member")
        PageButton(confirm, !blocked && (!needsPin || pin.length == 6) && actions.busy == null) {
            val payload = clientMarketingBody("proof" to number.text("proof"), "audience" to choice)
            if (needsPin) payload.put("pin", pin)
            pin = ""
            refused = ""
            actions.submitRecovering("whatsapp", { error ->
                val code = error.serverCode
                refused = accountsWhatsAppRefusals[code] ?: "unavailable"
                // The preview did not ask for a PIN, completing does: show the field so the person can finish.
                if (code == "PIN_REQUIRED") needsPin = true
                label("whatsappSetup.$refused")
            }) {
                val connected = session.post("$clientMarketingApi/whatsapp/complete", payload)
                val id = segment(connected.text("endpointId"))
                require(id.isNotEmpty())
                session.open("$clientsAccountsHome/$id")
            }
        }
        if (refused == "pinMismatch") PageButton(label("whatsappSetup.manager")) {
            urls.openUri("https://business.facebook.com/wa/manage/home/")
        }
        if (refused == "expired") PageButton(label("whatsappSetup.meta"), actions.busy == null) { startAgain() }
        PageButton(label("audience.back"), actions.busy == null) { startAgain() }
    }
}
