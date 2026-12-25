package works.nessie.chat

import androidx.compose.runtime.*
import java.util.UUID
import org.json.JSONObject
import works.nessie.ui.*

private const val CATEGORIES = AdvancedSkill.PATH + "/categories"

/** The revision the next write is based on. It outlives a form that closes while it saves. */
private class AdvancedSkillRevision(var value: Int)

private data class AdvancedSkillFields(
    val name: String, val about: String, val category: String, val endorsed: Boolean,
) {
    val valid: Boolean get() = name.isNotBlank() && about.isNotBlank() && category.isNotEmpty()

    fun body(): JSONObject =
        JSONObject().put("name", name.trim()).put("description", about.trim()).put("categoryId", category)
}

/**
 * What a skill is for and where it belongs. An existing one saves as it changes; a new one is made when asked.
 * [done] hears of a new skill once, and of an existing one after every save.
 */
@Composable
internal fun AdvancedSkillDetails(
    session: AdminSession, skill: JSONObject?, categories: List<JSONObject>, done: (JSONObject) -> Unit,
) {
    val actions = rememberAdvancedActions(session)
    val autosave = rememberAdvancedAutosave()
    val revision = remember { AdvancedSkillRevision(skill?.advancedCount("revision") ?: 0) }
    var tried by remember { mutableStateOf(false) }
    var draft by remember {
        mutableStateOf(
            AdvancedSkillFields(
                skill?.text("name").orEmpty(), skill?.text("description").orEmpty(),
                skill?.text("categoryId") ?: categories.firstOrNull()?.id.orEmpty(),
                skill?.optBoolean("endorsed") ?: false,
            ),
        )
    }
    val busy = actions.busy != null
    fun change(next: AdvancedSkillFields, now: Boolean = false) {
        if (next == draft) return
        draft = next
        if (skill == null) return
        tried = true
        if (!next.valid) return autosave.forget()
        autosave.save(now, { autosave.refusal = AdvancedSkill.refused(session, it) }) {
            val body = next.body().put("endorsed", next.endorsed).put("revision", revision.value)
            val saved = session.patch(AdvancedSkill.path(skill.id), body)
            revision.value = saved.advancedCount("revision")
            done(saved)
        }
    }
    SkillFields(session, draft, categories, tried, !busy) { next, now -> change(next, now) }
    if (draft.category.isEmpty()) AdvancedNotice(session.adminText("platformSkills.chooseCategory"))
    AdvancedOutcome(actions)
    if (skill == null) AdvancedButton(
        if (busy) session.adminText("platformSkills.creating")
        else session.adminText("platformSkills.writeInstructions"),
        variant = NessieButtonVariant.Primary, loading = busy,
    ) {
        tried = true
        if (draft.valid) actions.run("create", recover = { AdvancedSkill.refused(session, it) }) {
            done(session.post(AdvancedSkill.PATH, draft.body().put("slug", "skill-" + UUID.randomUUID())))
        }
    } else {
        NessieSection {
            NessieSwitchRow(
                session.adminText("platformSkills.endorseSkill"), draft.endorsed,
                {
                    tried = true
                    if (draft.valid) change(draft.copy(endorsed = it), now = true)
                },
                detail = session.adminText("platformSkills.endorsementHelp"),
            )
        }
        AdvancedSaveLine(autosave)
    }
}

/** Approval is of what was read, so any other change takes it away. */
@Composable
private fun SkillFields(
    session: AdminSession, draft: AdvancedSkillFields, categories: List<JSONObject>, tried: Boolean,
    enabled: Boolean, change: (AdvancedSkillFields, Boolean) -> Unit,
) {
    val required = session.adminText("common.required")
    AdvancedInput(
        session.adminText("platformSkills.name"), draft.name,
        { if (it.take(120) != draft.name) change(draft.copy(name = it.take(120), endorsed = false), false) },
        required = true, error = if (tried && draft.name.isBlank()) required else null, enabled = enabled,
    )
    AdvancedLongInput(
        session.adminText("platformSkills.description"), draft.about,
        { if (it.take(600) != draft.about) change(draft.copy(about = it.take(600), endorsed = false), false) },
        required = true, error = if (tried && draft.about.isBlank()) required else null, enabled = enabled,
    )
    AdvancedChoice(
        session.adminText("platformSkills.category"), draft.category,
        { change(draft.copy(category = it, endorsed = false), true) },
        categories.map { NessieOption(it.id, it.text("name")) }, required = true, enabled = enabled,
    )
}

