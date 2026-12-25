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
import kotlinx.coroutines.launch
import org.json.JSONObject
import works.nessie.ui.*

private val verifiedCards = listOf(
    "google-workspace" to "mail", "microsoft-365" to "mail", "slack" to "chat", "jira" to "tickets",
    "linear" to "tickets", "github" to "tickets", "trello" to "tickets", "odoo" to "business",
    "google-analytics" to "analytics", "cloud-browser" to "browsers", "deep-water" to "ai",
    "local-ai" to "ai", "memory" to "ai",
)

/** The verified tier: the services Nessie connects itself, then every app Nessie vouches for. */
@Composable
internal fun AppsVerifiedList(session: AdminSession, query: String, onBrowseAll: () -> Unit) {
    var slackPosting by remember { mutableStateOf(false) }
    LaunchedEffect(Unit) {
        try {
            slackPosting = session.get("/api/v1/comms/providers").optBoolean("slackPosting")
        } catch (error: CancellationException) {
            throw error
        } catch (_: Exception) {
            slackPosting = false
        }
    }
    fun name(slug: String) = session.adminText("apps.integrations.items.${slug}.name")
    fun detail(slug: String) =
        if (slug == "slack" && !slackPosting) {
            session.adminText("apps.integrations.items.slack.descriptionPostingOff")
        } else {
            session.adminText("apps.integrations.items.${slug}.description")
        }
    fun category(group: String) = session.adminText("apps.integrations.groups.${group}")
    val shown = verifiedCards.filter { (slug, group) ->
        query.isEmpty() || listOf(name(slug), slug, category(group), detail(slug))
            .joinToString(" ").contains(query, ignoreCase = true)
    }
    AppsStack {
        AppsProse(session.adminText("apps.integrations.verifiedLead"))
        if (shown.isNotEmpty()) {
            NessieSection {
                shown.forEach { (slug, group) ->
                    key(slug) {
                        NessieListRow(
                            name(slug), subtitle = detail(slug), meta = category(group),
                            leading = NessieRowLeading.Avatar(name(slug), shape = NessieAvatarShape.Tile),
                            accessory = NessieRowAccessory.Chevron, subtitleLines = 3,
                            onClick = { session.open("/admin/apps/integrations/$slug") },
                        )
                    }
                }
            }
        }
        key(query) { AppsVouchedList(session, query) }
        AppsAction(session.adminText("apps.catalogue.browseAll"), onClick = onBrowseAll)
    }
}

/** Every app Nessie vouches for, a page at a time. */
@Composable
private fun AppsVouchedList(session: AdminSession, query: String) {
    var apps by remember { mutableStateOf(emptyList<JSONObject>()) }
    var total by remember { mutableIntStateOf(0) }
    var loaded by remember { mutableStateOf(false) }
    var failed by remember { mutableStateOf(false) }
    var loading by remember { mutableStateOf(false) }
    var turn by remember { mutableIntStateOf(0) }
    val scope = rememberCoroutineScope()
    suspend fun fetch(offset: Int): Pair<List<JSONObject>, Int> {
        val answer = session.get(
            "/api/v1/integrations/apps?query=${adminQuery(query)}&offset=$offset&vouched=true",
        )
        return answer.rows("apps") to answer.rows("categories").sumOf { it.optInt("count") }
    }
    LaunchedEffect(turn) {
        failed = false
        loaded = false
        try {
            val (page, sum) = fetch(0)
            apps = page
            total = sum
            loaded = true
        } catch (error: CancellationException) {
            throw error
        } catch (_: Exception) {
            failed = true
        }
    }
    fun more() {
        loading = true
        scope.launch {
            try {
                val (page, sum) = fetch(apps.size)
                apps = apps + page
                total = sum
            } catch (error: CancellationException) {
                throw error
            } catch (_: Exception) {
                // The button stays, so the next press reads the page again.
            } finally {
                loading = false
            }
        }
    }
    AppsStack {
        if (failed) {
            NessieErrorState(
                session.adminText("apps.integrations.moreAppsError"), layout = NessieStateLayout.Inline,
                onRetry = { turn++ },
            )
        } else if (!loaded) {
            NessieSpinner()
        } else if (apps.isEmpty()) {
            if (query.isNotEmpty()) {
                AppsProse(session.adminText("apps.integrations.moreAppsEmpty", "query" to query))
            }
        } else {
            NessieSection(
                title = "${session.adminText("apps.integrations.moreApps")} · " +
                    session.adminPlural("apps.integrations.moreAppsCount", total),
            ) {
                apps.forEach { app ->
                    key(app.id) {
                        AppsCardRow(session, app) { session.open(AppsCard.path(app) + "?connect=true") }
                    }
                }
            }
            if (apps.size < total) {
                AppsAction(
                    if (loading) session.adminText("apps.catalogue.loading")
                    else session.adminText("apps.catalogue.loadMore", "count" to total - apps.size),
                    loading = loading, onClick = ::more,
                )
            }
        }
    }
}
