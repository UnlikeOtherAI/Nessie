package works.nessie.chat

import androidx.compose.foundation.layout.Row
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import java.text.Collator
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import org.json.JSONObject
import works.nessie.ui.*

private const val SKILL_SEARCH_REST = 300L

/** Which published skills an agent may use, and which it reads before every task. */
@Composable
internal fun AdminAgentSkills(session: AdminSession, agent: AdminAgentRecord) {
    val scope = rememberCoroutineScope()
    val policy = remember(session, agent.id) { AdminAgentSkillPolicy(session, agent.id, scope) }
    var reading by remember { mutableStateOf<JSONObject?>(null) }
    LaunchedEffect(policy) { policy.load() }
    val saved = policy.saved
    val problem = policy.problem
    when {
        saved != null && saved.opt("supported") == false ->
            AdminAgentNote(session.adminText("platformSkills.unsupportedSkills"))
        saved != null -> {
            ChosenSkills(session, agent, policy, saved)
            SkillCatalogue(session, agent, policy) { reading = it }
        }
        problem != null -> NessieErrorState(
            problem, layout = NessieStateLayout.Inline, onRetry = { scope.launch { policy.load() } },
        )
        else -> NessieSkeleton(count = 5)
    }
    NessieSheet(
        reading?.text("name").orEmpty(), reading != null, { reading = null }, size = NessieSheetSize.Large,
    ) {
        reading?.let { AdminAgentSkillReader(session, AdminAgentPath.agent(agent.id, "/skills"), it.id) }
    }
}

/** Choices for skills nobody publishes any more, which stop a task until they are dropped. */
@Composable
private fun ChosenSkills(
    session: AdminSession, agent: AdminAgentRecord, policy: AdminAgentSkillPolicy, saved: JSONObject,
) {
    val warning = NessieRowLeading.Icon(NessieIconName.Warning, NessieTone.Warning)
    AdminAgentLine(session.adminText("platformSkills.agentIntro", "name" to agent.name))
    for (row in saved.rows("effective").filterNot { it.optBoolean("available") }) key(row.text("skillId")) {
        NessieSection {
            NessieListRow(
                row.text("name"),
                subtitle = agentJoined(
                    session.adminText("platformSkills.unavailableSkill"),
                    adminAgentSkillClass(session, row.text("classification")),
                ),
                leading = warning,
            )
            SkillSwitches(session, agent, policy, row.text("skillId"), row.text("defaultLoadMode"), withdrawn = true)
        }
    }
    if (policy.missing.isNotEmpty()) NessieSection {
        for (slug in policy.missing) key(slug) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                NessieListRow(
                    slug, Modifier.weight(1f), subtitle = session.adminText("platformSkills.unavailableSkill"),
                    leading = warning,
                )
                if (policy.editable) {
                    val drop = NessieMenuItem(
                        session.adminText("platformSkills.removeSelection"), icon = NessieIconName.Trash,
                        destructive = true,
                    ) { policy.remove(slug) }
                    NessieMoreButton(listOf(listOf(drop)))
                }
            }
        }
    }
}

