package works.nessie.chat

import androidx.compose.runtime.*
import works.nessie.ui.*

internal fun callAccountAction(code: String): Pair<String, String>? = when (code) {
    "GOOGLE_ACCOUNT_AMBIGUOUS" -> "Connected accounts" to "/settings/accounts"
    "MICROSOFT_ACCOUNT_AMBIGUOUS" -> "Manage Microsoft 365" to "/admin/apps/integrations/microsoft-365"
    "GOOGLE_NOT_CONNECTED", "GOOGLE_REAUTH_REQUIRED", "MEET_SCOPE_MISSING" -> "Connect Google" to "/settings/accounts"
    "MICROSOFT_NOT_CONNECTED", "MICROSOFT_REAUTH_REQUIRED", "TEAMS_SCOPE_MISSING", "TEAMS_LINK_FAILED" ->
        "Connect Microsoft" to "/admin/apps/integrations/microsoft-365"
    else -> null
}

/**
 * Why a call could not be started and where the person can put it right, as the web's
 * `StartCallFailureDialog`. Keyed on the server's code, never on its words. [running] is the call already
 * running in the channel, when that is why.
 */
@Composable
internal fun ConversationCallRefusal(
    session: PageSession,
    code: String,
    running: String?,
    join: (String) -> Unit,
    close: () -> Unit,
) {
    val copy = session.copy
    val existing = code == "ACTIVE_CALL_EXISTS"
    val message = when (code) {
        "GOOGLE_NOT_CONNECTED" -> "Connect Google before starting a Google Meet call."
        "GOOGLE_ACCOUNT_AMBIGUOUS" ->
            "More than one Google account is connected. Disconnect the one you do not want used."
        "MEET_SCOPE_MISSING" -> "Reconnect Google to allow Nessie to create Google Meet links."
        "GOOGLE_REAUTH_REQUIRED" -> "Reconnect Google before starting this call."
        "MICROSOFT_NOT_CONNECTED" -> "Connect Microsoft before starting a Microsoft Teams call."
        "TEAMS_SCOPE_MISSING" -> "Allow Nessie to create Teams meeting links on the Microsoft 365 page."
        "MICROSOFT_REAUTH_REQUIRED" -> "Sign in with Microsoft again before starting this call."
        "MICROSOFT_ACCOUNT_AMBIGUOUS" ->
            "More than one Microsoft account is connected. Disconnect the one you do not want used."
        "TEAMS_LINK_FAILED" ->
            "Microsoft Teams could not create a link. Teams meetings need a work or school account."
        "ACTIVE_CALL_EXISTS" ->
            if (running == null) "A call is already happening in this channel."
            else "A call is already happening in this channel. You can join it."
        else -> "Unable to start a call right now. Try again."
    }
    val connection = callAccountAction(code)
    NessieSheet(copy(if (existing) "Call already in progress" else "Couldn’t start call"), true, close) {
        NessieText(copy(message))
        if (existing && running != null) {
            NessieButton(
                copy("Join existing call"), { close(); join(running) },
                variant = NessieButtonVariant.Primary, fullWidth = true,
            )
        } else if (connection != null) {
            NessieButton(
                copy(connection.first), { close(); session.open(connection.second) },
                variant = NessieButtonVariant.Primary, fullWidth = true,
            )
        }
        NessieButton(copy("Close"), close, fullWidth = true)
    }
}
