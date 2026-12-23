package works.nessie.chat

import android.net.Uri
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID
import works.nessie.ui.*

/**
 * A person's consent for one of their own Google or Microsoft accounts, asked in the phone's
 * browser and never inside the app. The server starts it and names the page; the browser comes
 * back to the app's own address, and only a return that carries this attempt's state and names
 * the provider counts.
 */
internal object FamilyConsent {
    val providers = listOf("google", "microsoft")

    /** Mail and the calendar together, in one consent: what the family needs from an account. */
    val wholeAsk = mapOf(
        "google" to listOf("gmail.read", "meet.create", "calendar.read", "calendar.write"),
        "microsoft" to listOf("mail.read", "calendar.read", "calendar.write"),
    )

    /**
     * True once the account is connected; false when the person closed the page, which is no
     * failure. `capabilities` narrows what is asked for; without it the server asks for its usual set.
     */
    suspend fun ask(
        session: PageSession, host: ClientsAccountAuthorization, provider: String, connectionId: String? = null,
        capabilities: List<String>? = null,
    ): Boolean {
        require(provider in providers)
        val state = UUID.randomUUID().toString()
        val body = JSONObject().put(
            "nativeReturn", JSONObject().put("app", host.app).put("transport", "session").put("state", state))
        capabilities?.let { body.put("capabilities", JSONArray(it)) }
        connectionId?.let { body.put("connectionId", it) }
        val url = session.post("/api/v1/comms/connections/$provider/start", body).text("authorizeUrl")
        check(Uri.parse(url).let { it.scheme == "https" && !it.host.isNullOrBlank() })
        val callback = Uri.parse(host.authenticate(url, state) ?: return false)
        check(
            callback.scheme == host.scheme && callback.host == "consent" && callback.path == "/callback" &&
                callback.userInfo == null && callback.port == -1 && callback.fragment == null &&
                callback.getQueryParameters("state") == listOf(state) &&
                callback.getQueryParameters("connected") == listOf(provider))
        return true
    }
}

/**
 * The person's own email and calendar accounts: which are connected, and the provider's own
 * consent to connect one, sign in again, or allow the calendar again. `setup` speaks the first
 * steps' words; `connected` is told whenever the accounts were read.
 */
@Composable
internal fun FamilyAccounts(session: PageSession, setup: Boolean = false, connected: (Boolean) -> Unit = {}) {
    val host = LocalClientsAccountAuthorization.current
    val scope = rememberCoroutineScope()
    var accounts by remember { mutableStateOf<List<JSONObject>?>(null) }
    var offered by remember { mutableStateOf(emptyList<String>()) }
    var loadFailed by remember { mutableStateOf(false) }
    var working by remember { mutableStateOf(false) }
    var failure by remember { mutableStateOf<String?>(null) }
    val told by rememberUpdatedState(connected)

    suspend fun load() = coroutineScope {
        val providers = async { familyOptional { session.projObj("/api/v1/comms/providers") } }
        val read = familyOptional { session.projObj("/api/v1/comms/connections") }
        val known = providers.await()
        if (read == null) {
            loadFailed = accounts == null
            return@coroutineScope
        }
        loadFailed = false
        val mine = read.rows("connections").filter {
            it.text("provider") in FamilyConsent.providers && it.text("status") != "disconnected"
        }
        accounts = mine
        offered = FamilyConsent.providers.filter { provider ->
            known?.rows("providers")?.any { it.text("provider") == provider && it.optBoolean("available") } == true
        }
        told(mine.isNotEmpty())
    }

    LaunchedEffect(session.route.owner, LocalGrantRevision.current) { load() }

    fun ask(provider: String, id: String? = null, capabilities: List<String>? = null) {
        if (working || host == null) return
        working = true
        failure = null
        scope.launch {
            try {
                if (FamilyConsent.ask(session, host, provider, id, capabilities)) load()
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                failure = session.fam(if (setup) "setup.email.notConnected" else "me.connections.startFailed")
            } finally {
                working = false
            }
        }
    }

    val known = accounts
    when {
        loadFailed -> NessieErrorState(
            session.fam(if (setup) "setup.email.loadFailed" else "me.connections.loadFailed"),
            layout = NessieStateLayout.Inline,
        ) { scope.launch { load() } }
        known == null -> NessieSpinner(label = session.fam("me.connections.loading"))
        else -> {
            known.forEach { account -> key(account.id) { FamilyAccountRow(session, account, !working, ::ask) } }
            if (offered.isNotEmpty() || setup || known.isEmpty()) {
                FamilyCardBlock {
                    if (known.isEmpty() && !setup) {
                        NessieText(
                            session.fam(if (offered.isEmpty()) "me.connections.noProvider" else "me.connections.none"),
                            color = NessieColorRole.InkMuted,
                        )
                    }
                    offered.forEachIndexed { index, provider ->
                        NessieButton(
                            session.fam(
                                if (setup) "setup.email.connectNamed" else "me.connections.connect.$provider",
                                "name" to session.fam("setup.email.$provider.name")),
                            onClick = {
                                ask(provider, capabilities = if (setup) FamilyConsent.wholeAsk[provider] else null)
                            },
                            icon = NessieIconName.Mail,
                            variant = if (index == 0 && known.isEmpty()) NessieButtonVariant.Primary
                                else NessieButtonVariant.Secondary,
                            fullWidth = true, isLoading = working, enabled = !working,
                        )
                    }
                    if (setup && offered.isEmpty()) {
                        NessieText(session.fam("setup.email.notHere"), color = NessieColorRole.InkMuted)
                    }
                }
            }
        }
    }
    failure?.let { FamilyRefusalLine(it, inCard = true) }
}

