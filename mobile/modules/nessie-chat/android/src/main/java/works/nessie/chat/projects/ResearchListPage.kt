package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import org.json.JSONObject
import works.nessie.ui.*
import java.text.DateFormat

private const val RESEARCH_RUNS = "/api/v1/integrations/products/deep-water/research-runs"

private data class ResearchPage(val runs: List<JSONObject>, val next: String)

private suspend fun PageSession.researchPage(cursor: String = ""): ResearchPage {
    val path = if (cursor.isEmpty()) RESEARCH_RUNS else "$RESEARCH_RUNS?cursor=${segment(cursor)}"
    val page = page(path)
    return ResearchPage(page.obj("data").rows("items"), page.obj("meta").text("nextCursor"))
}

/**
 * `/knowledge-base/views/deep-water-research` — every research this person may see, newest first. A brief opens
 * over the list (`?research=<runId>`); the server decides what is listed and nothing filters it again.
 */
@Composable
internal fun ResearchListPage(session: PageSession) {
    val t = session.copy
    val actions = rememberActions()
    val scope = rememberCoroutineScope()
    var opened by remember(session.route.owner, session.route.address) {
        mutableStateOf(session.uri.getQueryParameter("research").orEmpty())
    }
    var starting by remember { mutableStateOf(false) }
    var older by remember(actions.version) { mutableStateOf(emptyList<JSONObject>()) }
    var cursor by remember(actions.version) { mutableStateOf<String?>(null) }
    var paging by remember(actions.version) { mutableStateOf<NessiePagingState>(NessiePagingState.More) }
    val first = readPage(session.route.owner, actions.version) { session.researchPage() }
    val capability = readPage("${session.route.owner} capability", actions.version) {
        session.page("/api/v1/integrations/products").rows("data")
            .firstOrNull { it.text("slug") == "deep-water" }?.obj("research")?.text("state").orEmpty()
    }
    val next = cursor ?: first.value?.next.orEmpty()

    fun loadMore() {
        if (next.isEmpty() || paging == NessiePagingState.Loading) return
        paging = NessiePagingState.Loading
        scope.launch {
            try {
                val page = session.researchPage(next)
                older = older + page.runs
                cursor = page.next
                paging = NessiePagingState.More
            } catch (error: CancellationException) {
                throw error
            } catch (error: Exception) {
                paging = NessiePagingState.Failed(t("Couldn’t load this research."))
            }
        }
    }

    NessieScreen(
        surface = NessieScreenSurface.Grouped,
        topBar = { PageTopBar(t("Research"), leading = NessieBarLeading.Back { session.emit("back") }) },
    ) {
        if (capability.value == "ready") {
            NessiePageMargin {
                NessieButton(
                    t("New research"), { starting = true },
                    variant = NessieButtonVariant.Primary, fullWidth = true,
                )
            }
        }
        val runs = (first.value?.runs.orEmpty() + older).distinctBy { it.id }
        when {
            first.value == null && first.failed ->
                NessieErrorState(t("Couldn’t load this research."), onRetry = actions::refresh)
            first.value == null -> NessieSkeleton(variant = NessieSkeletonVariant.List)
            runs.isEmpty() && next.isEmpty() -> NessieEmptyState(
                t("No research yet"),
                message = t(
                    "Research you start here or from a conversation — and research an agent starts for you — " +
                        "appears here.",
                ),
                icon = NessieIconName.Search,
            )
            else -> {
                NessieSection {
                    runs.forEach { run -> ResearchRow(t, run) { opened = run.id } }
                }
                if (next.isNotEmpty()) NessieLoadMore(paging, ::loadMore, title = t("Load more"))
            }
        }
    }
    val closeBrief = {
        opened = ""
        actions.refresh()
    }
    if (opened.isNotEmpty() && segment(opened).isNotEmpty()) ConversationResearchBrief(session, opened, closeBrief)
    if (starting) {
        ConversationResearch(session, null, "", {
            starting = false
            actions.refresh()
        }, actions, fresh = true)
    }
}

@Composable
private fun ResearchRow(t: PageCopy, run: JSONObject, open: () -> Unit) {
    val date = parseTime(run.text("createdAt"))
        ?.let { DateFormat.getDateInstance(DateFormat.MEDIUM, t.locale).format(it) }.orEmpty()
    val byAgent = if (run.obj("origin").text("kind") == "agent") t("Started by an agent") else ""
    val status = when (run.text("status")) {
        "drafting" -> "Agreeing the brief" to NessieTone.Accent
        "starting" -> "Starting" to NessieTone.Info
        "running" -> "Researching" to NessieTone.Info
        "completed" -> "Finished" to NessieTone.Success
        "failed" -> "Didn’t finish" to NessieTone.Danger
        "cancelled" -> "Cancelled" to NessieTone.Neutral
        else -> null
    }
    NessieListRow(
        run.text("title").trim().ifEmpty { run.text("topic") },
        subtitle = projDetails(date, byAgent).ifEmpty { null },
        accessory = status?.let { NessieRowAccessory.Pill(t(it.first), it.second) } ?: NessieRowAccessory.Chevron,
        onClick = open,
    )
}