@Composable
private fun SkillCatalogue(
    session: AdminSession, agent: AdminAgentRecord, policy: AdminAgentSkillPolicy, read: (JSONObject) -> Unit,
) {
    val base = AdminAgentPath.agent(agent.id, "/skills")
    var words by remember { mutableStateOf("") }
    var search by remember { mutableStateOf("") }
    var category by remember(base) { mutableStateOf("") }
    var attempt by remember(base) { mutableIntStateOf(0) }
    var categories by remember(session, base) { mutableStateOf(SkillCategories()) }
    LaunchedEffect(session, base, attempt) {
        categories = categories.copy(failed = false)
        categories = skillCategories(session, base)
    }
    LaunchedEffect(words) {
        delay(SKILL_SEARCH_REST)
        search = words.trim()
    }
    NessiePageMargin {
        NessieSearchField(words, { words = it }, placeholder = session.adminText("platformSkills.search"))
    }
    if (categories.rows.isNotEmpty() || category.isNotEmpty()) {
        val all = session.adminText("platformSkills.allCategories")
        val options = buildList {
            add(NessieOption("", all))
            if (category.isNotEmpty() && categories.rows.none { it.id == category }) {
                add(NessieOption(category, session.adminText("platformSkills.categoryUnavailable")))
            }
            categories.rows.forEach { add(NessieOption(it.id, it.text("name"))) }
        }
        AdminAgentField(session.adminText("platformSkills.category")) {
            NessieSelect(all, category, { category = it }, options = options)
        }
    }
    policy.failure?.let { failure ->
        AdminAgentNote(
            if (failure == AdminAgentSkillPolicy.Failure.Conflict) session.adminText("platformSkills.agentConflict")
            else session.adminText("platformSkills.saveError"),
            tone = NessieTone.Danger,
        )
    }
    val path = AdminAgentPath.query("$base/catalogue", "limit" to "20", "query" to search, "categoryId" to category)
    AdminAgentFeed(session, path, failure = session.adminText("platformSkills.loadError")) { rows ->
        if (categories.failed) NessieErrorState(
            session.adminText("platformSkills.categoriesLoadFailed"),
            layout = NessieStateLayout.Inline, onRetry = { attempt += 1 },
        )
        if (rows.isEmpty()) {
            val filtered = search.isNotEmpty() || category.isNotEmpty()
            val title = if (filtered) session.adminText("platformSkills.noMatches")
                else session.adminText("platformSkills.noneAvailable")
            NessieEmptyState(title, icon = NessieIconName.Book) {
                if (filtered) {
                    NessieButton(session.adminText("platformSkills.clearSearch"), {
                        words = ""
                        category = ""
                    })
                }
            }
        }
        for (row in rows) key(row.id) {
            NessieSection {
                NessieListRow(
                    row.text("name"), subtitle = row.text("description"),
                    meta = agentJoined(
                        row.text("category"), adminAgentSkillClass(session, row.text("classification")),
                    ),
                    leading = NessieRowLeading.Icon(NessieIconName.Book), accessory = NessieRowAccessory.Chevron,
                    subtitleLines = 4, onClick = { read(row) },
                )
                SkillSwitches(session, agent, policy, row.id, row.text("defaultLoadMode"), withdrawn = false)
            }
        }
    }
}

@Composable
private fun SkillSwitches(
    session: AdminSession, agent: AdminAgentRecord, policy: AdminAgentSkillPolicy, skill: String, shipped: String,
    withdrawn: Boolean,
) {
    val choice = policy.choice(skill, shipped)
    val locked = if (policy.editable) null else session.adminText("agentPage.access.readDescription")
    NessieSwitchRow(
        session.adminText("platformSkills.canUse", "name" to agent.name), choice.use,
        { use -> policy.choose(skill, shipped, AdminAgentSkillChoice(use, use && shipped == "always")) },
        detail = if (shipped.isEmpty()) null else session.adminText("platformSkills.addedByNessie"),
        lockedReason = locked,
    )
    if (!withdrawn && choice.use) NessieSwitchRow(
        session.adminText("platformSkills.readAtStart"), choice.always,
        { always -> policy.choose(skill, shipped, AdminAgentSkillChoice(use = true, always = always)) },
        lockedReason = locked,
    )
}

private data class SkillCategories(val rows: List<JSONObject> = emptyList(), val failed: Boolean = false)

/** Keep the choices already read if a later page fails. */
private suspend fun skillCategories(session: AdminSession, base: String): SkillCategories {
    val rows = mutableListOf<JSONObject>()
    var cursor = ""
    var failed = false
    try {
        do {
            val slice = AdminAgentSlice.of(
                session.envelope(AdminAgentPath.query("$base/categories", "limit" to "50", "cursor" to cursor)),
            )
            rows += slice.rows
            cursor = slice.next
        } while (cursor.isNotEmpty())
    } catch (gone: CancellationException) {
        throw gone
    } catch (_: Exception) {
        failed = true
    }
    val names = Collator.getInstance(session.page.copy.locale)
    val sorted = rows.sortedWith { left, right ->
        val places = left.agentWhole("position").compareTo(right.agentWhole("position"))
        if (places != 0) places else names.compare(left.text("name"), right.text("name"))
    }
    return SkillCategories(sorted, failed)
}

internal fun adminAgentSkillClass(session: AdminSession, value: String): String? = when (value) {
    "nessie_made" -> session.adminText("platformSkills.classification.nessie_made")
    "nessie_approved" -> session.adminText("platformSkills.classification.nessie_approved")
    "checked" -> session.adminText("platformSkills.classification.checked")
    "public_unverified" -> session.adminText("platformSkills.classification.public_unverified")
    else -> null
}