@Composable
private fun FamilyAccountRow(
    session: PageSession, account: JSONObject, enabled: Boolean,
    ask: (provider: String, id: String?, capabilities: List<String>?) -> Unit,
) {
    val provider = account.text("provider")
    val status = account.text("status")
    // The account still signs in, but its provider stopped letting Nessie read its calendar.
    val refused = status == "active" && account.text("healthReason") == "calendar_not_allowed"
    val line = when {
        status != "active" -> session.fam("me.connections.needsSignIn")
        refused -> session.fam("me.connections.calendarRefused")
        else -> session.fam("me.connections.connected.$provider")
    }
    val mend: (@Composable () -> Unit)? = when {
        status == "needs_reauthorization" -> ({
            NessieButton(
                session.fam("me.connections.signInAgain"), { ask(provider, account.id, null) },
                size = NessieButtonSize.Compact, enabled = enabled,
            )
        })
        refused -> ({
            NessieButton(
                session.fam("me.connections.allowCalendar"), { ask(provider, account.id, listOf("calendar.read")) },
                size = NessieButtonSize.Compact, enabled = enabled,
            )
        })
        else -> null
    }
    NessieRowLayout(
        leading = { NessieIcon(NessieIconName.Mail, color = NessieColorRole.InkSubtle) }, trailing = mend,
    ) {
        NessieText(account.text("externalUserId"))
        NessieText(line, role = NessieTextRole.Footnote, color = NessieColorRole.InkMuted)
    }
}

/**
 * What the family sees of the person's calendar, from the most shown to the least. It saves when
 * it is pressed and is always the person's own. `words` is `me.sharing` or `setup.sharing`;
 * `stored` is empty when the person has not chosen, which reads as only busy.
 */
@Composable
internal fun FamilyCalendarSharing(
    session: PageSession, words: String, stored: String, footer: String? = null, save: (String) -> Unit,
) {
    val choices = listOf("guests", "everything", "busy", "nothing")
    val value = stored.takeIf { it in choices } ?: "busy"
    NessieSection(Modifier.testTag("family.calendarSharing"), title = session.fam("$words.title"), footer = footer) {
        choices.forEach { choice ->
            NessieChoiceRow(
                session.fam("$words.$choice"), value == choice, { save(choice) },
                detail = session.fam("$words.${choice}Help"),
            )
        }
    }
}
