package works.nessie.chat

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.Row
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import kotlinx.coroutines.launch
import org.json.JSONObject
import works.nessie.ui.*

private data class DirectorySnapshot(
    val entries: List<JSONObject>,
    val nextCursor: String?,
    /** Null when the boards shared with this team could not be read. */
    val sharedBoards: List<JSONObject>?,
)

@Composable
internal fun ProjectsDirectoryPage(session: PageSession) {
    val actions = rememberActions()
    var query by remember { mutableStateOf("") }
    var extraEntries by remember { mutableStateOf<List<JSONObject>>(emptyList()) }
    var nextCursor by remember { mutableStateOf<String?>(null) }
    var loadingMore by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()

    val read = readPage(session.route.owner, actions.version) {
        val dirResp = session.page("/api/v1/tasks/projects/directory?limit=40")
        val entries = dirResp.rows("data")
        val cursor = dirResp.obj("meta").text("nextCursor").ifEmpty { null }
        val shared = menuPart("shared boards") { session.projRows("/api/v1/tasks/shared-boards") }
        extraEntries = emptyList()
        nextCursor = cursor
        DirectorySnapshot(entries, cursor, shared)
    }

    NessieScreen(
        surface = NessieScreenSurface.Grouped,
        topBar = {
            PageTopBar(
                session.proj("directory.title"),
                leading = NessieBarLeading.Back { session.emit("back") },
            )
        },
        onRefresh = { actions.refresh() },
    ) {
        NessiePageHeader(session.proj("directory.title"), subtitle = session.proj("directory.subtitle"))
        NessiePageMargin {
            NessieSearchField(query, { query = it }, placeholder = session.proj("search.title"))
        }
        when {
            read.loading && read.value == null -> NessieSkeleton(variant = NessieSkeletonVariant.List)
            read.failed && read.value == null -> NessieErrorState(
                session.proj("directory.error"),
                onRetry = actions::refresh,
            )
            else -> {
                val snap = read.value ?: return@NessieScreen
                val needle = query.trim().lowercase()
                val all = snap.entries + extraEntries
                val filtered = if (needle.isEmpty()) all else all.filter { entry ->
                    entry.text("name").lowercase().contains(needle)
                        || entry.text("description").lowercase().contains(needle)
                }
                if (snap.sharedBoards == null) {
                    NessiePageMargin {
                        NessieNotice(session.proj("boardSharing.unavailable"), tone = NessieTone.Danger)
                    }
                } else if (snap.sharedBoards.isNotEmpty() && needle.isEmpty()) {
                    NessieSection(title = session.proj("boardSharing.received")) {
                        snap.sharedBoards.forEach { share ->
                            val access = share.text("access")
                            ProjectSharedRow(
                                session,
                                share.text("boardName").ifEmpty { session.projBoardName(share) },
                                subtitle = share.text("projectName").ifEmpty { null },
                                teams = listOfNotNull(share.optJSONObject("sourceTeam")),
                                direction = SharedTeamDirection.From,
                                leading = NessieRowLeading.Icon(NessieIconName.Columns, NessieTone.Info),
                                accessory = NessieRowAccessory.Pill(
                                    session.projShareAccessLabel(access),
                                    if (access == "edit") NessieTone.Info else NessieTone.Neutral,
                                ),
                                onClick = {
                                    val sid = share.text("shareId").ifEmpty { share.id }
                                    session.open("/projects/shared-boards/${segment(sid)}")
                                },
                            )
                        }
                    }
                }
                NessieSection(title = session.proj("directory.listLabel")) {
                    if (filtered.isEmpty()) {
                        NessieEmptyState(session.proj("directory.empty"), icon = NessieIconName.Folder)
                    } else {
                        filtered.forEach { ProjectDirectoryRow(session, it) }
                    }
                }
                val cursor = nextCursor
                if (cursor != null && needle.isEmpty()) {
                    NessieLoadMore(
                        state = if (loadingMore) NessiePagingState.Loading else NessiePagingState.More,
                        onClick = {
                            if (loadingMore) return@NessieLoadMore
                            loadingMore = true
                            scope.launch {
                                runCatching {
                                    val more = session.page(
                                        "/api/v1/tasks/projects/directory?limit=40&cursor=${segment(cursor)}",
                                    )
                                    extraEntries = extraEntries + more.rows("data")
                                    nextCursor = more.obj("meta").text("nextCursor").ifEmpty { null }
                                }
                                loadingMore = false
                            }
                        },
                    )
                }
            }
        }
    }
}

/**
 * A directory entry is `access: "full"` (with the project record) or `"limited"` (name, description and
 * members only). Somebody outside a protected project reads it and may not open it.
 */
@Composable
private fun ProjectDirectoryRow(session: PageSession, entry: JSONObject) {
    val full = entry.text("access") == "full"
    val protectedProject = entry.text("visibility") == "protected"
    val canOpen = !protectedProject || entry.text("access") != "limited"
    val standing = session.proj(
        when {
            full && entry.optBoolean("viewerIsMember") -> "directory.member"
            full -> "directory.adminAccess"
            protectedProject -> "directory.protected"
            else -> "directory.notMember"
        },
    )
    val members = entry.rows("members")
    val detail = projDetails(
        entry.text("description"),
        if (members.isEmpty()) session.proj("directory.noMembers") else "",
    )
    val leading = NessieRowLeading.Icon(
        if (protectedProject) NessieIconName.Lock else NessieIconName.Folder,
        if (canOpen) NessieTone.Accent else NessieTone.Neutral,
    )
    val pill = NessieRowAccessory.Pill(standing, if (full) NessieTone.Success else NessieTone.Neutral)
    if (canOpen) {
        ProjectSharedRow(
            session, entry.text("name"), leading, pill, entry.obj("project").rows("sharedTeams"), detail,
        ) { session.open(projPath(entry.id)) }
    } else {
        NessieListRow(entry.text("name"), subtitle = detail, leading = leading, accessory = pill)
    }
    if (members.isNotEmpty()) ProjectDirectoryMembers(session, members)
}

/** Who is in the project, each with their picture, as on the web. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ProjectDirectoryMembers(session: PageSession, members: List<JSONObject>) {
    val pictures = rememberPictures(session)
    FlowRow(
        Modifier.padding(start = NessieSpace.s16, end = NessieSpace.s16, bottom = NessieSpace.s8),
        horizontalArrangement = Arrangement.spacedBy(NessieSpace.s12),
        verticalArrangement = Arrangement.spacedBy(NessieSpace.s4),
    ) {
        members.forEach { member ->
            val name = member.text("displayName")
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(NessieSpace.s4),
            ) {
                val picture = rememberPersonPicture(pictures, personPicturePaths(member, member.text("userId")))
                NessieAvatar(name, image = menuPicture(picture), size = NessieAvatarSize.Xs)
                NessieText(name, role = NessieTextRole.Caption, color = NessieColorRole.InkSubtle)
            }
        }
    }
}
