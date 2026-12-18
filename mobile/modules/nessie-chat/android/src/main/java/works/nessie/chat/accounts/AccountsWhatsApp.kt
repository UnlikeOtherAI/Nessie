package works.nessie.chat

import android.net.Uri
import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*
import java.util.UUID

/** The shell owns the platform authentication session and brokered callback. */
internal data class ClientsAccountAuthorization(
    val app: String,
    val scheme: String,
    val authenticate: suspend (launchUrl: String, callbackUrl: String) -> String?,
)

internal val LocalClientsAccountAuthorization = staticCompositionLocalOf<ClientsAccountAuthorization?> { null }

@Composable
internal fun ClientsAccountsWhatsApp(session: PageSession, actions: PageActions, fixedAudience: String? = null) {
    fun label(key: String) = clientsAccountsCopy(session, key)
    val host = LocalClientsAccountAuthorization.current
    val status = readPage("whatsapp-configuration", actions.version) { session.get("$clientMarketingApi/whatsapp/status") }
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
    val candidate = review
    if (candidate == null) {
        if (fixedAudience == null) ClientMarketingChoice(label("audience.question"), audience,
            listOf("personal", "team").map { it to label("audience.$it") }) { audience = it }
        PageButton(label("whatsappSetup.meta"), actions.busy == null) {
            val selectedAudience = audience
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
                    launch.userInfo == null && launch.fragment == null && launch.path == "$clientMarketingApi/whatsapp/signup" &&
                    launch.queryParameterNames == setOf("state") && launch.getQueryParameters("state") == listOf(state))
                val callback = "${host.scheme}://consent/callback"
                val returned = host.authenticate(launch.toString(), callback) ?: return@submit
                val uri = Uri.parse(returned)
                require(uri.scheme == host.scheme && uri.host == "consent" && uri.path == "/callback" &&
                    uri.port == -1 && uri.userInfo == null && uri.fragment == null &&
                    uri.queryParameterNames == setOf("state", "receipt") && uri.getQueryParameters("state") == listOf(state))
                val receipt = uri.getQueryParameters("receipt").single()
                UUID.fromString(receipt)
                val number = session.post("$clientMarketingApi/whatsapp/native/preview", clientMarketingBody(
                    "attempt" to attempt, "state" to state, "receipt" to receipt,
                ))
                require(number.text("proof").isNotEmpty() && number.text("address").isNotEmpty())
                review = selectedAudience to number
            }
        }
    } else {
        val (choice, number) = candidate
        val needsPin = number.optBoolean("needsRegistration")
        PageNote(number.text("address"))
        if (needsPin) NessiePageMargin {
            NessieFormField(label("whatsappSetup.pin"), help = label("whatsappSetup.pinHelp")) {
                NessieTextField(pin, { pin = it.filter { char -> char in '0'..'9' }.take(6) },
                    label("whatsappSetup.pin"), isSecure = true, enabled = actions.busy == null)
            }
        }
        PageButton(label("accounts.add.connect"), (!needsPin || pin.length == 6) && actions.busy == null) {
            val payload = clientMarketingBody("proof" to number.text("proof"), "audience" to choice)
            if (needsPin) payload.put("pin", pin)
            pin = ""
            actions.submit("whatsapp", label("whatsappSetup.unavailable")) {
                val connected = session.post("$clientMarketingApi/whatsapp/complete", payload)
                val id = segment(connected.text("endpointId"))
                require(id.isNotEmpty())
                session.open("$clientsAccountsHome/$id")
            }
        }
        PageButton(label("connect.startAgain"), actions.busy == null) { review = null; pin = "" }
    }
}
