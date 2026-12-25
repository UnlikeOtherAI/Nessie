package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

/** What the four tools are called, whatever the language. */
internal fun projectsProviderName(provider: String): String =
    mapOf("jira" to "Jira", "linear" to "Linear", "trello" to "Trello", "github" to "GitHub")[provider] ?: provider

internal fun projectSourceTone(health: String): NessieTone = when (health) {
    "active" -> NessieTone.Success
    "paused" -> NessieTone.Neutral
    "misconfigured" -> NessieTone.Warning
    else -> NessieTone.Danger
}

/** Health, how much it holds and whose account it runs as, and whether it updates by itself. */
internal fun PageSession.projSourceSummary(source: JSONObject): String {
    val owner = source.text("connectionOwnerDisplayName")
    val updates = when {
        source.optBoolean("webhookActive") -> proj("sourceSettings.liveUpdates")
        source.isNull("pollingIntervalMinutes") -> proj("sourceSettings.manualSync")
        else -> proj("sourceSettings.checksEvery", "count" to source.optInt("pollingIntervalMinutes"))
    }
    return projDetails(
        proj("sourceSettings.health.${source.text("healthState")}"),
        proj(
            "sourceSettings.itemsByOwner", "count" to source.optInt("itemCount"),
            "owner" to owner.ifEmpty { proj("sourceSettings.unknown") },
        ),
        updates,
        if (source.text("writeMode") == "read_write") proj("sourceSettings.readWrite") else "",
    )
}

/** Both times are the server's UTC ISO strings, so they order as text. */
internal fun projectSourceSyncing(source: JSONObject): Boolean {
    val started = source.text("lastSyncStartedAt")
    val completed = source.text("lastSyncCompletedAt")
    return started.isNotEmpty() && (completed.isEmpty() || started > completed)
}

/** Board settings › Sources: Jira, Linear, Trello and GitHub work mirrored onto this board. */
@Composable
internal fun BoardSourcesTab(settings: BoardSettings, loaded: BoardSettingsBoard) {
    val session = settings.session
    val provider = remember { session.uri.getQueryParameter("connect").orEmpty() }
    var selected by remember(settings.boardId) {
        mutableStateOf(session.uri.getQueryParameter("source").orEmpty())
    }
    var connecting by remember(settings.boardId) { mutableStateOf(provider.isNotEmpty() && loaded.canModify) }

    val read = readPage("sources" to settings.boardId, settings.actions.version) {
        session.projRows("${settings.projectPath}/sources?boardId=${segment(settings.boardId)}")
    }
    val sources = read.value
    // Coming back from a sign-in reads again, and a running sync is watched until it ends.
    RefreshVisiblePage(
        session, settings.busy, interval = 5_000L.takeIf { sources.orEmpty().any(::projectSourceSyncing) },
        refresh = settings.actions::refresh,
    )
    when {
        sources == null && read.loading -> NessieSkeleton(variant = NessieSkeletonVariant.List)
        sources == null -> NessieErrorState(
            session.proj("boardSettings.sourcesError"), onRetry = settings.actions::refresh,
        )
        else -> {
            NessieSection(
                title = session.proj("projectSettings.sectionLabels.sources"),
                footer = session.proj("sourceSettings.description"),
            ) {
                sources.forEach { source ->
                    NessieListRow(
                        projectsProviderName(source.text("provider")) + " · " + source.text("name"),
                        subtitle = session.projSourceSummary(source),
                        leading = NessieRowLeading.Dot(projectSourceTone(source.text("healthState"))),
                        accessory = NessieRowAccessory.Chevron,
                        onClick = { selected = source.id },
                    )
                }
                if (sources.isEmpty()) {
                    NessieEmptyState(
                        session.proj("sourceSettings.noneTitle"),
                        message = session.proj("sourceSettings.noneBody"), icon = NessieIconName.Link,
                    )
                }
            }
            val open = sources.firstOrNull { it.id == selected }
            NessieSheet(
                open?.let { projectsProviderName(it.text("provider")) }.orEmpty(),
                isPresented = open != null, onClose = { selected = "" }, size = NessieSheetSize.Large,
            ) {
                if (open != null) ProjectSourceDetail(settings, open, loaded.canModify) { selected = "" }
            }
            if (loaded.canModify) {
                NessieSection {
                    NessieListRow(
                        session.proj("sourceSettings.connectTitle"),
                        leading = NessieRowLeading.Icon(NessieIconName.Plus, NessieTone.Accent),
                        onClick = { connecting = true },
                    )
                }
                NessieSheet(
                    session.proj("sourceSettings.connectTitle"), isPresented = connecting,
                    onClose = { connecting = false }, size = NessieSheetSize.Large,
                ) {
                    ProjectSourceConnect(settings, provider) { sourceId ->
                        connecting = false
                        selected = sourceId
                    }
                }
            }
        }
    }
}
