package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.delay
import org.json.JSONObject
import works.nessie.ui.*
import java.util.Locale

/** Setting values and the words for them, shared by the pickers and the plan comparison. */
internal val researchDepths =
    listOf("light" to "Light", "standard" to "Standard", "deep" to "Deep", "heavy" to "Heavy")
internal val researchChapterDepths = listOf(
    "brief" to "Brief", "standard" to "Standard", "detailed" to "Detailed", "exhaustive" to "Exhaustive",
    "dissertation" to "Dissertation",
)
internal val researchSearchQualities =
    listOf("standard" to "Standard", "premium" to "Premium — reads more results for each search")
internal val researchRecencies = listOf(
    "any" to "Any time", "day" to "The past day", "week" to "The past week", "month" to "The past month",
    "year" to "The past year",
)
internal val researchWritingStyles = listOf(
    "standard" to "Standard", "scientific" to "Scientific", "literary" to "Literary",
    "newsweekly" to "News weekly", "plain" to "Plain", "narrative" to "Narrative",
    "explanatory" to "Explanatory", "executive" to "Executive",
)

/** Time so far, worded as the web does: "12s", "1:05", "1:02:03". A display tick; nothing is fetched on it. */
@Composable
internal fun ResearchElapsed(since: String) {
    val words = researchElapsedWords(since) ?: return
    NessieText(words, role = NessieTextRole.Footnote, color = NessieColorRole.InkMuted)
}

@Composable
internal fun researchElapsedWords(since: String): String? {
    val started = remember(since) { parseTime(since)?.time } ?: return null
    var now by remember(since) { mutableLongStateOf(System.currentTimeMillis()) }
    LaunchedEffect(since) {
        while (true) {
            delay(1000)
            now = System.currentTimeMillis()
        }
    }
    val total = ((now - started) / 1000).coerceAtLeast(0)
    val (hours, minutes, seconds) = Triple(total / 3600, total % 3600 / 60, total % 60)
    return when {
        hours > 0 -> String.format(Locale.ROOT, "%d:%02d:%02d", hours, minutes, seconds)
        minutes > 0 -> String.format(Locale.ROOT, "%d:%02d", minutes, seconds)
        else -> "${seconds}s"
    }
}

/** A brief whose requester's sign-in changed: sign in again, then carry the same brief on. */
@Composable
internal fun ResearchSignInNotice(session: PageSession, canRetry: Boolean, retrying: Boolean, retry: () -> Unit) {
    val t = session.copy
    NessieNotice(t("Sign in again to continue this brief."), tone = NessieTone.Warning) {
        NessieButton(t("Sign in again"), { session.emit("logout") }, variant = NessieButtonVariant.Primary)
        if (canRetry) NessieButton(t("I’ve signed in again — retry"), retry, isLoading = retrying)
    }
}

internal data class ResearchPlanSnapshot(val pillars: List<String>?, val settings: Map<String, Any>)

/** The plan chosen on this screen, and the edits the other two were left with. One planner revision at a time. */
internal class ResearchPlanChoices {
    var revision by mutableIntStateOf(-1)
    var selected by mutableStateOf("working")
    val stored = mutableStateMapOf<String, ResearchPlanSnapshot>()
}

private val planTitles = listOf(
    "working" to "Working plan", "section" to "Single-section study", "dates" to "Alternative date range",
)

private data class PlanFact(val id: String, val name: String, val value: String)

