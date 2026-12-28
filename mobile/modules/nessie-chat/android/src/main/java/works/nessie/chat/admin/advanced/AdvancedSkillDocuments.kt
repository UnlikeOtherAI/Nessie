package works.nessie.chat

import android.net.Uri
import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import org.json.JSONObject
import works.nessie.ui.*

/** Words written for a skill and not yet saved. [parent] is empty for the skill itself. */
private data class AdvancedSkillDraft(
    val title: String, val body: String, val comment: String, val baseRevision: Int?, val parent: String,
    val recoveredText: String = "",
) {
    /** A detected credential never reaches the device's storage. */
    val mayBeKept: Boolean get() = words.all { ChatSecretScan.capture(it) == null }
    val words: List<String> get() = listOf(title, body, comment, recoveredText)

    fun json(): JSONObject =
        JSONObject().put("title", title).put("body", body).put("comment", comment).put("parent", parent)
            .put("baseRevision", baseRevision).put("recoveredText", recoveredText)
}

/** What the editor is open on: an existing page, or a new document in a folder. */
internal class AdvancedSkillEdit(
    val page: JSONObject? = null, val folder: String = "", val title: String = "instructions.md",
)

private const val DRAFT_REST = 500L

private fun skillSnapshot(page: JSONObject?, edit: AdvancedSkillEdit) =
    AdvancedSkillDraft(
        page?.text("title") ?: edit.title, page?.obj("latestVersion")?.text("body").orEmpty(), "",
        page?.advancedCount("revision"), page?.text("parentPageId") ?: edit.folder,
    )

/** Writes one document, or renames and moves a folder. A restored edit keeps its original page revision. */
@Composable
internal fun AdvancedSkillEditor(
    session: AdminSession, skill: JSONObject, pages: List<JSONObject>, edit: AdvancedSkillEdit,
    done: (JSONObject) -> Unit,
) {
    val actions = rememberAdvancedActions(session)
    val page = edit.page
    val folder = page?.text("kind") == "folder"
    var original by remember(skill.id, page?.id, edit.folder, page?.advancedCount("revision")) {
        mutableStateOf(skillSnapshot(page, edit))
    }
    var conflict by remember(skill.id, page?.id) { mutableStateOf(false) }
    var draft by remember(skill.id, page?.id, edit.folder) { mutableStateOf(original) }
    var tried by remember { mutableStateOf(false) }
    var saved by remember { mutableStateOf(false) }
    val place = page?.id ?: edit.folder.ifEmpty { "new" }
    val store = rememberClientDraftStore(session.page, "platform-skill/" + skill.id + "/" + place)
    val restored = KeepSkillDraft(store, original, draft, { saved }) { draft = it }
    val busy = actions.busy != null || !restored
    if (draft.recoveredText.isNotEmpty()) {
        AdvancedLongInput(session.adminText("platformSkills.recoveredText"), draft.recoveredText, {})
    }
    SkillDocumentFields(session, skill, pages, page, draft, tried, !busy) { draft = it }
    AdvancedOutcome(actions)
    if (conflict || draft.baseRevision != original.baseRevision) {
        AdvancedNotice(session.adminText("platformSkills.conflict"), tone = NessieTone.Warning)
        AdvancedButton(session.adminText("platformSkills.reloadLatest"), enabled = !busy) {
            if (page == null) return@AdvancedButton
            actions.run("reload", recover = { AdvancedSkill.refused(session, it) }) {
                val latest = session.get(AdvancedSkill.path(skill.id, page.id))
                val edits = draft.words.filter { it.isNotEmpty() }.joinToString("\n\n")
                original = skillSnapshot(latest, edit)
                draft = original.copy(recoveredText = edits)
                conflict = false
            }
        }
        return
    }
    AdvancedButton(
        if (page == null) session.adminText("knowledgeContent.save")
        else session.adminText("knowledgeContent.saveVersion"),
        variant = NessieButtonVariant.Primary, loading = busy,
    ) {
        tried = true
        val title = draft.title.trim()
        if (title.isEmpty()) return@AdvancedButton
        val body = JSONObject().put("parentPageId", draft.parent.ifEmpty { JSONObject.NULL })
            .put("title", if (folder || title.endsWith(".md")) title else "$title.md")
        if (!folder) {
            body.put("body", draft.body)
            if (draft.comment.isNotBlank()) body.put("changeComment", draft.comment.trim())
        }
        if (page == null) body.put("kind", "document")
        else body.put("revision", draft.baseRevision ?: return@AdvancedButton)
        actions.run("save", recover = {
            if (page != null && advancedStatus(it) == 409) {
                conflict = true
                ""
            } else AdvancedSkill.refused(session, it)
        }) {
            val written = if (page == null) session.post(AdvancedSkill.path(skill.id) + "/pages", body)
                else session.patch(AdvancedSkill.path(skill.id, page.id), body)
            saved = true
            advancedQuietly {
                store.clear()
                JSONObject()
            }
            done(written)
        }
    }
}

/** Keeps what is typed on this device, so closing the editor or a refused save loses nothing. */
@Composable
private fun KeepSkillDraft(
    store: ClientDraftStore, original: AdvancedSkillDraft, draft: AdvancedSkillDraft, saved: () -> Boolean,
    restore: (AdvancedSkillDraft) -> Unit,
): Boolean {
    var read by remember(store) { mutableStateOf(false) }
    val latest by rememberUpdatedState(draft)
    val finished by rememberUpdatedState(saved)
    val put by rememberUpdatedState(restore)
    fun keep() {
        if (!read || finished()) return
        store.enqueueEdit(if (latest == original || !latest.mayBeKept) JSONObject() else latest.json())
    }
    LaunchedEffect(store) {
        val kept = try {
            store.read()
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            JSONObject()
        }
        if (kept.has("title") && latest == original) put(
            AdvancedSkillDraft(
                kept.text("title"), kept.text("body"), kept.text("comment"),
                (kept.opt("baseRevision") as? Number)?.toInt(), kept.text("parent"), kept.text("recoveredText"),
            ),
        )
        read = true
    }
    LaunchedEffect(draft, read) {
        delay(DRAFT_REST)
        keep()
    }
    DisposableEffect(store) { onDispose { keep() } }
    return read
}

