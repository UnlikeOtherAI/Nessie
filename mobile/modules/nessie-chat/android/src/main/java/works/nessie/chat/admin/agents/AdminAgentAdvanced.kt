package works.nessie.chat

import android.content.Context
import androidx.compose.runtime.*
import androidx.compose.ui.platform.LocalContext
import java.io.File
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject
import works.nessie.ui.*

/** The parts of an agent few people need: its files, memory, access and activity, and taking it elsewhere or away. */
@Composable
internal fun AdminAgentAdvanced(
    session: AdminSession, agent: AdminAgentRecord, open: (AdminAgentSection) -> Unit, reload: () -> Unit,
) {
    var packing by remember { mutableStateOf(false) }
    var removing by remember { mutableStateOf<AdminAgentRecord?>(null) }
    NessieSection {
        for (section in agent.surfaces) key(section) {
            NessieListRow(
                section.title(session), subtitle = surfaceDetail(session, section),
                leading = NessieRowLeading.Icon(surfaceIcon(section)), accessory = NessieRowAccessory.Chevron,
                onClick = { open(section) },
            )
        }
    }
    if (agent.builtIn) return
    AdminAgentTodosSwitch(session, agent, reload)
    if (!agent.canEdit(session.viewer)) return
    NessieSection {
        NessieListRow(
            session.adminText("agentPage.package.rowTitle"),
            subtitle = session.adminText("agentPage.package.rowBody"),
            leading = NessieRowLeading.Icon(NessieIconName.Download), accessory = NessieRowAccessory.Chevron,
            subtitleLines = 5, onClick = { packing = true },
        )
        NessieListRow(
            session.adminText("agentPage.settings.deleteAgent"),
            subtitle = session.adminText("agentPage.settings.deleteBody"),
            leading = NessieRowLeading.Icon(NessieIconName.Trash), destructive = true, onClick = { removing = agent },
        )
    }
    NessieSheet(
        session.adminText("agentPage.package.title", "name" to agent.name), packing, { packing = false },
        size = NessieSheetSize.Large,
    ) { AdminAgentPackage(session, agent.id) { packing = false } }
    AdminAgentRemoval(session, removing, onClose = { removing = null }) {
        removing = null
        session.back()
    }
}

private fun surfaceIcon(section: AdminAgentSection): NessieIconName = when (section) {
    AdminAgentSection.Documents -> NessieIconName.FileText
    AdminAgentSection.Memories -> NessieIconName.Brain
    AdminAgentSection.Access -> NessieIconName.AccessRules
    else -> NessieIconName.History
}

private fun surfaceDetail(session: AdminSession, section: AdminAgentSection): String = when (section) {
    AdminAgentSection.Documents -> session.adminText("agentPage.advanced.documentsDescription")
    AdminAgentSection.Memories -> session.adminText("agentPage.advanced.memoriesDescription")
    AdminAgentSection.Access -> session.adminText("agentPage.advanced.accessDescription")
    else -> session.adminText("agentPage.advanced.activityDescription")
}

/** Whether an agent keeps to-dos, which an administrator decides. */
@Composable
internal fun AdminAgentTodosSwitch(session: AdminSession, agent: AdminAgentRecord, reload: () -> Unit) {
    val actions = rememberAdminAgentActions(session)
    var pressed by remember(agent.todosEnabled) { mutableStateOf<Boolean?>(null) }
    val allowed = session.viewer.isOwnerOrAdmin && agent.canEdit(session.viewer)
    NessieSection {
        NessieSwitchRow(
            session.adminText("agentPage.config.enableTodos"), pressed ?: agent.todosEnabled,
            { next ->
                pressed = next
                actions.run("todos", session.adminText("agentPage.errors.saveFailed")) {
                    try {
                        session.put(AdminAgentPath.agent(agent.id), agentBody("todosEnabled" to next))
                        reload()
                    } catch (error: PageFailure) {
                        pressed = null
                        throw error
                    }
                }
            },
            detail = session.adminText("agentPage.config.todosHelp"), isBusy = actions.busy != null,
            lockedReason = if (allowed) null else session.adminText("agentPage.config.todosOwnerOnly"),
        )
    }
    AdminAgentProblem(actions)
}