private fun planFacts(t: PageCopy, brief: JSONObject, plan: ResearchPlanSnapshot): List<PlanFact> {
    val server = brief.obj("settings")
    fun value(key: String) = plan.settings[key] as? String ?: server.text(key)
    fun named(values: List<Pair<String, String>>, id: String) =
        values.firstOrNull { it.first == id }?.let { t(it.second) } ?: t(values.first().second)
    fun language(code: String) = Locale.forLanguageTag(code).getDisplayLanguage(t.locale)
    val languages = (plan.settings["languages"] as? org.json.JSONArray)?.let {
        JSONObject().put("languages", it).researchStrings("languages")
    } ?: server.researchStrings("languages")
    val detail = if (value("reportLength") == "dissertation") "dissertation" else value("chapterDepth")
    val depth = researchDepths.firstOrNull { it.first == value("depth") }?.second ?: "Standard"
    val chapters = researchChapterDepths.firstOrNull { it.first == detail }?.second ?: "Standard"
    return listOf(
        PlanFact("recency", t("Sources from"), named(researchRecencies, value("recency"))),
        PlanFact(
            "languages", t("Source languages"), (listOf("en") + languages).distinct().joinToString { language(it) },
        ),
        PlanFact("chapterDepth", t("Report detail"), t(chapters)),
        PlanFact("depth", t("How thorough"), t(depth)),
        PlanFact("searchQuality", t("Source search"), named(researchSearchQualities, value("searchQuality"))),
        PlanFact("writingStyle", t("Writing style"), named(researchWritingStyles, value("writingStyle"))),
        PlanFact("outputLanguage", t("Report language"), language(value("outputLanguage"))),
    )
}

/** Three ways to run the same research: as planned, as one section, or over another date range. */
@Composable
internal fun ResearchPlanComparison(t: PageCopy, brief: JSONObject, edits: BriefEdits, choices: ResearchPlanChoices) {
    val sections = brief.researchStrings("pillars").filter { it.isNotBlank() }
    val offered = sections.isNotEmpty() && sections.size <= 60 && sections.all { it.length <= 400 }
    if (brief.isNull("revision") || !offered) return
    val revision = brief.optInt("revision")
    val current = choices.revision == revision
    val selected = if (current) choices.selected else "working"
    val server = brief.obj("settings")

    /** What a plan is before anyone edits it. */
    fun seed(id: String): ResearchPlanSnapshot = when (id) {
        "section" -> {
            val length = server.text("reportLength")
            val detail = if (length == "dissertation") length else server.text("chapterDepth")
            ResearchPlanSnapshot(
                sections.take(1),
                mapOf(
                    "chapterDepth" to if (detail == "detailed") "brief" else "detailed",
                    "reportLength" to "standard",
                ),
            )
        }
        "dates" -> {
            val recency = server.text("recency")
            val other = if (recency.isEmpty() || recency == "any") "month" else "any"
            ResearchPlanSnapshot(null, mapOf("recency" to other))
        }
        else -> ResearchPlanSnapshot(null, emptyMap())
    }

    fun now() = ResearchPlanSnapshot(edits.pillars, edits.settings.toMap())
    fun plan(id: String) = if (id == selected) now() else (if (current) choices.stored[id] else null) ?: seed(id)
    fun select(id: String) {
        if (id == selected) return
        val next = plan(id)
        if (!current) {
            choices.stored.clear()
            choices.revision = revision
        }
        choices.stored[selected] = now()
        choices.selected = id
        edits.pillars = next.pillars
        edits.settings.clear()
        edits.settings.putAll(next.settings)
    }

    val options = planTitles.map { (id, title) -> Triple(id, title, plan(id)) }
    val described = options.map { planFacts(t, brief, it.third) }
    val differing = described.flatten().filter { fact ->
        described.any { other -> other.firstOrNull { it.id == fact.id }?.value != fact.value }
    }.map { it.id }.toSet()
    var expanded by remember { mutableStateOf(false) }
    val chosen = planTitles.first { it.first == selected }.second
    NessieDisclosure(t("Compare research plans") + " · " + t(chosen), expanded, { expanded = it }) {
        options.forEachIndexed { index, (id, title, plan) ->
            val chapters = (plan.pillars ?: sections).filter { it.isNotBlank() }
            val shown = described[index].filter { it.id == "recency" || it.id == "languages" || it.id in differing }
            val detail = (listOf(t("Pillars") + ": " + chapters.joinToString(" · ")) +
                shown.map { it.name + ": " + it.value }).joinToString("\n")
            NessieChoiceRow(t(title), id == selected, { select(id) }, detail = detail)
        }
    }
}
