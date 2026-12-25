package works.nessie.chat

import android.icu.text.Collator
import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

/** Where platform skills live, and what every screen about them says the same way. */
internal object AdvancedSkill {
    const val PATH = "/api/v1/agents/platform-skills"
    const val PAGE = "/admin/advanced/skills"
    private val criteria = mapOf(
        "secret.material" to "secretMaterial", "enc.bidi" to "bidi", "enc.zero-width" to "zeroWidth",
        "enc.tag-chars" to "tagChars", "enc.blob" to "encoded", "enc.hidden-markup" to "hiddenMarkup",
        "integrity.path" to "invalidPath", "integrity.dependencies" to "incomplete",
        "integrity.complete_size" to "tooLarge", "integrity.answer" to "invalidAnswer", "override" to "override",
        "exfiltration" to "exfiltration", "credentials" to "credentials", "concealment" to "concealment",
        "remote_instructions" to "remoteInstructions", "unauthorized_actions" to "unauthorizedActions",
        "private_material" to "privateMaterial", "uncertain" to "uncertain",
    )

    fun path(id: String): String = PATH + "/" + segment(id)
    fun path(id: String, page: String): String = path(id) + "/pages/" + segment(page)
    fun home(id: String): String = PAGE + "/" + segment(id)
    fun document(id: String, page: String): String = home(id) + "/pages/" + segment(page)

    fun classification(session: AdminSession, skill: JSONObject, clean: Boolean): String = when {
        skill.text("origin") == "nessie" -> session.adminText("platformSkills.classification.nessie_made")
        skill.optBoolean("endorsed") -> session.adminText("platformSkills.classification.nessie_approved")
        clean -> session.adminText("platformSkills.classification.checked")
        else -> session.adminText("platformSkills.classification.public_unverified")
    }

    /** What to change, in Nessie's own words. An unknown criterion never becomes copy. */
    fun problem(session: AdminSession, criterion: String): String {
        val key = criteria[criterion] ?: return session.adminText("common.catalogueCheck.unknown")
        return session.adminText("common.catalogueCheck.criteria." + key)
    }

    fun refused(session: AdminSession, error: Exception): String =
        if (advancedStatus(error) == 409) session.adminText("platformSkills.conflict")
        else advancedFailure(session, error, session.adminText("platformSkills.saveError"))

    /** Every row of a list the server gives fifty at a time. */
    suspend fun all(session: AdminSession, path: String, most: Int): List<JSONObject> {
        val rows = mutableListOf<JSONObject>()
        var cursor = ""
        repeat(most) {
            val answer = session.envelope(advancedPath(path, "cursor" to cursor, "limit" to "50"))
            rows += answer.rows("data")
            if (!answer.obj("meta").optBoolean("hasMore")) return rows
            cursor = answer.obj("meta").text("nextCursor")
            check(cursor.isNotEmpty())
        }
        error("The list is longer than a skill may be")
    }

    suspend fun categories(session: AdminSession): List<JSONObject> {
        val order = Collator.getInstance(session.page.copy.locale)
        return all(session, "$PATH/categories", 20).sortedWith(
            compareBy<JSONObject> { it.advancedCount("position") }
                .thenComparator { one, other -> order.compare(one.text("name"), other.text("name")) },
        )
    }
}

private data class AdvancedSkillFilters(val query: String = "", val category: String = "", val status: String = "") {
    val narrow: Boolean get() = (query + category + status).isNotEmpty()
}

/** The guidance agents use for particular jobs, on every team of this installation. */
@Composable
internal fun AdvancedSkillsScreen(session: AdminSession) {
    val actions = rememberAdvancedActions(session)
    AdminScreen(session.page, session.adminText("platformSkills.title"), onRefresh = { actions.refresh() }) {
        AdvancedRead(
            session, "categories", session.adminText("platformSkills.loadError"), version = actions.version,
            load = { AdvancedSkill.categories(session) },
        ) { categories -> SkillList(session, actions, categories) }
    }
}

