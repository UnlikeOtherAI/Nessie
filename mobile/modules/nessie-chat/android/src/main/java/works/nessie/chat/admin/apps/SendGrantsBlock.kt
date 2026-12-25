package works.nessie.chat

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import kotlinx.coroutines.CancellationException
import org.json.JSONObject
import works.nessie.ui.*

/** Which agents may act on this account's calendar without asking each time. */
@Composable
internal fun SendGrantsBlock(
    session: AdminSession, connection: JSONObject, grants: List<JSONObject>, canAdd: Boolean,
    onChanged: () -> Unit,
) {
    var rows by remember {
        mutableStateOf(grants.filter { it.text("connectionId") == connection.id })
    }
    var choices by remember { mutableStateOf(emptyList<JSONObject>()) }
    var adding by remember { mutableStateOf(false) }
    var editing by remember { mutableStateOf("") }
    var boundary by remember { mutableStateOf("") }
    val write = rememberAppsWrite(session)
    val grantsPath = "/api/v1/comms/gmail/send-grants"

    LaunchedEffect(Unit) { choices = sendGrantAgents(session) }

    suspend fun reload() {
        try {
            rows = session.get(grantsPath).rows("grants").filter { it.text("connectionId") == connection.id }
        } catch (error: CancellationException) {
            throw error
        } catch (error: Exception) {
            write.failure = session.appsError(error)
        }
        onChanged()
    }

    val granted = rows.map { it.text("agentId") }.toSet()
    val available = choices.filter { it.id !in granted }

    AppsStack {
        val grant = rows.firstOrNull { it.id == editing }
        if (grant != null) {
            NessieSection { NessieListRow(grant.text("agentName")) }
            AppsFailure(write.failure)
            SendBoundaryField(session, boundary) { boundary = it }
            AppsAction(
                session.adminText("common.save"), variant = NessieButtonVariant.Primary,
                disabled = write.busy || boundary.isBlank(),
            ) {
                write.run(session.adminText("settingsConnections.sendAuthorization.saveError")) {
                    session.post(
                        grantsPath,
                        appsBody(
                            "connectionId" to grant.text("connectionId"), "agentId" to grant.text("agentId"),
                            "duration" to "30d", "mode" to "judged", "boundary" to boundary,
                        ),
                    )
                    editing = ""
                    reload()
                }
            }
            AppsAction(session.adminText("common.close"), disabled = write.busy) { editing = "" }
        } else {
            AppsProse(session.adminText("settingsConnections.sendAuthorization.description"))
            AppsFailure(write.failure)
            SendGrantList(
                session, rows, write.busy,
                onEdit = {
                    boundary = it.text("boundary")
                    editing = it.id
                },
                onRevoke = { id ->
                    write.run(session.adminText("settingsConnections.sendAuthorization.revokeError")) {
                        session.delete("$grantsPath/${segment(id)}")
                        reload()
                    }
                },
            )
            if (canAdd && adding) {
                SendGrantForm(
                    session, connection, available, write, onCancel = { adding = false },
                ) { body ->
                    write.run(session.adminText("settingsConnections.send.saveError")) {
                        session.post(grantsPath, body)
                        adding = false
                        reload()
                    }
                }
            } else if (canAdd) {
                AppsAction(
                    session.adminText("settingsConnections.send.add"), disabled = available.isEmpty(),
                ) { adding = true }
            }
        }
    }
}

/** The Personal Assistant is not in the agents list, and is the one most people want here. */
private suspend fun sendGrantAgents(session: AdminSession): List<JSONObject> {
    val assistant = try {
        session.get("/api/v1/messaging/personal-assistant").optJSONObject("agent")
    } catch (error: CancellationException) {
        throw error
    } catch (_: Exception) {
        null
    }
    val agents = try {
        session.envelope("/api/v1/agents").rows("data")
    } catch (error: CancellationException) {
        throw error
    } catch (_: Exception) {
        emptyList()
    }
    val first = listOfNotNull(assistant)
    return first + agents.filter { agent -> first.none { it.id == agent.id } }
}

/** The note the agent decides within, with its starting points. */
@Composable
private fun SendBoundaryField(session: AdminSession, text: String, onText: (String) -> Unit) {
    val empty = text.isNotEmpty() && text.isBlank()
    val presets = listOf(
        session.adminText("settingsConnections.boundary.routine") to
            session.adminText("settingsConnections.boundary.routineText"),
        session.adminText("settingsConnections.boundary.exceptCommitments") to
            session.adminText("settingsConnections.boundary.exceptCommitmentsText"),
        session.adminText("settingsConnections.boundary.scheduling") to
            session.adminText("settingsConnections.boundary.schedulingText"),
    )
    AppsStack {
        presets.forEach { (label, value) ->
            key(label) { AppsAction(label) { onText(value) } }
        }
        NessiePageMargin {
            NessieFormField(
                session.adminText("settingsConnections.boundary.ariaLabel"),
                help = session.adminText("settingsConnections.boundary.help"),
                error = if (empty) session.adminText("settingsConnections.boundary.emptyError") else null,
            ) {
                NessieTextArea(
                    text, onText, placeholder = session.adminText("settingsConnections.boundary.placeholder"),
                    minLines = 3, maxLines = 8, hasError = empty,
                )
            }
        }
    }
}

