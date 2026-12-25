package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import works.nessie.ui.*

/** What an agent works from. The files themselves open in Docs, where they are read, written and kept. */
@Composable
internal fun AdminAgentKnowledge(files: AdminAgentFiles) {
    val session = files.session
    val scope = rememberCoroutineScope()
    val space = files.documents.optJSONObject("space")
    val core = files.documents.obj("core")
    val projected = files.documents.rows("projectedCoreDocuments")
    when {
        files.failed -> NessieErrorState(
            session.adminText("agents.documents.loadFailed"), layout = NessieStateLayout.Inline,
            onRetry = { scope.launch { files.readDocuments() } },
        )
        projected.isNotEmpty() -> {
            // Files an app writes for its agent, which nobody changes here.
            AdminAgentNote(session.adminText("agents.documents.projectedReadOnly"))
            for (file in projected) key(file.text("role")) {
                NessieSectionHeader(file.text("filename"))
                AdminAgentMarkdown(
                    session, file.text("markdown").ifEmpty { session.adminText("agents.documents.empty") },
                )
            }
        }
        space == null -> NessieEmptyState(
            session.adminText("agents.documents.homeUnavailable", "name" to files.agent.name),
            icon = NessieIconName.Document,
        )
        !space.optBoolean("canRead") ->
            NessieEmptyState(session.adminText("agents.documents.noAccess"), icon = NessieIconName.Lock)
        else -> {
            val long = core.text("state") == "long" || core.optBoolean("long")
            AdminAgentNote(
                if (long) session.adminText("agents.documents.longAdvice")
                else session.adminText("agents.documents.guidance"),
            )
            Documents(session, files.agent.id, space.id)
        }
    }
}

@Composable
private fun Documents(session: AdminSession, agentId: String, spaceId: String) {
    var listing by remember(spaceId) { mutableStateOf<DocsListing?>(null) }
    var problem by remember(spaceId) { mutableStateOf(false) }
    var attempt by remember { mutableIntStateOf(0) }
    LaunchedEffect(spaceId, attempt) {
        problem = false
        try {
            listing = DocsApi.listing(session.page, DocsOwner.Space(spaceId), null)
        } catch (gone: CancellationException) {
            throw gone
        } catch (error: Exception) {
            if (error.agentStatus in setOf(401, 403, 404)) listing = null
            problem = true
        }
    }
    RefreshWhileShown { attempt++ }
    val held = listing
    when {
        held != null -> DocumentList(session, DocsOwner.Agent(agentId), held)
        problem -> NessieErrorState(
            session.adminText("agents.documents.spaceUnavailable"), layout = NessieStateLayout.Inline,
            onRetry = { attempt++ },
        )
        else -> NessieSkeleton(count = 4)
    }
}

@Composable
private fun DocumentList(session: AdminSession, owner: DocsOwner, held: DocsListing) {
    if (!held.writable) AdminAgentLine(session.adminText("agents.documents.readOnly"))
    NessieSection {
        NessieListRow(
            session.adminText("knowledgeFinder.browse"), subtitle = held.name,
            leading = NessieRowLeading.Icon(NessieIconName.Folder, NessieTone.Accent),
            accessory = NessieRowAccessory.Chevron,
            onClick = { session.open(owner.address(held.spaceId, emptyList())) },
        )
    }
    val pages = held.children(null)
    if (pages.isEmpty()) {
        return NessieEmptyState(session.adminText("knowledgeFinder.empty"), icon = NessieIconName.Document)
    }
    NessieSection(title = session.adminText("agents.memories.documents")) {
        for (page in pages) key(page.id) {
            NessieListRow(
                page.title,
                subtitle = agentJoined(
                    session.agentWords.day(page.updatedAt), DocsBadges.details(session.page, page.value),
                ),
                leading = NessieRowLeading.Icon(page.icon, if (page.isFolder) NessieTone.Accent else NessieTone.Info),
                accessory = DocsBadges.accessory(session.page, page.value) ?: NessieRowAccessory.Chevron,
                onClick = { session.open(owner.address(held.spaceId, held.chain(page))) },
            )
        }
    }
}
