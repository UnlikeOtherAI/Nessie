package works.nessie.chat

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import java.net.URI
import java.text.NumberFormat
import java.util.Currency
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import org.json.JSONObject
import works.nessie.ui.*

/** One level a cloud browser home page can be set at. */
internal data class AppsBrowserLevel(val scope: String, val teamId: String? = null, val label: String? = null)

/** The platform cloud browser's state, then the home page at each level asked for. */
@Composable
internal fun AppsBrowserHome(session: AdminSession, levels: List<AppsBrowserLevel> = emptyList()) {
    AppsStack {
        AppsRead(
            session, "browser-availability",
            { session.get("/api/v1/executors/browser-cloud/availability") },
            session.adminText("browserCloud.cloud.accountsLoadFailed"),
        ) { data, _ ->
            val lines = mutableListOf(
                browserStatus(session, data), session.adminText("browserCloud.platform.memberHelp"),
            )
            val amount = data.obj("tariff").opt("pricePerMinute")?.toString()?.toDoubleOrNull() ?: 0.0
            if (amount > 0) {
                val price = NumberFormat.getCurrencyInstance(session.page.copy.locale).apply {
                    currency = Currency.getInstance("USD")
                    minimumFractionDigits = 4
                    maximumFractionDigits = 6
                }.format(amount)
                lines.add(
                    session.adminText("browserCloud.platform.price", "price" to price) + " " +
                        session.adminText("browserCloud.platform.perMinute"),
                )
            }
            NessieSection {
                NessieListRow(
                    session.adminText("browserCloud.platform.title"), subtitle = lines.joinToString("\n"),
                    subtitleLines = 8,
                )
            }
        }
        levels.forEach { level -> key(level.scope) { AppsBrowserHomepage(session, level) } }
    }
}

private fun browserStatus(session: AdminSession, data: JSONObject): String {
    if (data.optBoolean("available")) return session.adminText("browserCloud.platform.available")
    return when (data.text("reason")) {
        "ready" -> session.adminText("browserCloud.availability.ready")
        "provider_setup_required" -> session.adminText("browserCloud.availability.provider_setup_required")
        "provider_attention" -> session.adminText("browserCloud.availability.provider_attention")
        "billing_setup_required" -> session.adminText("browserCloud.availability.billing_setup_required")
        "billing_access_required" -> session.adminText("browserCloud.availability.billing_access_required")
        else -> session.adminText("browserCloud.availability.billing_unavailable")
    }
}

/** `browser.homepage` at one level, with the lock that keeps the levels below from overriding it. */
@Composable
private fun AppsBrowserHomepage(session: AdminSession, level: AppsBrowserLevel) {
    var setting by remember { mutableStateOf<JSONObject?>(null) }
    var draft by remember { mutableStateOf("") }
    var invalid by remember { mutableStateOf(false) }
    var failure by remember { mutableStateOf<String?>(null) }
    var save by remember { mutableStateOf(NessieSaveState.Idle) }
    var turn by remember { mutableIntStateOf(0) }
    val scope = rememberCoroutineScope()
    fun storedIn(row: JSONObject?): String =
        if (row == null || row.text("setAtScope") != level.scope) "" else row.opt("value") as? String ?: ""
    val stored = storedIn(setting)
    val label = level.label ?: session.adminText("browserCloud.homepage.label")
    val locked = setting?.optBoolean("lockedHere") == true
    LaunchedEffect(turn) {
        failure = null
        val query = "/api/v1/workflows/settings/scoped?keys=browser.homepage&scope=${level.scope}" +
            if (level.teamId.isNullOrEmpty()) "" else "&teamId=${adminQuery(level.teamId)}"
        try {
            val answer = session.get(query)
            val row = answer.rows("settings").firstOrNull { it.text("key") == "browser.homepage" } ?: JSONObject()
            setting = row
            draft = storedIn(row)
        } catch (error: CancellationException) {
            throw error
        } catch (_: Exception) {
            failure = session.adminText("browserCloud.cloud.accountsLoadFailed")
        }
    }
    fun write(value: String, lock: Boolean) {
        save = NessieSaveState.Saving
        val body = appsBody(
            "locked" to lock, "scope" to level.scope, "value" to value.ifEmpty { null },
            "teamId" to level.teamId?.ifEmpty { null },
        )
        scope.launch {
            try {
                session.put("/api/v1/workflows/settings/scoped/browser.homepage", body)
                save = NessieSaveState.Saved
                turn++
            } catch (error: CancellationException) {
                throw error
            } catch (_: Exception) {
                save = NessieSaveState.Failed
                draft = stored
            }
        }
    }
    fun commit() {
        val typed = draft.trim()
        invalid = if (typed.isEmpty()) {
            false
        } else {
            val url = runCatching { URI(typed) }.getOrNull()
            url?.scheme?.lowercase() !in listOf("http", "https") || url?.host == null
        }
        if (invalid || typed == stored) return
        write(typed, locked)
    }
    AppsStack {
        val message = failure
        val row = setting
        if (message != null) {
            NessieErrorState(message, layout = NessieStateLayout.Inline, onRetry = { turn++ })
        } else if (row == null) {
            NessieSpinner()
        } else if (row.appsBool("canEdit") == false) {
            val value = stored.ifEmpty { row.text("value") }
            val at = row.text("lockedAtScope")
            val reason = if (at.isEmpty()) {
                session.adminText("settings.settingsGate.locked")
            } else {
                session.adminText(
                    "settings.settingsGate.lockedAtScope",
                    "scope" to session.adminText("settings.settingsGate.scopes.${at}"),
                )
            }
            NessieSection {
                NessieListRow(
                    label, subtitle = listOf(value, reason).filter { it.isNotEmpty() }.joinToString("\n"),
                    subtitleLines = 6,
                )
            }
        } else {
            val busy = save == NessieSaveState.Saving
            NessiePageMargin {
                NessieFormField(
                    label, help = session.adminText("browserCloud.homepage.help"),
                    error = if (invalid) session.adminText("browserCloud.homepage.invalidAddress") else null,
                ) {
                    NessieTextField(
                        draft, { draft = it },
                        placeholder = if (stored.isEmpty()) row.text("value")
                        else session.adminText("browserCloud.homepage.placeholderUrl"),
                        hasError = invalid, keyboardOptions = appsAddressKeyboard,
                    )
                }
            }
            AppsAction(session.adminText("common.save"), disabled = busy, onClick = ::commit)
            if (stored.isNotEmpty()) {
                AppsAction(session.adminText("browserCloud.homepage.clear"), disabled = busy) {
                    draft = ""
                    write("", locked)
                }
            }
            if (level.scope != "user") {
                val organization = level.scope == "organization"
                val above = if (organization) session.adminText("settings.settingsGate.thisOrganisation")
                else session.adminText("settings.settingsGate.thisTeam")
                val below = if (organization) session.adminText("settings.settingsGate.teamsAndPeople")
                else session.adminText("settings.settingsGate.people")
                NessieSection {
                    NessieSwitchRow(
                        session.adminText("settings.settingsGate.preventOverridesBelow", "scope" to above), locked,
                        { if (!busy) write(stored, it) },
                        detail = session.adminText("settings.settingsGate.cannotOverride", "below" to below),
                        isBusy = busy,
                    )
                }
            }
            NessiePageMargin { NessieSaveStatus(save, onRetry = { write(stored, locked) }) }
            if (save == NessieSaveState.Failed) {
                AppsFailure(session.adminText("browserCloud.homepage.saveFailed"))
            }
        }
    }
}