/** The categories skills are sorted into. A name saves as it is typed. */
@Composable
internal fun AdvancedSkillCategories(session: AdminSession, categories: List<JSONObject>, changed: () -> Unit) {
    val actions = rememberAdvancedActions(session)
    var name by remember { mutableStateOf("") }
    var missing by remember { mutableStateOf(false) }
    categories.forEach { category ->
        key(category.id) { SkillCategory(session, category, categories.filter { it.id != category.id }, changed) }
    }
    NessieSectionHeader(session.adminText("platformSkills.newCategory"))
    AdvancedInput(
        session.adminText("platformSkills.name"), name, { name = it.take(120) }, required = true,
        error = if (missing && name.isBlank()) session.adminText("common.required") else null,
    )
    AdvancedOutcome(actions)
    AdvancedButton(
        session.adminText("platformSkills.addCategory"), variant = NessieButtonVariant.Primary,
        loading = actions.busy != null,
    ) {
        missing = name.isBlank()
        if (!missing) actions.run("add", session.adminText("platformSkills.categorySaveError"), exactly = true) {
            session.post(CATEGORIES, JSONObject().put("name", name.trim()))
            name = ""
            changed()
        }
    }
}

@Composable
private fun SkillCategory(
    session: AdminSession, category: JSONObject, others: List<JSONObject>, changed: () -> Unit,
) {
    val actions = rememberAdvancedActions(session)
    val autosave = rememberAdvancedAutosave()
    val revision = remember { AdvancedSkillRevision(category.advancedCount("revision")) }
    var name by remember { mutableStateOf(category.text("name")) }
    var destination by remember { mutableStateOf("") }
    val address = CATEGORIES + "/" + segment(category.id)
    val failure = session.adminText("platformSkills.categorySaveError")
    // Another person's change to this category: the next write starts from it.
    LaunchedEffect(category) { revision.value = maxOf(revision.value, category.advancedCount("revision")) }
    NessieSectionHeader(category.text("name"))
    AdvancedInput(
        session.adminText("platformSkills.name"), name,
        { typed ->
            val given = typed.take(120)
            if (given != name) {
                name = given
                if (given.isBlank()) autosave.forget()
                else autosave.save(false, { autosave.refusal = failure }) {
                    val body = JSONObject().put("archive", false).put("name", given.trim())
                        .put("revision", revision.value)
                    revision.value = session.patch(address, body).advancedCount("revision")
                    changed()
                }
            }
        },
        required = true, error = if (name.isBlank()) session.adminText("common.required") else null,
    )
    AdvancedSaveLine(autosave)
    AdvancedChoice(
        session.adminText("platformSkills.moveBeforeArchive"), destination, { destination = it },
        listOf(NessieOption("", session.adminText("platformSkills.emptyCategoryOnly"))) +
            others.map { NessieOption(it.id, it.text("name")) },
    )
    AdvancedOutcome(actions)
    AdvancedButton(
        session.adminText("platformSkills.archive"), destructive = true, loading = actions.busy != null,
        enabled = autosave.state != NessieSaveState.Saving,
    ) {
        autosave.forget()
        val body = JSONObject().put("archive", true).put("name", name.trim().ifEmpty { category.text("name") })
            .put("revision", revision.value)
        if (destination.isNotEmpty()) body.put("moveToCategoryId", destination)
        actions.run("archive", failure, exactly = true) {
            session.patch(address, body)
            changed()
        }
    }
}

private val exactCommit = Regex("[a-f0-9]{40}")