@Composable
private fun SkillList(session: AdminSession, actions: AdvancedActions, categories: List<JSONObject>) {
    var filters by remember {
        val asked = session.query
        val named = categories.firstOrNull { it.text("name") == asked["category"] }?.id
        mutableStateOf(
            AdvancedSkillFilters(
                asked["query"].orEmpty(), asked["categoryId"] ?: named.orEmpty(), asked["status"].orEmpty(),
            ),
        )
    }
    var open by remember { mutableStateOf("") }
    AdvancedButton(
        session.adminText("platformSkills.newSkill"), variant = NessieButtonVariant.Primary,
    ) { open = "new" }
    AdvancedButton(session.adminText("platformSkills.importSkills"), icon = NessieIconName.Download) { open = "import" }
    AdvancedButton(session.adminText("platformSkills.manageCategories")) { open = "categories" }
    SkillFilters(session, categories, filters) { filters = it }
    AdvancedServerPages(
        session, AdvancedSkill.PATH,
        listOf("query" to filters.query, "categoryId" to filters.category, "status" to filters.status),
        version = actions.version, failure = session.adminText("platformSkills.loadError"), most = 50,
        keepsTrail = true,
    ) { rows -> SkillRows(session, rows, filters.narrow) }
    NessieSheet(
        session.adminText("platformSkills.newSkill"), open == "new", { open = "" }, size = NessieSheetSize.Large,
    ) {
        AdvancedSkillDetails(session, null, categories) { made ->
            open = ""
            actions.refresh()
            session.open(advancedPath(AdvancedSkill.home(made.id), "edit" to "new", "title" to "SKILL.md"))
        }
    }
    NessieSheet(
        session.adminText("platformSkills.importSkills"), open == "import", { open = "" },
        size = NessieSheetSize.Large,
    ) {
        AdvancedSkillImport(session) {
            open = ""
            actions.refresh()
        }
    }
    NessieSheet(
        session.adminText("platformSkills.manageCategories"), open == "categories", { open = "" },
        size = NessieSheetSize.Large,
    ) { AdvancedSkillCategories(session, categories) { actions.refresh() } }
}

@Composable
private fun SkillFilters(
    session: AdminSession, categories: List<JSONObject>, filters: AdvancedSkillFilters,
    change: (AdvancedSkillFilters) -> Unit,
) {
    var typed by remember { mutableStateOf(filters.query) }
    NessiePageMargin {
        NessieSearchField(
            typed,
            {
                typed = it.take(200)
                if (it.isEmpty()) change(filters.copy(query = ""))
            },
            placeholder = session.adminText("platformSkills.search"),
            onSubmit = { change(filters.copy(query = typed.trim())) },
        )
    }
    AdvancedChoice(
        session.adminText("platformSkills.category"), filters.category, { change(filters.copy(category = it)) },
        listOf(NessieOption("", session.adminText("platformSkills.allCategories"))) +
            categories.map { NessieOption(it.id, it.text("name")) },
    )
    AdvancedChoice(
        session.adminText("platformSkills.status"), filters.status, { change(filters.copy(status = it)) },
        listOf(
            NessieOption("", session.adminText("platformSkills.allStatuses")),
            NessieOption("draft", session.adminText("platformSkills.draft")),
            NessieOption("published", session.adminText("platformSkills.published")),
        ),
    )
    if (filters.narrow) AdvancedButton(
        session.adminText("platformSkills.clearSearch"), variant = NessieButtonVariant.Plain,
    ) {
        typed = ""
        change(AdvancedSkillFilters())
    }
}

@Composable
private fun SkillRows(session: AdminSession, skills: List<JSONObject>, narrow: Boolean) {
    if (skills.isEmpty()) {
        if (narrow) NessieEmptyState(session.adminText("platformSkills.noMatches"))
        else NessieEmptyState(
            session.adminText("platformSkills.emptyTitle"), message = session.adminText("platformSkills.empty"),
        )
        return
    }
    NessieSection {
        skills.forEach { skill ->
            key(skill.id) {
                val clean = skill.obj("latestReview").text("state") == "clean"
                NessieListRow(
                    skill.text("name"), subtitleLines = 6, accessory = NessieRowAccessory.Chevron,
                    subtitle = listOf(
                        skill.text("description"), skill.text("category"),
                        AdvancedSkill.classification(session, skill, clean),
                    ).filter { it.isNotEmpty() }.joinToString("\n"),
                    meta = if (skill.text("publishedReleaseId").isEmpty()) session.adminText("platformSkills.draft")
                        else session.adminText("platformSkills.published"),
                    onClick = { session.open(AdvancedSkill.home(skill.id)) },
                )
            }
        }
    }
}
