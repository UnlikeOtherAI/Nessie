package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import org.json.JSONObject
import works.nessie.ui.*

private fun AdminSession.storeStanding(listing: JSONObject): String = when (listing.text("status")) {
    "withdrawn" -> adminText("agentStore.listing.manageWithdrawn")
    "removed" -> adminText("agentStore.listing.manageRemoved")
    "draft" -> adminText("agentStore.listing.manageDraft")
    else -> when (listing.text("audience")) {
        "global" -> adminText("agentStore.listing.manageListedGlobal")
        "organization" -> adminText("agentStore.listing.manageListedOrganization")
        else -> adminText("agentStore.listing.manageListedTeam")
    }
}

private fun AdminSession.storeOpenLine(open: JSONObject?): String? {
    if (open == null) return null
    val number = "number" to open.optInt("number")
    return when (open.text("status")) {
        "preparing" -> adminText("agentStore.listing.manageOpenPreparing", number)
        "failed" -> adminText("agentStore.listing.manageOpenFailed", number)
        "in_review" -> adminText("agentStore.listing.manageOpenInReview", number)
        "changes_requested" -> adminText("agentStore.listing.manageOpenChanges", number)
        else -> adminText("agentStore.listing.manageOpenDraft", number)
    }
}

private fun AdminSession.storeLastDecision(last: JSONObject?): String? = when (last?.text("decision")) {
    "changes_requested" -> adminText("agentStore.listing.decisionChanges")
    "rejected" -> adminText("agentStore.listing.decisionRejected")
    "removed" -> adminText("agentStore.listing.decisionRemoved")
    else -> null
}

/** The publisher's side of a listing: where it stands, the next version, withdrawing and removing it. */
@Composable
internal fun StoreListingManage(session: AdminSession, listing: JSONObject, changed: () -> Unit) {
    var withdrawing by remember { mutableStateOf(false) }
    var removing by remember { mutableStateOf(false) }
    var reason by remember { mutableStateOf("") }
    var missingReason by remember { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()

    val manage = listing.obj("manage")
    val name = listing.text("name")
    val path = "$STORE_LISTINGS_API/" + segment(listing.text("slug"))
    val open = manage.optJSONObject("openVersion")
    val source = manage.text("sourceAgentId")

    fun write(target: String, body: JSONObject, fallback: String) {
        if (busy) return
        busy = true
        error = null
        scope.launch {
            try {
                session.post(target, body)
                removing = false
                changed()
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (refused: Exception) {
                error = session.storeRefusal(refused, fallback)
            } finally {
                busy = false
            }
        }
    }

    NessieSection {
        NessieListRow(
            session.storeStanding(listing), subtitle = session.storeOpenLine(open), titleLines = 6,
            subtitleLines = 4,
        )
        val last = manage.optJSONObject("lastDecision")
        session.storeLastDecision(last)?.let { label ->
            NessieListRow(label, subtitle = last?.text("note")?.ifEmpty { null }, subtitleLines = 20)
        }
    }
    StoreBlock {
        val publish = when {
            open == null -> session.adminText("agentStore.listing.publishVersion")
            open.text("status") == "in_review" -> session.adminText("agentStore.listing.openSubmission")
            else -> session.adminText("agentStore.listing.continueDraft")
        }
        NessieButton(
            publish, { session.open("/admin/agents/" + segment(source) + "/publish") },
            variant = NessieButtonVariant.Primary, fullWidth = true,
            enabled = source.isNotEmpty() && (open != null || manage.opt("canPublishVersion") == true),
        )
        if (source.isEmpty()) {
            NessieNotice(session.adminText("agentStore.listing.sourceGone"), tone = NessieTone.Neutral)
        }
        val installs = manage.optInt("installCount")
        if (installs > 0) {
            NessieNotice(
                session.adminPlural("agentStore.listing.installCount", installs), tone = NessieTone.Neutral,
            )
        }
        if (manage.opt("canWithdraw") == true) {
            NessieButton(
                session.adminText("agentStore.listing.withdraw"),
                {
                    error = null
                    withdrawing = true
                },
                destructive = true, fullWidth = true,
            )
        }
        if (manage.opt("canRemove") == true) {
            NessieButton(
                session.adminText("agentStore.listing.remove"),
                {
                    error = null
                    missingReason = false
                    removing = true
                },
                destructive = true, fullWidth = true,
            )
        }
        error?.takeIf { !removing }?.let { NessieNotice(it, tone = NessieTone.Danger) }
    }
    NessieConfirm(
        isPresented = withdrawing,
        title = session.adminText("agentStore.listing.withdrawTitle", "name" to name),
        confirmTitle = session.adminText("agentStore.listing.withdraw"),
        cancelTitle = session.adminText("agentStore.install.cancel"),
        onConfirm = {
            withdrawing = false
            write("$path/withdraw", JSONObject(), session.adminText("agentStore.listing.withdrawError"))
        },
        onDismiss = { withdrawing = false },
        message = session.adminText("agentStore.listing.withdrawBody", "name" to name),
    )
    NessieSheet(
        session.adminText("agentStore.listing.removeTitle", "name" to name), isPresented = removing,
        onClose = { removing = false },
    ) {
        StoreBlock {
            NessieNotice(session.adminText("agentStore.listing.removeBody"), tone = NessieTone.Warning)
            NessieFormField(
                session.adminText("agentStore.listing.removeReason"), isRequired = true,
                error = if (missingReason) session.adminText("agentStore.publish.required") else null,
            ) {
                NessieTextArea(
                    reason, { reason = it }, session.adminText("agentStore.listing.removeReason"),
                    hasError = missingReason,
                )
            }
            error?.let { NessieNotice(it, tone = NessieTone.Danger) }
            val label = if (busy) session.adminText("agentStore.listing.removing")
            else session.adminText("agentStore.listing.remove")
            NessieButton(
                label,
                {
                    val text = reason.trim()
                    missingReason = text.isEmpty()
                    if (text.isNotEmpty()) {
                        write(
                            "$path/remove", JSONObject().put("reason", text.take(2000)),
                            session.adminText("agentStore.listing.removeError"),
                        )
                    }
                },
                destructive = true, fullWidth = true, isLoading = busy, enabled = !busy,
            )
        }
    }
}