/** Skills from one exact version of the public repository. They arrive unpublished. */
@Composable
internal fun AdvancedSkillImport(session: AdminSession, done: () -> Unit) {
    val actions = rememberAdvancedActions(session)
    var commit by remember { mutableStateOf("") }
    var preview by remember { mutableStateOf<JSONObject?>(null) }
    var selected by remember { mutableStateOf(emptySet<String>()) }
    val failure = session.adminText("platformSkills.importError")
    val busy = actions.busy != null
    val found = preview
    AdvancedInput(
        session.adminText("platformSkills.importCommit"), commit,
        { typed ->
            val given = typed.trim().take(40)
            if (given != commit) {
                commit = given
                preview = null
            }
        },
        required = true, help = session.adminText("platformSkills.importHelp"), code = true, enabled = !busy,
    )
    found?.rows("skills")?.forEach { skill ->
        val slug = skill.text("slug")
        key(slug) {
            ImportCandidate(session, skill, slug in selected) { included ->
                if (!busy) selected = if (included) selected + slug else selected - slug
            }
        }
    }
    AdvancedOutcome(actions)
    AdvancedButton(
        if (found == null) session.adminText("platformSkills.previewImport")
        else session.adminText("platformSkills.importDrafts"),
        variant = NessieButtonVariant.Primary, loading = busy,
        enabled = if (found == null) exactCommit.matches(commit) else selected.isNotEmpty(),
    ) {
        if (found == null) actions.run("preview", failure, exactly = true) {
            val answer = session.post(AdvancedSkill.PATH + "/import/preview", JSONObject().put("commit", commit))
            preview = answer
            selected = answer.rows("skills").map { it.text("slug") }.toSet()
        } else actions.run("import", failure, exactly = true) {
            val slugs = found.rows("skills").map { it.text("slug") }.filter { it in selected }
            session.post(
                AdvancedSkill.PATH + "/import",
                JSONObject().put("commit", found.text("commit")).put("slugs", slugs.advancedArray()),
            )
            done()
        }
    }
}

@Composable
private fun ImportCandidate(
    session: AdminSession, skill: JSONObject, included: Boolean, include: (Boolean) -> Unit,
) {
    var opened by remember { mutableStateOf(false) }
    NessieSection {
        NessieListRow(
            skill.text("name"), subtitle = skill.text("description"), meta = skill.text("category"),
            subtitleLines = 4, onClick = { opened = !opened },
        )
        NessieSwitchRow(session.adminText("platformSkills.includeSkill"), included, include)
    }
    if (opened) AdvancedSkillSource(session, skill.obj("source"))
}

/** Where imported guidance comes from, who wrote it and the terms it carries. */
@Composable
internal fun AdvancedSkillSource(session: AdminSession, source: JSONObject) {
    val repository = source.text("repository")
    if (repository.isEmpty()) return
    val from = source.obj("distribution")
    val notices = source.advancedStrings("notices")
    NessieSection {
        NessieListRow(
            session.adminText("platformSkills.sourceTitle"), accessory = NessieRowAccessory.Chevron,
            subtitle = listOf(
                repository, source.advancedStrings("authors").joinToString(", ") + " · " + source.text("license"),
                session.adminText("platformSkills.sourceCommit", "commit" to source.text("commit")),
                source.text("changes"),
            ).filter { it.isNotEmpty() }.joinToString("\n"),
            subtitleLines = 12, onClick = { session.openExternal(repository) },
        )
        if (from.text("repository").isNotEmpty()) NessieListRow(
            session.adminText("platformSkills.distribution"), accessory = NessieRowAccessory.Chevron,
            subtitle = from.text("repository") + " · " + from.text("commit"), subtitleLines = 4,
            onClick = { session.openExternal(from.text("repository") + "/tree/" + from.text("commit")) },
        )
        if (notices.isNotEmpty()) NessieListRow(
            session.adminText("platformSkills.licenseNotices"), subtitle = notices.joinToString("\n"),
            subtitleLines = 40,
        )
    }
    source.rows("licenseNotices").forEach { file ->
        key(file.text("path")) { AdvancedFold(file.text("path")) { NessieCodeBlock(file.text("body")) } }
    }
}
