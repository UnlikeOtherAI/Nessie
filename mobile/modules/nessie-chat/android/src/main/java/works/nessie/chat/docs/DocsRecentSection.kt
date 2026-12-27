package works.nessie.chat

import androidx.compose.runtime.*
import works.nessie.ui.*

/** What was last written down in a project, newest first, on the project's overview. */
@Composable
internal fun DocsRecentSection(session: PageSession, projectId: String) {
    val actions = rememberActions()
    val path = "/api/v1/knowledge/recent-pages?limit=12&projectId=${segment(projectId)}"
    val read = readPage("docs-recent:$projectId", actions.version) { session.projRows(path) }
    InboxLive(session, "docs:recent:$projectId", DOCS_LIVE_INTERVAL, read.loading) { actions.refresh() }
    NessieSection(title = session.docs("recent.title")) {
        val pages = read.value
        when {
            pages != null -> {
                if (pages.isEmpty()) {
                    NessieEmptyState(session.docs("recent.empty"), icon = NessieIconName.Document)
                }
                pages.forEach { page ->
                    NessieListRow(
                        page.text("title").ifEmpty { session.proj("common.activity.untitled") },
                        subtitle = projDetails(page.text("spaceName"), session.copy.date(page.text("updatedAt")))
                            .ifEmpty { null },
                        leading = NessieRowLeading.Icon(
                            DocsPage.of(page)?.icon ?: NessieIconName.FileText, NessieTone.Info,
                        ),
                        accessory = NessieRowAccessory.Chevron,
                        onClick = {
                            session.open(
                                "${projPath(projectId, "docs")}?spaceId=${segment(page.text("spaceId"))}" +
                                    "&pageId=${segment(page.id)}",
                            )
                        },
                    )
                }
            }
            read.initialLoading -> NessieSpinner()
            else -> NessieErrorState(
                session.docs("recent.error"), layout = NessieStateLayout.Inline, onRetry = actions::refresh,
            )
        }
        NessieListRow(
            session.docs("recent.open"),
            leading = NessieRowLeading.Icon(NessieIconName.Folder, NessieTone.Accent),
            accessory = NessieRowAccessory.Chevron,
            onClick = { session.open(projPath(projectId, "docs")) },
        )
    }
}
