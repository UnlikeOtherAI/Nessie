package works.nessie.chat

import android.util.Log
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalConfiguration
import kotlinx.coroutines.CancellationException
import org.json.JSONObject
import works.nessie.ui.*

private data class MenuSnapshot(
    val projects: List<JSONObject>,
    /** The person's record, which holds every star; null when it could not be read. */
    val me: JSONObject?,
    val security: List<JSONObject>,
    val securityLocked: Boolean,
    val attention: Map<String, Int>,
    val guest: Boolean,
    /** How many project stars this page had saved when the read began. */
    val readAfter: Int,
)

/** One of the reads the menu can do without; a failure leaves that part out. */
internal suspend fun <T> menuPart(what: String, read: suspend () -> T): T? = try {
    read()
} catch (cancelled: CancellationException) {
    throw cancelled
} catch (error: Exception) {
    Log.i("NessieProjects", "The Projects menu did not read $what", error)
    null
}

private suspend fun PageSession.readProjectsMenu(readAfter: Int): MenuSnapshot {
    val projects = projRows("/api/v1/tasks/projects")
    val deepTest = menuPart("security projects") { get("$DEEP_TEST/projects") }
    val locked = deepTest?.optBoolean("locked") == true
    val summary = menuPart("badges") { get("/api/v1/messaging/alerts/summary") }
    // A project's star is a preference of the person's, as on the web (`ProjectStars`).
    val me = menuPart("session") { projObj("/api/auth/me") }
    val guest = me?.let { it.obj("context").text("standing") == "guest" }
    return MenuSnapshot(
        projects,
        me,
        // The web's menu shows a guest no security project.
        if (guest == true) emptyList() else deepTest?.rows(if (locked) "waiting" else "projects").orEmpty(),
        locked,
        summary?.let(::projAttention).orEmpty(),
        // The web offers a guest no new project; a session that was not read offers none either.
        guest ?: true,
        readAfter,
    )
}

/** Where the menu opens a project, as the web's sidebar does: its board on a phone, else its overview. */
@Composable
private fun menuProjectPath(projectId: String): String {
    val phone = LocalConfiguration.current.smallestScreenWidthDp < 600
    return projPath(projectId, if (phone) "board" else "")
}

/** An open project in the menu: its picture, the work waiting in it, and the teams it is shared with. */
@Composable
private fun ProjectMenuRow(session: PageSession, project: JSONObject, waiting: Int, actions: List<NessieMenuItem>) {
    val emoji = project.text("avatarEmoji")
    val name = project.text("name")
    val picture = rememberProjectPicture(session, project)
    val target = menuProjectPath(project.id)
    Row(verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.weight(1f)) {
            ProjectSharedRow(
                session,
                if (emoji.isEmpty()) name else "$emoji $name",
                subtitle = project.text("description").ifEmpty { null },
                teams = project.rows("sharedTeams"),
                leading = NessieRowLeading.Avatar(
                    name, image = picture, icon = if (emoji.isEmpty()) NessieIconName.Folder else null,
                    shape = NessieAvatarShape.Tile,
                ),
                accessory = when {
                    waiting > 0 -> NessieRowAccessory.Badge(waiting)
                    project.text("visibility") == "protected" ->
                        NessieRowAccessory.Pill(session.proj("directory.protected"))
                    else -> NessieRowAccessory.Chevron
                },
                onClick = { session.open(target) },
            )
        }
        NessieMoreButton(listOf(actions))
    }
}

