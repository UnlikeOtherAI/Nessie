package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import org.json.JSONObject
import works.nessie.ui.*

private class AdvancedSkillFound(
    val skill: JSONObject, val categories: List<JSONObject>, val pages: List<JSONObject>, opened: JSONObject?,
    asked: String?,
) {
    val page = opened?.takeIf { it.text("kind") != "folder" }
    val folder = if (opened == null) pages.firstOrNull { it.text("kind") == "folder" && it.id == asked }
        else opened.takeIf { it.text("kind") == "folder" }
    val home = AdvancedSkill.home(skill.id)
    val title: String get() {
        val shown = (page ?: folder)?.text("title") ?: return skill.text("name")
        return if (shown == "SKILL.md") skill.text("name") else shown
    }

    fun address(row: JSONObject): String =
        if (row.text("kind") == "folder") advancedPath(home, "folder" to row.id)
        else AdvancedSkill.document(skill.id, row.id)
}

private suspend fun read(session: AdminSession, id: String, page: String?): AdvancedSkillFound = coroutineScope {
    val skill = async { session.get(AdvancedSkill.path(id)) }
    val categories = async { AdvancedSkill.categories(session) }
    val pages = async { AdvancedSkill.all(session, AdvancedSkill.path(id) + "/pages", 4) }
    val opened = page?.let { session.get(AdvancedSkill.path(id, it)) }
    AdvancedSkillFound(
        skill.await(), categories.await(), pages.await().filter { it.text("status") != "archived" }, opened,
        session.query["folder"],
    )
}

/** One skill: a folder of its documents, or one of them. The route says which. */
@Composable
internal fun AdvancedSkillScreen(session: AdminSession, id: String, page: String? = null) {
    val actions = rememberAdvancedActions(session)
    var title by remember { mutableStateOf(session.adminText("platformSkills.title")) }
    AdminScreen(session.page, title, onRefresh = { actions.refresh() }) {
        AdvancedRead(
            session, id + "/" + page.orEmpty(), session.adminText("platformSkills.loadError"),
            version = actions.version, load = { read(session, id, page).also { title = it.title } },
        ) { found -> SkillPlace(session, actions, found) }
    }
}

/** A new skill opens where its instructions are written, and a problem opens in its document. */
private fun asked(session: AdminSession, found: AdvancedSkillFound): AdvancedSkillEdit? {
    val edit = session.query["edit"] ?: return null
    val target = found.page ?: found.folder?.takeIf { edit != "new" }
    return if (target != null) AdvancedSkillEdit(target)
        else AdvancedSkillEdit(null, found.folder?.id.orEmpty(), session.query["title"] ?: "instructions.md")
}

@Composable
private fun SkillPlace(session: AdminSession, actions: AdvancedActions, found: AdvancedSkillFound) {
    var open by remember {
        mutableStateOf(if (found.page != null && session.query["history"] == "1") "history" else "")
    }
    var editing by remember { mutableStateOf(asked(session, found)) }
    AdvancedOutcome(actions)
    SkillPath(session, found)
    SkillPublication(session, actions, found)
    if (found.page != null) SkillReader(session, actions, found, found.page, { open = it }) { editing = it }
    else SkillDirectory(session, actions, found, { open = it }) { editing = it }
    SkillSheets(session, actions, found, open) { open = "" }
    SkillConfirms(session, actions, found, open) { open = "" }
    val edit = editing
    NessieSheet(
        when (edit?.page?.text("kind")) {
            null -> session.adminText("knowledgeContent.newDocument")
            "folder" -> session.adminText("platformSkills.editFolder")
            else -> session.adminText("knowledgeContent.editDocument")
        },
        edit != null, { editing = null }, size = NessieSheetSize.Large,
    ) {
        if (edit != null) AdvancedSkillEditor(session, found.skill, found.pages, edit) { written ->
            editing = null
            actions.refresh()
            actions.notice = session.adminText("platformSkills.versionSaved")
            if (edit.page == null) session.open(AdvancedSkill.document(found.skill.id, written.id))
        }
    }
}