@Composable
private fun SkillDocumentFields(
    session: AdminSession, skill: JSONObject, pages: List<JSONObject>, page: JSONObject?, draft: AdvancedSkillDraft,
    tried: Boolean, enabled: Boolean, change: (AdvancedSkillDraft) -> Unit,
) {
    val folder = page?.text("kind") == "folder"
    // A folder never moves into itself or into what it holds.
    val folders = pages.filter { row ->
        row.text("kind") == "folder" && row.id != page?.id &&
            !(folder && row.text("path").startsWith(page?.text("path").orEmpty() + "/"))
    }
    AdvancedInput(
        session.adminText("knowledgeContent.documentTitle"), draft.title, { change(draft.copy(title = it.take(160))) },
        required = true, code = !folder, enabled = enabled,
        error = if (tried && draft.title.isBlank()) session.adminText("knowledgeContent.titleRequired") else null,
    )
    AdvancedChoice(
        session.adminText("platformSkills.location"), draft.parent, { change(draft.copy(parent = it)) },
        listOf(NessieOption("", skill.text("name"))) + folders.map { NessieOption(it.id, it.text("path")) },
        enabled = enabled,
    )
    if (folder) return
    AdvancedLongInput(
        session.adminText("knowledgeContent.documentBody"), draft.body,
        { change(draft.copy(body = it.take(200_000))) }, lines = 12, most = 40, enabled = enabled,
    )
    AdvancedInput(
        session.adminText("knowledgeContent.changeComment"), draft.comment,
        { change(draft.copy(comment = it.take(500))) }, enabled = enabled,
    )
}

/** The earlier versions of a document. Restoring one makes it the newest version. */
@Composable
internal fun AdvancedSkillHistory(session: AdminSession, page: JSONObject, restored: () -> Unit) {
    val actions = rememberAdvancedActions(session)
    var selected by remember { mutableStateOf("") }
    val address = AdvancedSkill.path(page.text("skillId"), page.id)
    AdvancedOutcome(actions)
    AdvancedServerPages(
        session, "$address/versions", failure = session.adminText("platformSkills.loadError"), most = 50,
        keepsTrail = true,
    ) { rows ->
        val version = rows.firstOrNull { it.id == selected } ?: rows.firstOrNull()
        if (version == null) NessieEmptyState(session.adminText("knowledgeContent.noVersionsYetShort"))
        else SkillVersion(session, rows, version, { selected = it }) {
            AdvancedButton(
                session.adminText("knowledgeContent.restoreAsNewVersion"), variant = NessieButtonVariant.Primary,
                loading = actions.busy != null, enabled = version.id != page.obj("latestVersion").id,
            ) {
                actions.run("restore", recover = { AdvancedSkill.refused(session, it) }) {
                    val body = JSONObject().put("versionId", version.id)
                        .put("revision", page.advancedCount("revision"))
                    session.post("$address/restore", body)
                    restored()
                }
            }
        }
    }
}

@Composable
private fun SkillVersion(
    session: AdminSession, rows: List<JSONObject>, version: JSONObject, select: (String) -> Unit,
    restore: @Composable () -> Unit,
) {
    val copy = rememberAdvancedCopy(session)
    AdvancedChoice(
        session.adminText("knowledgeContent.versions"), version.id, select,
        rows.map {
            val number = copy.number(it.advancedCount("versionNumber"))
            NessieOption(it.id, session.adminText("knowledgeContent.versionNumber", "number" to number))
        },
    )
    NessieSection {
        NessieListRow(
            session.adminText(
                "knowledgeContent.versionCreatedBy", "date" to copy.dateTime(version.text("createdAt")),
                "author" to session.adminText("platformSkills.author." + version.text("authorType")),
            ),
            subtitle = version.text("changeComment").ifEmpty { null }, titleLines = 3, subtitleLines = 6,
        )
    }
    NessiePageMargin { TranscriptText(session.page, version.text("body")) }
    restore()
}

private val markdownLink = Regex("""\]\(([^)\s]+)\)""")
private val linkScheme = Regex("^[A-Za-z][A-Za-z0-9+.-]*:")

/** The documents a document points at, as the agent would follow them. */
internal fun advancedSkillReferences(page: JSONObject, pages: List<JSONObject>): List<JSONObject> =
    markdownLink.findAll(page.obj("latestVersion").text("body"))
        .mapNotNull { referenced(it.groupValues[1], page, pages) }.distinctBy { it.id }.toList()

/** Only a plain relative path inside the skill counts, and only when that document exists. */
private fun referenced(href: String, page: JSONObject, pages: List<JSONObject>): JSONObject? {
    if (linkScheme.containsMatchIn(href) || href.startsWith("//") || href.startsWith("#")) return null
    val path = Uri.decode(href.substringBefore('#'))
    if (path.startsWith("/") || path.any { it in "\\:%?#" || it.isISOControl() || it == '\uFFFD' }) return null
    val parts = path.split('/')
    if (parts.any { it.isEmpty() || it == "." || it == ".." }) return null
    val whole = (page.text("path").split('/').dropLast(1) + parts).joinToString("/")
    return pages.firstOrNull { it.text("path") == whole && it.text("kind") == "document" }
}
