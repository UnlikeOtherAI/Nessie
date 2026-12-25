package works.nessie.chat

import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import kotlinx.coroutines.delay
import org.json.JSONObject
import works.nessie.ui.*

/** Makes a single-use code that signs in elsewhere as this person. The code lives in this view only. */
@Composable
internal fun AdvancedDebugScreen(session: AdminSession) {
    val context = LocalContext.current
    val actions = rememberAdvancedActions(session)
    var issued by remember { mutableStateOf<JSONObject?>(null) }
    var copied by remember { mutableStateOf(false) }
    val allowed = session.viewer.superAdmin && session.viewer.isUoa
    val token = issued?.text("token").orEmpty()
    SecretOnScreen(token.isNotEmpty())
    LaunchedEffect(copied) {
        if (copied) {
            delay(2_000)
            copied = false
        }
    }
    AdminScreen(session.page, session.adminText("operations.adminPages.sessionDebug")) {
        AdvancedNotice(
            if (allowed) session.adminText("common.sessionDebug.description")
            else session.adminText("common.sessionDebug.uoaRequired"),
        )
        if (token.isNotEmpty()) {
            val code = JSONObject().put("url", issued?.text("url").orEmpty()).put("token", token).toString(2)
            AdvancedField(session.adminText("common.sessionDebug.jsonLabel")) { NessieCodeBlock(code) }
            AdvancedButton(
                if (copied) session.adminText("common.sessionDebug.copied")
                else session.adminText("common.sessionDebug.copy"),
                icon = NessieIconName.Copy,
            ) { copied = SecretClipboard.copy(context, code, SecretClipboard.CARRY_SECONDS) }
        }
        AdvancedOutcome(actions)
        AdvancedButton(
            if (token.isEmpty()) session.adminText("common.sessionDebug.create")
            else session.adminText("common.sessionDebug.renew"),
            variant = NessieButtonVariant.Primary, loading = actions.busy != null, enabled = allowed,
        ) {
            // A new code ends the one before it.
            val body = JSONObject()
            if (token.isNotEmpty()) body.put("previousToken", token)
            actions.run("issue", session.adminText("common.sessionDebug.importFailed"), exactly = true) {
                val next = session.post("/api/auth/debug-login/admin-issue", body)
                check(next.text("token").isNotEmpty())
                issued = next
                copied = false
            }
        }
    }
}