/** The skill and the folders above, each a way back up. */
@Composable
private fun SkillPath(session: AdminSession, found: AdvancedSkillFound) {
    val shown = found.page ?: found.folder
    val above = remember(found) {
        val list = mutableListOf<JSONObject>()
        var next = shown?.text("parentPageId").orEmpty()
        while (list.none { it.id == next }) {
            val parent = found.pages.firstOrNull { it.id == next } ?: break
            list.add(0, parent)
            next = parent.text("parentPageId")
        }
        list
    }
    NessieSection {
        NessieListRow(
            session.adminText("platformSkills.title"), accessory = NessieRowAccessory.Chevron,
            onClick = { session.open(AdvancedSkill.PAGE) },
        )
        NessieListRow(
            found.skill.text("name"), subtitle = found.skill.text("description"), subtitleLines = 6,
            accessory = if (shown == null) null else NessieRowAccessory.Chevron,
            onClick = if (shown == null) null else ({ session.open(found.home) }),
        )
        above.forEach { parent ->
            key(parent.id) {
                NessieListRow(
                    parent.text("title"), leading = NessieRowLeading.Icon(NessieIconName.Folder),
                    accessory = NessieRowAccessory.Chevron, onClick = { session.open(found.address(parent)) },
                )
            }
        }
    }
}

/** Whether agents can read the skill, what the content check found, and the way to publish it. */
@Composable
private fun SkillPublication(session: AdminSession, actions: AdvancedActions, found: AdvancedSkillFound) {
    val skill = found.skill
    var review by remember { mutableStateOf(JSONObject()) }
    val state = review.text("state").ifEmpty { "notChecked" }
    val running = state == "pending" || state == "checking"
    val draft = skill.text("publishedReleaseId").isEmpty()
    // A check takes a while, so its state is read again until it is done.
    LaunchedEffect(skill.advancedCount("revision"), actions.version) {
        while (true) {
            val answer = advancedQuietly { session.get(AdvancedSkill.path(skill.id) + "/check") }
            if (answer.has("digest")) review = answer.obj("review")
            if (review.text("state") !in listOf("pending", "checking")) break
            delay(2_000)
        }
    }
    fun send(step: String, notice: String?) {
        actions.run(step, recover = { AdvancedSkill.refused(session, it) }) {
            val body = JSONObject().put("revision", skill.advancedCount("revision"))
            session.post(AdvancedSkill.path(skill.id) + "/" + step, body)
            actions.refresh()
            actions.notice = notice
        }
    }
    NessieSection {
        NessieListRow(
            when {
                draft -> session.adminText("platformSkills.draft")
                skill.opt("hasUnpublishedChanges") == true -> session.adminText("agentStore.templates.state.changes")
                else -> session.adminText("platformSkills.published")
            },
            subtitle = if (draft) session.adminText("platformSkills.draftHelp")
                else session.adminText("platformSkills.publishedHelp"),
            meta = AdvancedSkill.classification(session, skill, state == "clean"), subtitleLines = 4,
        )
        NessieListRow(
            session.adminText(
                "platformSkills.checkStatus", "status" to session.adminText("platformSkills.check." + state),
            ),
            subtitle = if (state in listOf("blocked", "uncertain", "unavailable", "oversized"))
                session.adminText("platformSkills.checkHelp." + state) else null,
            subtitleLines = 4,
        )
        if (state != "clean") review.rows("units").forEachIndexed { index, unit ->
            key(index) { if (unit.text("state") != "clean") SkillProblem(session, found, unit) }
        }
    }
    AdvancedButton(
        session.adminText("platformSkills.checkContent"), icon = NessieIconName.Checklist,
        loading = actions.busy == "check", enabled = actions.busy == null && !running,
    ) { send("check", null) }
    AdvancedButton(
        session.adminText("platformSkills.publish"), variant = NessieButtonVariant.Primary,
        loading = actions.busy == "publish", enabled = actions.busy == null && state == "clean",
    ) { send("publish", session.adminText("platformSkills.publishedNotice")) }
}

