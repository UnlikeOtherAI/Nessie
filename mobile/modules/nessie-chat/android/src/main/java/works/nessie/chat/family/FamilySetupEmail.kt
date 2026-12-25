package works.nessie.chat

import android.net.Uri
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import java.util.UUID
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*

private class FamilySetupAccounts(
    val providers: List<JSONObject>,
    val accounts: List<JSONObject>,
    /** The accounts the server says may read their calendar. */
    val withCalendar: Set<String>,
    val mailboxes: List<JSONObject>,
)

private suspend fun PageSession.familySetupAccounts(userId: String): FamilySetupAccounts {
    val providers = projObj("/api/v1/comms/providers").rows("providers")
    val accounts = projObj("/api/v1/comms/connections").rows("connections").filter {
        it.text("provider") in FAMILY_PROVIDERS && it.text("status") != "disconnected"
    }
    val calendar = accounts.filter { account ->
        projObj("/api/v1/comms/connections/${segment(account.id)}").rows("capabilities")
            .any { it.id == "calendar.read" && it.optBoolean("granted") }
    }.map { it.id }.toSet()
    val mailboxes = projObj("/api/v1/comms/mailbox-connections").rows("connections")
        .filter { it.text("scope") == "user" && it.text("ownerUserId") == userId }
    return FamilySetupAccounts(providers, accounts, calendar, mailboxes)
}

/** Mail and the calendar together, without what this installation has not had approved. */
private fun familySetupAsk(provider: String, entry: JSONObject): List<String> {
    val wanted =
        if (provider == "google") listOf("gmail.read", "meet.create", "calendar.read", "calendar.write")
        else listOf("mail.read", "calendar.read", "calendar.write")
    val approved = entry.optJSONArray("approvedCapabilities") ?: return wanted
    return wanted.filter { id -> (0 until approved.length()).any { approved.optString(it) == id } }
}

/**
 * Null when the person closed the browser, false when the account did not connect. With no list,
 * the server asks for what it had.
 */
private suspend fun PageSession.familySetupConsent(
    host: ClientsAccountAuthorization, provider: String, ids: List<String>?, account: String?,
): Boolean? {
    val state = UUID.randomUUID().toString()
    val native = JSONObject().put("app", host.app).put("transport", "session").put("state", state)
    val body = JSONObject().put("nativeReturn", native)
    if (ids != null) body.put("capabilities", JSONArray(ids))
    if (account != null) body.put("connectionId", account)
    val url = post("/api/v1/comms/connections/$provider/start", body).text("authorizeUrl")
    val authorize = Uri.parse(url)
    check(authorize.scheme == "https" && !authorize.host.isNullOrBlank())
    val callback = Uri.parse(host.authenticate(url, state) ?: return null)
    check(AccountConnections.callbackValid(callback, host.scheme, provider, state))
    // A valid answer can still say no: the provider or the person refused.
    return if (active()) "error" !in callback.queryParameterNames else null
}

/**
 * Your email and calendar, for grown-ups: Google or Microsoft through their own consent, asking
 * for mail and the calendar at once, or another mailbox by its address and password.
 */
@Composable
internal fun FamilySetupEmail(session: PageSession, userId: String) {
    fun word(key: String, vararg values: Pair<String, Any?>) = session.famHouse("setup.email.$key", *values)
    val actions = rememberActions()
    val host = LocalClientsAccountAuthorization.current
    var other by remember { mutableStateOf(false) }
    var refused by remember { mutableStateOf(false) }
    val read = familyUncachedRead("${session.route.owner}:family-setup-email", actions.version) {
        session.familySetupAccounts(userId)
    }
    val data = read.value
    if (data == null) {
        if (read.failed) NessieErrorState(word("loadFailed"), onRetry = actions::refresh)
        else NessieSkeleton(variant = NessieSkeletonVariant.List)
        return
    }
    fun connect(provider: String, account: String?, ids: List<String>?) {
        actions.submit("family-consent", word("startFailed")) {
            refused = false
            val connected = session.familySetupConsent(checkNotNull(host), provider, ids, account)
            if (connected != null) {
                refused = !connected
                actions.refresh()
            }
        }
    }

    NessieSection {
        listOf("google", "microsoft").forEach { provider ->
            val account = data.accounts.firstOrNull { it.text("provider") == provider }
            val title = word("$provider.name")
            NessieListRow(
                title,
                subtitle = account?.text("externalUserId") ?: word("$provider.detail"),
                meta = if (account?.text("status") == "active") word("connected") else null,
                subtitleLines = 3,
            )
            val entry = data.providers.firstOrNull { it.text("provider") == provider }
            val enabled = actions.busy == null
            NessiePageMargin {
                when {
                    account?.text("status") == "needs_reauthorization" ->
                        NessieButton(word("signInAgain"), { connect(provider, account.id, null) },
                            variant = NessieButtonVariant.Secondary, enabled = enabled)
                    account != null && (account.id !in data.withCalendar ||
                        account.text("healthReason") == "calendar_not_allowed") ->
                        NessieButton(word("allowCalendar"), {
                            connect(provider, account.id, listOf("calendar.read", "calendar.write"))
                        }, variant = NessieButtonVariant.Secondary, enabled = enabled)
                    account != null -> Unit
                    entry?.optBoolean("available") == true ->
                        NessieButton(word("connect"), {
                            connect(provider, null, familySetupAsk(provider, entry))
                        }, enabled = enabled, modifier = Modifier.semantics {
                            contentDescription = word("connectNamed", "name" to title)
                        })
                    else -> NessieText(
                        word("notHere"), role = NessieTextRole.Footnote, color = NessieColorRole.InkMuted)
                }
            }
        }
        val addresses = data.mailboxes.map { it.text("address") }
        NessieListRow(
            word("other.name"),
            subtitle = if (addresses.isEmpty()) word("other.detail") else addresses.joinToString(", "),
            subtitleLines = 4,
        )
        NessiePageMargin {
            NessieButton(
                word(if (addresses.isEmpty()) "connect" else "other.another"), { other = true },
                variant = NessieButtonVariant.Secondary, enabled = actions.busy == null,
            )
        }
    }
    actions.error?.let { FamilyRefusalLine(it) }
    if (refused && actions.error == null) FamilyRefusalLine(word("notConnected"))
    FamilyPlanNote(word("private"))
    if (data.accounts.any { it.text("status") == "active" } || data.mailboxes.isNotEmpty()) {
        val calendar = data.accounts.any { it.text("status") == "active" && it.id in data.withCalendar }
        if (!calendar) FamilyPlanNote(session.famHouse("setup.sharing.noCalendarYet"))
        FamilyVisibilityChoice(session, setup = true)
    }
    if (other) {
        FamilySetupMailbox(session, close = { other = false }) {
            other = false
            actions.refresh()
        }
    }
}