@Composable
internal fun ProjectsMenuPage(session: PageSession) {
    val actions = rememberActions()
    var showArchived by remember { mutableStateOf(false) }
    var showCreate by remember { mutableStateOf(false) }
    var archiving by remember { mutableStateOf<JSONObject?>(null) }
    var newName by remember { mutableStateOf("") }
    var newVisibility by remember { mutableStateOf("public") }
    var createError by remember { mutableStateOf<String?>(null) }
    var toast by remember { mutableStateOf<NessieToast?>(null) }

    /** How many project stars this page has saved. A record read before the newest of them is not adopted. */
    var saves by remember { mutableIntStateOf(0) }
    val read = readPage(session.route.owner, actions.version) { session.readProjectsMenu(saves) }
    val menu = read.value
    /** The person's record as this page last knows it: what a read found, or what a save answered. */
    var me by remember { mutableStateOf<JSONObject?>(null) }
    LaunchedEffect(menu) {
        if (menu != null && menu.readAfter >= saves) menu.me?.let { me = it }
    }
    val projects = menu?.projects.orEmpty()
    val active = projects.filter { it.text("archivedAt").isEmpty() }
    val archived = projects.filter { it.text("archivedAt").isNotEmpty() }
    val starred = me?.let(ProjectStars::ids).orEmpty()

    fun change(id: String, work: suspend () -> Unit, failure: String, undo: () -> Unit = {}) {
        actions.submitRecovering(id, { error ->
            Log.i("NessieProjects", "A project was not changed", error)
            undo()
            session.copy(error.refusalKey(session.proj(failure))).also { toast = NessieToast(it) }
        }) {
            work()
            actions.refresh()
        }
    }

    /** The star lights at once and the write follows; a refused one puts the star back and says why. */
    fun setStar(project: JSONObject, on: Boolean) {
        val record = me ?: return
        // One write at a time: a star that would not be sent must not light.
        if (actions.busy != null) return
        me = ProjectStars.withStar(record, project.id, on)
        saves++
        change("star-project", { me = ProjectStars.set(session, project.id, on, record) },
            "common.forms.actionFailed") { me = record }
    }

    fun setArchived(id: String, action: String) = change("archive-project", {
        session.exchange("/api/v1/tasks/projects/${segment(id)}/$action", "POST", JSONObject())
    }, "shell.projects.archiveError")

    /** What the web's row holds: its star and its menu. */
    fun rowActions(project: JSONObject): List<NessieMenuItem> {
        val isStarred = project.id in starred
        val word = if (isStarred) "shell.sidebar.unstar" else "shell.sidebar.star"
        return buildList {
            add(NessieMenuItem(session.proj(word, "name" to project.text("name")), NessieIconName.Star) {
                setStar(project, !isStarred)
            })
            add(NessieMenuItem(session.proj("shell.overhaul.projectSettings"), NessieIconName.Settings) {
                session.open(projPath(project.id, "settings"))
            })
            if (project.optBoolean("viewerCanManageArchive")) {
                add(NessieMenuItem(session.proj("shell.projects.archive"), NessieIconName.Archive) {
                    archiving = project
                })
            }
        }
    }

    @Composable
    fun row(project: JSONObject) {
        ProjectMenuRow(session, project, menu?.attention?.get(project.id) ?: 0, rowActions(project))
    }

    NessieScreen(
        surface = NessieScreenSurface.Grouped,
        topBar = {
            PageTopBar(
                session.proj("shell.navigation.projects"),
                leading = NessieBarLeading.Back { session.emit("back") },
            )
        },
        onRefresh = { actions.refresh() },
        toast = toast,
        onDismissToast = { toast = null },
    ) {
        NessieSection {
            NessieListRow(
                session.proj("shell.projects.browseAll"),
                leading = NessieRowLeading.Icon(NessieIconName.Folder, NessieTone.Accent),
                accessory = NessieRowAccessory.Chevron,
                onClick = { session.open("/projects/directory") },
            )
            if (menu?.guest == false) {
                NessieListRow(
                    session.proj("shell.projects.newProject"),
                    leading = NessieRowLeading.Icon(NessieIconName.Plus, NessieTone.Accent),
                    onClick = {
                        newName = ""
                        newVisibility = "public"
                        createError = null
                        showCreate = true
                    },
                )
            }
        }
        when {
            read.loading && menu == null -> NessieSkeleton(variant = NessieSkeletonVariant.List)
            menu == null -> NessieErrorState(session.proj("directory.error"), onRetry = actions::refresh)
            else -> {
                if (projects.isEmpty() && menu.security.isEmpty()) {
                    NessieEmptyState(session.proj("shell.projects.empty"), icon = NessieIconName.Folder)
                }
                val (first, rest) = active.partition { it.id in starred }
                if (first.isNotEmpty()) {
                    NessieSection(title = session.proj("shell.sidebar.starred")) {
                        first.forEach { key(it.id) { row(it) } }
                    }
                }
                if (rest.isNotEmpty()) {
                    NessieSection {
                        rest.forEach { key(it.id) { row(it) } }
                    }
                }
                if (menu.security.isNotEmpty()) {
                    NessieSection(title = session.deep("title")) {
                        menu.security.forEach { project ->
                            NessieListRow(
                                project.text("name"),
                                leading = NessieRowLeading.Icon(NessieIconName.ShieldAlert, NessieTone.Warning),
                                accessory = if (menu.securityLocked) {
                                    NessieRowAccessory.Pill(session.proj("directory.protected"), NessieTone.Warning)
                                } else {
                                    NessieRowAccessory.Chevron
                                },
                                onClick = { session.open("/projects/security/${segment(project.id)}") },
                            )
                        }
                    }
                }
                if (archived.isNotEmpty()) {
                    NessieSection {
                        NessieDisclosure(
                            session.proj("shell.projects.archived"),
                            isExpanded = showArchived,
                            onToggle = { showArchived = it },
                            detail = archived.size.toString(),
                        ) {
                            archived.forEach { project ->
                                // An archived project can only be restored.
                                val target = menuProjectPath(project.id)
                                Row(verticalAlignment = Alignment.CenterVertically) {
                                    Box(Modifier.weight(1f)) {
                                        NessieListRow(
                                            project.text("name"),
                                            leading = NessieRowLeading.Icon(NessieIconName.Archive),
                                            accessory = NessieRowAccessory.Chevron,
                                            onClick = { session.open(target) },
                                        )
                                    }
                                    if (project.optBoolean("viewerCanManageArchive")) {
                                        NessieMoreButton(listOf(listOf(
                                            NessieMenuItem(
                                                session.proj("shell.projects.restore"), NessieIconName.Archive,
                                            ) { setArchived(project.id, "restore") },
                                        )))
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    NessieConfirm(
        isPresented = archiving != null,
        title = session.proj("shell.projects.archiveTitle", "name" to archiving?.text("name").orEmpty()),
        confirmTitle = session.proj("shell.projects.archive"), cancelTitle = session.proj("common.cancel"),
        onConfirm = {
            archiving?.let { setArchived(it.id, "archive") }
            archiving = null
        },
        onDismiss = { archiving = null },
        message = session.proj("shell.projects.archiveBody"),
    )

    val creatingProject = actions.busy == "create-project"
    NessieSheet(
        title = session.proj("createDialog.title"),
        isPresented = showCreate,
        onClose = { if (!creatingProject) showCreate = false },
        confirm = NessieSheetAction(
            title = session.proj("createDialog.create"),
            enabled = newName.trim().isNotEmpty() && actions.busy == null,
            isLoading = creatingProject,
        ) {
            val trimmed = newName.trim()
            if (trimmed.isEmpty()) {
                createError = session.proj("createDialog.nameRequired")
                return@NessieSheetAction
            }
            actions.submit("create-project", session.proj("createDialog.error")) {
                val created = session.post(
                    "/api/v1/tasks/projects",
                    JSONObject().put("name", trimmed).put("visibility", newVisibility),
                )
                showCreate = false
                actions.refresh()
                val createdId = created.id.ifEmpty { created.obj("project").id }
                if (createdId.isNotEmpty()) session.open(projPath(createdId))
                else toast = NessieToast(session.proj("boardSettings.saved"))
            }
        },
    ) {
        NessiePageMargin {
            NessieFormField(
                session.proj("createDialog.name"),
                isRequired = true,
                error = createError ?: actions.error,
            ) {
                NessieTextField(
                    newName,
                    { newName = it; createError = null },
                    session.proj("createDialog.namePlaceholder"),
                    enabled = !creatingProject,
                )
            }
        }
        NessiePageMargin {
            NessieFormField(session.proj("createDialog.visibility")) {
                NessieSegmentedControl(
                    session.proj("createDialog.visibility"),
                    newVisibility,
                    { if (!creatingProject) newVisibility = it },
                    listOf(
                        NessieOption("public", session.proj("createDialog.public")),
                        NessieOption("protected", session.proj("createDialog.protected")),
                    ),
                )
            }
        }
    }
}