@Composable
private fun SkillProblem(session: AdminSession, found: AdvancedSkillFound, unit: JSONObject) {
    val path = unit.text("path")
    val target = found.pages.firstOrNull { it.text("kind") == "document" && it.text("path") == path }
    NessieListRow(
        if (path == "bundle") session.adminText("common.catalogueCheck.bundle") else path,
        subtitle = AdvancedSkill.problem(session, unit.text("criterion")), subtitleLines = 4,
        accessory = if (target == null) null else NessieRowAccessory.Chevron,
        onClick = if (target == null) null
            else ({ session.open(AdvancedSkill.document(found.skill.id, target.id) + "?edit=1") }),
    )
}

@Composable
private fun SkillDirectory(
    session: AdminSession, actions: AdvancedActions, found: AdvancedSkillFound, open: (String) -> Unit,
    edit: (AdvancedSkillEdit) -> Unit,
) {
    val folder = found.folder
    val children = found.pages.filter { it.text("parentPageId") == folder?.id.orEmpty() }
    AdvancedButton(
        session.adminText("platformSkills.newDocument"), variant = NessieButtonVariant.Primary,
    ) { edit(AdvancedSkillEdit(folder = folder?.id.orEmpty())) }
    AdvancedButton(
        session.adminText("platformSkills.newFolder"), icon = NessieIconName.FolderPlus,
    ) { open("folder") }
    AdvancedButton(session.adminText("platformSkills.details")) { open("details") }
    if (children.isEmpty()) NessieEmptyState(session.adminText("platformSkills.emptyFolder"))
    else AdvancedPages(session, children, { it.id }) { row ->
        NessieListRow(
            row.text("title"), accessory = NessieRowAccessory.Chevron,
            leading = NessieRowLeading.Icon(
                if (row.text("kind") == "folder") NessieIconName.Folder else NessieIconName.FileText,
            ),
            onClick = { session.open(found.address(row)) },
        )
    }
    if (folder != null) {
        AdvancedButton(session.adminText("platformSkills.editFolder")) { edit(AdvancedSkillEdit(folder)) }
        ArchiveButton(session, actions) { open("archive") }
    }
    if (found.skill.text("publishedReleaseId").isNotEmpty()) AdvancedButton(
        session.adminText("platformSkills.unpublish"), destructive = true, loading = actions.busy == "unpublish",
        enabled = actions.busy == null,
    ) { open("unpublish") }
}

@Composable
private fun SkillReader(
    session: AdminSession, actions: AdvancedActions, found: AdvancedSkillFound, page: JSONObject,
    open: (String) -> Unit, edit: (AdvancedSkillEdit) -> Unit,
) {
    val references = remember(found) { advancedSkillReferences(page, found.pages) }
    AdvancedButton(
        session.adminText("platformSkills.edit"), icon = NessieIconName.Pencil, variant = NessieButtonVariant.Primary,
    ) { edit(AdvancedSkillEdit(page)) }
    AdvancedButton(
        session.adminText("platformSkills.history"), icon = NessieIconName.History,
    ) { open("history") }
    NessiePageMargin { TranscriptText(session.page, page.obj("latestVersion").text("body")) }
    if (references.isNotEmpty()) NessieSection(title = session.adminText("platformSkills.references")) {
        references.forEach { row ->
            key(row.id) {
                NessieListRow(
                    row.text("title"), leading = NessieRowLeading.Icon(NessieIconName.FileText),
                    accessory = NessieRowAccessory.Chevron, onClick = { session.open(found.address(row)) },
                )
            }
        }
    }
    ArchiveButton(session, actions) { open("archive") }
    AdvancedSkillSource(session, found.skill.obj("source"))
}