/** What a package of the agent would hold, and the file itself. */
@Composable
private fun AdminAgentPackage(session: AdminSession, agentId: String, close: () -> Unit) {
    val context = LocalContext.current
    val actions = rememberAdminAgentActions(session)
    val path = AdminAgentPath.agent(agentId, "/package")
    AdminAgentLine(session.adminText("agentPage.package.intro"))
    AdminAgentLoad(
        session, "$path/summary",
        explain = { error ->
            if (error.agentCode == "AGENT_STORE_NOT_PUBLISHABLE") session.adminText("agentPage.package.refused")
            else session.errorMessage(error, session.adminText("agentPage.package.failed"))
        },
    ) { answer ->
        val data = answer.obj("data")
        AdminAgentStack {
            PackageContents(session, data)
            AdminAgentProblem(actions)
            val busy = actions.busy != null
            AdminAgentButton(
                if (busy) session.adminText("agentPage.package.downloading")
                else session.adminText("agentPage.package.download"),
                icon = NessieIconName.Download, variant = NessieButtonVariant.Primary, busy = busy,
            ) {
                actions.run("download", session.adminText("agentPage.package.failed")) {
                    sharePackage(session, context, path, data.text("fileName"))
                    close()
                }
            }
        }
    }
}

private suspend fun sharePackage(session: AdminSession, context: Context, path: String, fileName: String) {
    val target = File(context.cacheDir, DocsDownload.cleanName(fileName))
    val kept = pageCacheFile(
        session.page.download(path, target.name, DocsDownload.MAXIMUM_BYTES), context.cacheDir,
    )
    withContext(Dispatchers.IO) { if (kept != target) kept.copyTo(target, overwrite = true) }
    context.shareTableFile(target, "application/zip")
}

@Composable
private fun PackageContents(session: AdminSession, data: JSONObject) {
    val agents = data.rows("agents")
    NessieSection {
        for (row in agents) key(row.id) {
            NessieListRow(
                row.text("name"), subtitle = packageLine(session, row),
                meta = if (row.optBoolean("lead") && agents.size > 1) session.adminText("agentPage.package.lead")
                else null,
                leading = NessieRowLeading.Icon(NessieIconName.Bot), subtitleLines = 3,
            )
        }
    }
    val skills = data.agentTexts("skills")
    if (skills.isNotEmpty()) {
        AdminAgentLine(session.adminText("agentPage.package.skills", "names" to skills.joinToString(", ")))
    }
    val left = data.rows("leftOut")
    if (left.isNotEmpty()) {
        AdminAgentNote(
            left.joinToString("\n") { omission(session, it) },
            title = session.adminText("agentPage.package.leftOutTitle"), tone = NessieTone.Warning,
        )
    }
    AdminAgentLine(session.adminText("agentPage.package.next"))
}

private fun packageLine(session: AdminSession, row: JSONObject): String {
    val words = session.agentWords
    val documents = row.agentWhole("documents")
    val checklists = row.agentWhole("checklists")
    val schedules = row.agentWhole("schedules")
    return agentJoined(
        if (documents == 0) null else words.adminCount("agentPage.package.documents", documents),
        if (checklists == 0) null else words.adminCount("agentPage.package.checklists", checklists),
        if (schedules == 0) null else words.adminCount("agentPage.package.schedules", schedules),
        if (row.optBoolean("picture")) session.adminText("agentPage.package.picture")
        else session.adminText("agentPage.package.noPicture"),
    )
}

private fun omission(session: AdminSession, item: JSONObject): String {
    val kind = item.text("kind")
    val name = "name" to item.text("name")
    val agent = "agent" to item.text("agent")
    return if (kind == "sub_agent" && name.second.isNotEmpty()) {
        session.adminText("agentPage.package.leftOut.sub_agent_named", agent, name)
    } else {
        session.adminText("agentPage.package.leftOut." + kind, agent, name)
    }
}
