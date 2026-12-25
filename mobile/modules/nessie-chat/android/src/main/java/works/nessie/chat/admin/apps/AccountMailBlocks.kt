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
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.json.JSONObject
import works.nessie.ui.*

/** How often a mailbox is checked for missed mail. */
@Composable
internal fun AccountMailSync(session: AdminSession, accountId: String) {
    val path = "/api/v1/identity/accounts/${segment(accountId)}/mail-sync"
    AppsStack {
        AppsProse(session.adminText("settingsConnections.mailSync.description"))
        AppsRead(
            session, "sync-$accountId", { session.get(path) },
            session.adminText("settingsConnections.accountPage.loadError"),
        ) { data, _ ->
            if (data.optBoolean("canManage")) {
                AccountPollInterval(session, path, data)
            } else {
                val minutes = if (data.isNull("pollIntervalMinutes")) 10 else data.optInt("pollIntervalMinutes")
                NessieSection {
                    NessieListRow(
                        session.adminText("settingsConnections.mailSync.everyMinutes", "minutes" to minutes),
                    )
                }
            }
        }
    }
}

/** The interval saves once the person stops typing. */
@Composable
private fun AccountPollInterval(session: AdminSession, path: String, settings: JSONObject) {
    val stored =
        if (settings.isNull("pollIntervalMinutes")) "" else settings.optInt("pollIntervalMinutes").toString()
    var value by remember { mutableStateOf(stored) }
    var saved by remember { mutableStateOf(stored) }
    var state by remember { mutableStateOf(NessieSaveState.Idle) }
    var turn by remember { mutableIntStateOf(0) }
    val typed = value.trim()
    val number = typed.toIntOrNull()?.takeIf { it in 1..1440 }
    val held = typed.isNotEmpty() && number == null

    LaunchedEffect(value, turn) {
        if (typed == saved || held) return@LaunchedEffect
        delay(900)
        state = NessieSaveState.Saving
        try {
            session.put(path, appsBody("pollIntervalMinutes" to number))
            saved = typed
            state = NessieSaveState.Saved
        } catch (error: CancellationException) {
            throw error
        } catch (_: Exception) {
            state = NessieSaveState.Failed
        }
    }

    val hint = session.adminText("settingsConnections.mailSync.defaultHint")
    NessiePageMargin {
        NessieFormField(
            session.adminText("settingsConnections.mailSync.interval"),
            help = if (held) null else hint, error = if (held) hint else null,
        ) {
            NessieTextField(
                value, { value = it }, placeholder = "10", hasError = held, keyboardOptions = appsPortKeyboard,
            )
        }
        NessieSaveStatus(state, onRetry = { turn++ })
    }
    if (state == NessieSaveState.Failed) {
        AppsFailure(session.adminText("settingsConnections.mailSync.saveError"))
    }
}

/** Which agent reads new mail: the whole mailbox first, then the folders that differ from it. */
@Composable
internal fun AccountMailAutomation(session: AdminSession, accountId: String) {
    val path = "/api/v1/identity/accounts/${segment(accountId)}/mail-automation"
    AppsStack {
        AppsProse(session.adminText("settingsConnections.mailAutomation.description"))
        AppsRead(
            session, "automation-$accountId", { session.get(path) },
            session.adminText("settingsConnections.accountPage.loadError"),
        ) { data, _ -> AccountMailRouting(session, path, data) }
    }
}

private fun mailFolderActions(settings: JSONObject): Map<String, String> {
    val actions = settings.obj("folderActions")
    return actions.keys().asSequence().associateWith { actions.text(it) }
}

private fun mailFolderDefault(folder: JSONObject): String =
    if (folder.optBoolean("excluded")) "none" else "inherit"

private fun mailReaderName(settings: JSONObject, agentId: String): String? =
    settings.obj("readerStates").obj(agentId).appsText("name")