@Composable
private fun ArchiveButton(session: AdminSession, actions: AdvancedActions, onClick: () -> Unit) {
    AdvancedButton(
        session.adminText("platformSkills.archive"), icon = NessieIconName.Archive, destructive = true,
        loading = actions.busy == "archive", enabled = actions.busy == null, onClick = onClick,
    )
}

@Composable
private fun SkillSheets(
    session: AdminSession, actions: AdvancedActions, found: AdvancedSkillFound, open: String, close: () -> Unit,
) {
    NessieSheet(
        session.adminText("platformSkills.details"), open == "details", close, size = NessieSheetSize.Large,
    ) { AdvancedSkillDetails(session, found.skill, found.categories) { actions.refresh() } }
    NessieSheet(session.adminText("platformSkills.newFolder"), open == "folder", close) {
        SkillFolder(session, found) {
            close()
            actions.refresh()
        }
    }
    NessieSheet(
        session.adminText("platformSkills.history"), open == "history", close, size = NessieSheetSize.Large,
    ) {
        if (found.page != null) AdvancedSkillHistory(session, found.page) {
            close()
            actions.refresh()
            actions.notice = session.adminText("platformSkills.restored")
        }
    }
}

@Composable
private fun SkillFolder(session: AdminSession, found: AdvancedSkillFound, done: () -> Unit) {
    val actions = rememberAdvancedActions(session)
    var name by remember { mutableStateOf("") }
    var tried by remember { mutableStateOf(false) }
    AdvancedInput(
        session.adminText("platformSkills.name"), name, { name = it.take(160) }, required = true,
        error = if (tried && name.isBlank()) session.adminText("common.required") else null,
    )
    AdvancedOutcome(actions)
    AdvancedButton(
        session.adminText("platformSkills.newFolder"), variant = NessieButtonVariant.Primary,
        loading = actions.busy != null,
    ) {
        tried = true
        if (name.isNotBlank()) actions.run("folder", recover = { AdvancedSkill.refused(session, it) }) {
            val body = JSONObject().put("kind", "folder").put("title", name.trim())
                .put("parentPageId", found.folder?.id ?: JSONObject.NULL)
            session.post(AdvancedSkill.path(found.skill.id) + "/pages", body)
            done()
        }
    }
}

@Composable
private fun SkillConfirms(
    session: AdminSession, actions: AdvancedActions, found: AdvancedSkillFound, open: String, close: () -> Unit,
) {
    val skill = found.skill
    NessieConfirm(
        isPresented = open == "unpublish", title = session.adminText("platformSkills.unpublish"),
        confirmTitle = session.adminText("platformSkills.unpublish"),
        cancelTitle = session.adminText("platformSkills.cancel"),
        onConfirm = {
            close()
            actions.run("unpublish", recover = { AdvancedSkill.refused(session, it) }) {
                val body = JSONObject().put("revision", skill.advancedCount("revision"))
                session.post(AdvancedSkill.path(skill.id) + "/unpublish", body)
                actions.refresh()
                actions.notice = session.adminText("platformSkills.withdrawn")
            }
        },
        onDismiss = close, message = session.adminText("platformSkills.withdrawWarning"), destructive = true,
    )
    val target = found.page ?: found.folder ?: return
    NessieConfirm(
        isPresented = open == "archive", title = session.adminText("platformSkills.archive"),
        confirmTitle = session.adminText("platformSkills.archive"),
        cancelTitle = session.adminText("platformSkills.cancel"),
        onConfirm = {
            close()
            actions.run("archive", recover = { AdvancedSkill.refused(session, it) }) {
                val body = JSONObject().put("status", "archived").put("revision", target.advancedCount("revision"))
                session.patch(AdvancedSkill.path(skill.id, target.id), body)
                session.back()
            }
        },
        onDismiss = close, message = session.adminText("platformSkills.archiveWarning"), destructive = true,
    )
}
