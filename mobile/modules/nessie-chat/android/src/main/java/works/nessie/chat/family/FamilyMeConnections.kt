package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import org.json.JSONObject
import works.nessie.ui.*

private class FamilyAccounts(val accounts: List<JSONObject>, val offered: List<String>)

private suspend fun PageSession.familyAccounts(): FamilyAccounts = coroutineScope {
    val connections = async { projObj("/api/v1/comms/connections").rows("connections") }
    val offered = async { familyOfferedProviders() }
    FamilyAccounts(
        connections.await().filter {
            it.text("provider") in FAMILY_PROVIDERS && it.text("status") != "disconnected"
        },
        offered.await(),
    )
}

/**
 * The person's own email and calendar: which accounts are connected and the consent flow to
 * connect one, sign in again or allow the calendar again (`ConnectionsCard.tsx`).
 */
@Composable
internal fun FamilyMeConnections(session: PageSession, revision: Int) {
    val actions = rememberActions()
    val host = LocalClientsAccountAuthorization.current
    val read = readPage("family-accounts", actions.version + revision) { session.familyAccounts() }
    val failure = session.famHome("me.connections.startFailed")
    fun connect(provider: String, connectionId: String?, calendarOnly: Boolean) {
        if (actions.busy != null) return
        actions.submit("family-consent", failure) {
            if (session.familyConsent(checkNotNull(host), provider, connectionId, calendarOnly)) actions.refresh()
        }
    }
    NessieSection(title = session.famHome("me.connections.title")) {
        val data = read.value
        when {
            data == null && read.failed -> NessieErrorState(
                session.famHome("me.connections.loadFailed"), layout = NessieStateLayout.Inline,
                onRetry = actions::refresh)
            data == null -> NessieSpinner(label = session.famHome("me.connections.loading"))
            else -> {
                data.accounts.forEach { account ->
                    val status = account.text("status")
                    val provider = account.text("provider")
                    val refused = status == "active" && account.text("healthReason") == "calendar_not_allowed"
                    val line = when {
                        status != "active" -> "me.connections.needsSignIn"
                        refused -> "me.connections.calendarRefused"
                        else -> "me.connections.connected.$provider"
                    }
                    NessieListRow(
                        account.text("externalUserId"), subtitle = session.famHome(line), subtitleLines = 3)
                    if (status == "needs_reauthorization") NessiePageMargin {
                        NessieLink(session.famHome("me.connections.signInAgain"), {
                            connect(provider, account.id, calendarOnly = false)
                        })
                    } else if (refused) NessiePageMargin {
                        NessieLink(session.famHome("me.connections.allowCalendar"), {
                            connect(provider, account.id, calendarOnly = true)
                        })
                    }
                }
                if (data.accounts.isEmpty()) {
                    val none = if (data.offered.isEmpty()) "me.connections.noProvider" else "me.connections.none"
                    NessieListRow(session.famHome(none), titleLines = 4)
                }
                data.offered.forEachIndexed { index, provider ->
                    NessiePageMargin {
                        NessieButton(
                            session.famHome("me.connections.connect.$provider"),
                            { connect(provider, null, calendarOnly = false) },
                            variant = if (index == 0 && data.accounts.isEmpty()) NessieButtonVariant.Primary
                                else NessieButtonVariant.Secondary,
                            fullWidth = true, enabled = actions.busy == null,
                        )
                    }
                }
                actions.error?.let { NessieErrorState(it, layout = NessieStateLayout.Inline) }
            }
        }
    }
    FamilyVisibilityChoice(session)
}