@Composable
private fun AccountMailRouting(session: AdminSession, path: String, settings: JSONObject) {
    var defaultAction by remember(settings) { mutableStateOf(settings.text("defaultAction")) }
    var folderActions by remember(settings) { mutableStateOf(mailFolderActions(settings)) }
    var readers by remember(settings) { mutableStateOf(settings.appsStrings("inboxAgentIds")) }
    var added by remember { mutableStateOf(emptyList<String>()) }
    val work = rememberCoroutineScope()
    var state by remember { mutableStateOf(NessieSaveState.Idle) }

    val disabled = !settings.optBoolean("canManage")
    val folders = settings.rows("folders")
    val agents = settings.rows("agents")
    val inbox = folders.firstOrNull { it.appsBool("inbox") ?: (it.id.uppercase() == "INBOX") }
    val inboxOverride = inbox != null && (folderActions[inbox.id] ?: "inherit") != "inherit"
    val extra = readers.filter { id -> mailReaderName(settings, id) != null && agents.none { it.id == id } }
    val readerChoices = agents.map { it.id to it.text("name") } +
        extra.map { it to mailReaderName(settings, it).orEmpty() }
    val listed = folders.filter { it.id in folderActions || it.id in added }
    val unlisted = folders.filter { folder -> listed.none { it.id == folder.id } }

    fun write() {
        val body = appsBody(
            "defaultAction" to defaultAction, "folderActions" to JSONObject(folderActions),
            "inboxAgentIds" to appsArray(readers),
        )
        state = NessieSaveState.Saving
        work.launch {
            try {
                session.put(path, body)
                state = NessieSaveState.Saved
            } catch (error: CancellationException) {
                throw error
            } catch (_: Exception) {
                state = NessieSaveState.Failed
                defaultAction = settings.text("defaultAction")
                folderActions = mailFolderActions(settings)
                readers = settings.appsStrings("inboxAgentIds")
            }
        }
    }

    AppsStack {
        AccountMailPicker(
            session, settings, agents, session.adminText("settingsConnections.mailAutomation.default"),
            defaultAction, inherit = false, disabled = disabled,
        ) { action ->
            if (action != "inherit" && action != defaultAction) {
                defaultAction = action
                write()
            }
        }
        if (inbox != null && readerChoices.isNotEmpty()) {
            AccountInboxReaders(session, settings, readerChoices, readers, inboxOverride, disabled) { id ->
                if (id in readers) {
                    readers = readers - id
                    write()
                } else if (readers.size < 20) {
                    readers = readers + id
                    write()
                }
            }
        }
        listed.forEach { folder ->
            key(folder.id) {
                AccountMailPicker(
                    session, settings, agents, folder.text("name"),
                    folderActions[folder.id] ?: mailFolderDefault(folder), inherit = true, disabled = disabled,
                ) { action ->
                    added = added - folder.id
                    val next = if (action == mailFolderDefault(folder)) {
                        folderActions - folder.id
                    } else {
                        folderActions + (folder.id to action)
                    }
                    if (next != folderActions) {
                        folderActions = next
                        write()
                    }
                }
            }
        }
        if (!disabled && unlisted.isNotEmpty()) {
            AccountMailAddFolder(session, unlisted) { added = added + it }
        }
        AppsProse(session.adminText("settingsConnections.mailAutomation.permissionHint"))
        AccountMailResponder(session, settings)
        NessiePageMargin { NessieSaveStatus(state, onRetry = { write() }) }
        if (state == NessieSaveState.Failed) {
            AppsFailure(session.adminText("settingsConnections.mailSync.saveError"))
        }
    }
}

