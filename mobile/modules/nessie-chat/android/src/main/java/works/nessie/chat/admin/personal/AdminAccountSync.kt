package works.nessie.chat

import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.runtime.*
import androidx.compose.ui.text.input.KeyboardType
import kotlinx.coroutines.delay
import org.json.JSONObject
import works.nessie.ui.*

/** How often a connected mailbox is checked; a typed interval saves once the person stops typing. */
@Composable
internal fun AdminAccountSync(session: AdminSession, accountId: String) {
    val path = ADMIN_ACCOUNTS_PATH + "/" + segment(accountId) + "/mail-sync"
    AdminPersonalHint(session.adminText("settingsConnections.mailSync.description"))
    AdminPersonalLoad(
        session, "admin-mail-sync-$accountId", 0, load = { session.get(path) },
        failure = session.adminText("settingsConnections.accountPage.loadError"),
    ) { data ->
        if (data.optBoolean("canManage")) {
            AdminAccountInterval(session, path, data)
        } else {
            val minutes = if (data.isNull("pollIntervalMinutes")) 10 else data.optInt("pollIntervalMinutes")
            AdminPersonalHint(
                session.adminText("settingsConnections.mailSync.everyMinutes", "minutes" to minutes))
        }
    }
}

@Composable
private fun AdminAccountInterval(session: AdminSession, path: String, settings: JSONObject) {
    val actions = rememberActions()
    var stored by remember(path) {
        mutableStateOf(
            if (settings.isNull("pollIntervalMinutes")) null else settings.optInt("pollIntervalMinutes"))
    }
    var value by remember(path) { mutableStateOf(stored?.toString().orEmpty()) }
    val trimmed = value.trim()
    val valid = trimmed.isEmpty() || trimmed.toIntOrNull()?.let { it in 1..1440 } == true
    val hint = session.adminText("settingsConnections.mailSync.defaultHint")

    LaunchedEffect(value) {
        delay(1_500)
        val next = trimmed.toIntOrNull()
        if (valid && next != stored) {
            actions.adminSave(
                session, failure = session.adminText("settingsConnections.mailSync.saveError"),
                reload = false,
            ) {
                session.put(path, JSONObject().put("pollIntervalMinutes", next ?: JSONObject.NULL))
                stored = next
            }
        }
    }

    NessiePageMargin {
        NessieFormField(
            session.adminText("settingsConnections.mailSync.interval"), help = hint,
            error = if (valid) null else hint,
        ) {
            NessieTextField(
                value, { value = it }, "10", hasError = !valid,
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number))
        }
    }
    AdminPersonalProblem(actions.error)
}