private fun sendGrantDetail(session: AdminSession, row: JSONObject): String {
    val judged = row.text("mode") == "judged"
    val expires = row.text("expiresAt")
    val lines = mutableListOf(
        if (judged) session.adminText("settingsConnections.sendAuthorization.judged")
        else session.adminText("settingsConnections.sendAuthorization.onRequest"),
        if (expires.isEmpty()) {
            session.adminText("settingsConnections.sendAuthorization.untilRevoked")
        } else {
            session.adminText(
                "settingsConnections.sendAuthorization.untilDate", "date" to session.appsDateTime(expires),
            )
        },
    )
    if (judged) {
        val sent = row.optInt("decidedCount")
        val asked = row.optInt("askedCount")
        lines.add(
            if (sent == 0 && asked == 0) {
                session.adminText("settingsConnections.sendAuthorization.noDecisions")
            } else {
                appsJoin(
                    session.adminText("settingsConnections.sendAuthorization.sentCount", "count" to sent),
                    session.adminText("settingsConnections.sendAuthorization.askedCount", "count" to asked),
                )
            },
        )
        lines.add(row.text("boundary"))
    }
    return lines.filter { it.isNotEmpty() }.joinToString("\n")
}

@Composable
private fun SendGrantList(
    session: AdminSession, rows: List<JSONObject>, busy: Boolean, onEdit: (JSONObject) -> Unit,
    onRevoke: (String) -> Unit,
) {
    if (rows.isEmpty()) {
        AppsProse(session.adminText("settingsConnections.sendAuthorization.empty"))
        return
    }
    rows.forEach { row ->
        key(row.id) {
            val judged = row.text("mode") == "judged"
            NessieSection {
                NessieListRow(
                    row.text("agentName"), subtitle = sendGrantDetail(session, row),
                    meta = row.appsText("accountEmail"),
                    accessory = if (judged) NessieRowAccessory.Chevron else null, subtitleLines = 12,
                    onClick = if (judged) {
                        { onEdit(row) }
                    } else {
                        null
                    },
                )
            }
            AppsAction(
                session.adminText("settingsConnections.sendAuthorization.revoke"), destructive = true,
                disabled = busy,
            ) { onRevoke(row.id) }
        }
    }
}

@Composable
private fun SendGrantForm(
    session: AdminSession, connection: JSONObject, available: List<JSONObject>, write: AppsWrite,
    onCancel: () -> Unit, onSave: (JSONObject) -> Unit,
) {
    var agentId by remember { mutableStateOf("") }
    var mode by remember { mutableStateOf("judged") }
    var boundary by remember { mutableStateOf("") }
    var problem by remember { mutableStateOf<String?>(null) }
    val choose = session.adminText("settingsConnections.send.chooseAgent")
    val options = listOf(NessieOption("", choose)) + available.map {
        NessieOption(it.id, appsAgentName(session, it.text("name"), it.text("visibility")))
    }
    NessiePageMargin {
        NessieFormField(session.adminText("settingsConnections.send.agent")) {
            NessieSelect(choose, agentId, { agentId = it }, options)
        }
    }
    NessieSection(
        title = session.adminText(
            "settingsConnections.send.allowedWith", "account" to connection.text("externalUserId"),
        ),
    ) {
        NessieChoiceRow(
            session.adminText("settingsConnections.send.judged"), mode == "judged", { mode = "judged" },
            detail = session.adminText("settingsConnections.send.judgedDescription"),
        )
        NessieChoiceRow(
            session.adminText("settingsConnections.send.always"), mode == "always", { mode = "always" },
            detail = session.adminText("settingsConnections.send.alwaysDescription"),
        )
    }
    if (mode == "judged") SendBoundaryField(session, boundary) { boundary = it }
    AppsFailure(problem)
    AppsProse(session.adminText("settingsConnections.send.scopeNotice"))
    AppsAction(
        session.adminText("settingsConnections.send.save"), variant = NessieButtonVariant.Primary,
        disabled = write.busy || (mode == "judged" && boundary.isBlank()),
    ) {
        problem = null
        if (agentId.isEmpty()) {
            problem = session.adminText("settingsConnections.send.chooseAgentError")
        } else {
            val body = appsBody(
                "connectionId" to connection.id, "agentId" to agentId, "duration" to "forever", "mode" to mode,
            )
            if (mode == "judged") body.put("boundary", boundary)
            onSave(body)
        }
    }
    AppsAction(session.adminText("settingsConnections.send.cancel"), disabled = write.busy, onClick = onCancel)
}