@Composable
private fun AccountMailPicker(
    session: AdminSession, settings: JSONObject, agents: List<JSONObject>, label: String, selection: String,
    inherit: Boolean, disabled: Boolean, choose: (String) -> Unit,
) {
    val none = session.adminText("settingsConnections.mailAutomation.none")
    val options = buildList {
        val known = selection == "none" || selection == "inherit" || agents.any { it.id == selection }
        if (!known && selection.isNotEmpty()) {
            add(NessieOption(selection, mailReaderName(settings, selection) ?: none))
        }
        if (inherit) {
            add(NessieOption("inherit", session.adminText("settingsConnections.mailAutomation.inherit")))
        }
        add(NessieOption("none", none))
        agents.forEach { add(NessieOption(it.id, it.text("name"))) }
    }
    AppsStack {
        if (disabled) {
            NessieSection {
                NessieValueRow(label, options.firstOrNull { it.value == selection }?.title.orEmpty())
            }
        } else {
            NessiePageMargin {
                NessieFormField(label) { NessieSelect(label, selection, choose, options) }
            }
        }
        AccountMailReaderState(session, settings, selection)
    }
}

/** Why a chosen reader is not reading, with the trigger that says more. */
@Composable
private fun AccountMailReaderState(session: AdminSession, settings: JSONObject, agentId: String) {
    val status = settings.obj("readerStates").obj(agentId)
    val word = status.appsText("status") ?: return
    if (word == "active") return
    val label = when (word) {
        "removed" -> session.adminText("triggers.detail.ticketTriggerRemoved")
        "needs_reauthorization" -> session.adminText("triggers.status.needsReauthorization")
        "paused" -> session.adminText("triggers.status.paused")
        else -> session.adminText("triggers.status.error")
    }
    val trigger = status.appsText("triggerId")
    NessieSection {
        NessieListRow(
            label, accessory = if (trigger == null) null else NessieRowAccessory.Chevron, destructive = true,
            titleLines = 3,
            onClick = trigger?.let { id -> { session.open("/admin/automations/triggers/${segment(id)}") } },
        )
    }
}

@Composable
private fun AccountInboxReaders(
    session: AdminSession, settings: JSONObject, choices: List<Pair<String, String>>, readers: List<String>,
    inboxOverride: Boolean, disabled: Boolean, toggle: (String) -> Unit,
) {
    AppsStack {
        NessieSectionHeader(session.adminText("settingsConnections.mailAutomation.inboxReaders"))
        if (inboxOverride) {
            AppsProse(session.adminText("settingsConnections.mailAutomation.inboxOverride"))
        }
        NessieSection {
            choices.forEach { (id, name) ->
                key(id) {
                    val checked = id in readers
                    if (disabled || inboxOverride) {
                        NessieListRow(
                            name,
                            accessory = NessieRowAccessory.Value(
                                if (checked) session.adminText("settings.common.enabled")
                                else session.adminText("settings.common.disabled"),
                            ),
                        )
                    } else {
                        NessieSwitchRow(name, checked, { toggle(id) })
                    }
                }
            }
        }
        readers.forEach { id -> key(id) { AccountMailReaderState(session, settings, id) } }
    }
}

@Composable
private fun AccountMailAddFolder(session: AdminSession, unlisted: List<JSONObject>, onAdd: (String) -> Unit) {
    val label = session.adminText("settingsConnections.mailAutomation.differentForFolder")
    val options = listOf(NessieOption("", session.adminText("settingsConnections.mailAutomation.add"))) +
        unlisted.map { NessieOption(it.id, it.text("name")) }
    NessiePageMargin {
        NessieFormField(label) {
            NessieSelect(label, "", { if (it.isNotEmpty()) onAdd(it) }, options)
        }
    }
}

@Composable
private fun AccountMailResponder(session: AdminSession, settings: JSONObject) {
    val responder = settings.optJSONObject("clientsResponder") ?: return
    NessieSection {
        NessieListRow(
            session.adminText("settingsConnections.mailAutomation.manageClients"),
            subtitle = session.adminText(
                "settingsConnections.mailAutomation.clientsResponder", "name" to responder.text("name"),
            ),
            accessory = NessieRowAccessory.Chevron, subtitleLines = 8,
            onClick = { session.open(responder.text("settingsUrl")) },
        )
    }
}
