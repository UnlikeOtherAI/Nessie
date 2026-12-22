package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

@Composable
internal fun ProjectSharedBoardPage(session: PageSession, shareId: String) {
    val actions = rememberActions()
    val seg = segment(shareId)
    var showCreate by remember { mutableStateOf(false) }
    var newTitle by remember { mutableStateOf("") }
    var newDetail by remember { mutableStateOf("") }
    var toast by remember { mutableStateOf<NessieToast?>(null) }

    val read = readPage(shareId, actions.version) {
        session.projObj("/api/v1/tasks/shared-boards/$seg")
    }
    val received = readPage("source" to shareId, actions.version) {
        session.projRows("/api/v1/tasks/shared-boards").firstOrNull { it.id == shareId }
    }

    val title = read.value?.text("boardName")?.ifEmpty { null }
        ?: session.proj("boardSharing.received")
    val canEdit = read.value?.text("access") == "edit"

    NessieScreen(
        surface = NessieScreenSurface.Grouped,
        topBar = {
            NessieTopBar(title, leading = NessieBarLeading.Back { session.emit("back") })
        },
        floating = if (canEdit) {
            {
                NessieFAB(NessieIconName.Plus, session.proj("boardView.newTask"), onClick = {
                    newTitle = ""
                    newDetail = ""
                    showCreate = true
                })
            }
        } else {
            null
        },
        onRefresh = { actions.refresh() },
        toast = toast,
        onDismissToast = { toast = null },
    ) {
        when {
            read.loading && read.value == null -> NessieSkeleton(variant = NessieSkeletonVariant.List)
            read.failed && read.value == null -> NessieErrorState(
                session.proj("boardView.refreshFailed"),
                onRetry = actions::refresh,
            )
            else -> {
                val board = read.value ?: return@NessieScreen
                NessiePageHeader(
                    title,
                    subtitle = session.projShareAccessLabel(board.text("access")),
                    trailing = {
                        ProjectSharedTeamAvatars(
                            session,
                            listOfNotNull(received.value?.optJSONObject("sourceTeam")),
                            SharedTeamDirection.From,
                        )
                    },
                )
                val tasks = board.rows("tasks")
                NessieSection {
                    if (tasks.isEmpty()) {
                        NessieEmptyState(session.proj("common.pagination.empty"), icon = NessieIconName.Checklist)
                    } else {
                        tasks.forEach { task ->
                            NessieListRow(
                                session.projTicketTitle(task),
                                subtitle = task.text("key").ifEmpty { null },
                                leading = projTicketMark(task),
                                accessory = NessieRowAccessory.Pill(
                                    session.projStatusLabel(task.text("status")),
                                    projStatusTone(task.text("status")),
                                ),
                            )
                        }
                    }
                }
            }
        }
    }

    NessieSheet(
        title = session.proj("boardView.newTask"),
        isPresented = showCreate,
        onClose = { showCreate = false },
        confirm = NessieSheetAction(
            title = session.proj("shell.create.title"),
            enabled = newTitle.trim().isNotEmpty() && actions.busy == null,
            isLoading = actions.busy == "create-shared-task",
        ) {
            val trimmed = newTitle.trim()
            actions.submit("create-shared-task", session.proj("common.forms.actionFailed")) {
                session.exchange(
                    "/api/v1/tasks/shared-boards/$seg/tasks",
                    "POST",
                    JSONObject().put("title", trimmed).put("detail", newDetail.trim()),
                )
                showCreate = false
                toast = NessieToast(session.proj("boardSettings.saved"))
                actions.refresh()
            }
        },
    ) {
        NessiePageMargin {
            NessieFormField(session.proj("taskDialog.title"), isRequired = true) {
                NessieTextField(newTitle, { newTitle = it }, session.proj("taskDialog.titlePlaceholder"))
            }
        }
        NessiePageMargin {
            NessieFormField(session.proj("taskDescription.title")) {
                NessieTextArea(newDetail, { newDetail = it }, session.proj("taskDescription.placeholder"))
            }
        }
    }
}

private data class SecurityProjectData(
    val access: JSONObject,
    val detail: JSONObject?,
)

@Composable
internal fun ProjectSecurityPage(session: PageSession, projectId: String) {
    val actions = rememberActions()
    val seg = segment(projectId)
    var toast by remember { mutableStateOf<NessieToast?>(null) }

    val read = readPage(projectId, actions.version) {
        val access = session.projObj("/api/v1/integrations/deeptest/access")
        val canRead = access.text("state") == "verified" || access.optBoolean("allowed")
        val detail = if (canRead) {
            runCatching { session.projObj("/api/v1/integrations/deeptest/projects/$seg") }.getOrNull()
        } else {
            null
        }
        SecurityProjectData(access, detail)
    }

    val title = read.value?.detail?.obj("project")?.text("name")?.ifEmpty { null }
        ?: session.proj("deepTest.projects.label")

    NessieScreen(
        surface = NessieScreenSurface.Grouped,
        topBar = {
            NessieTopBar(title, leading = NessieBarLeading.Back { session.emit("back") })
        },
        onRefresh = { actions.refresh() },
        toast = toast,
        onDismissToast = { toast = null },
    ) {
        when {
            read.loading && read.value == null -> NessieSkeleton(variant = NessieSkeletonVariant.Detail)
            read.failed && read.value == null -> NessieErrorState(
                session.proj("directory.error"),
                onRetry = actions::refresh,
            )
            else -> {
                val data = read.value ?: return@NessieScreen
                val detail = data.detail
                if (detail == null) {
                    NessiePageMargin {
                        NessieNotice(session.proj("deepTest.access.you.notVerified"), tone = NessieTone.Warning)
                    }
                    NessiePageMargin {
                        NessieButton(
                            session.proj("deepTest.agreement.title"),
                            onClick = { session.open("/dev/deeptest/agreement") },
                            variant = NessieButtonVariant.Primary,
                            fullWidth = true,
                        )
                    }
                } else {
                    val project = detail.obj("project")
                    val findings = detail.rows("findings")
                    NessiePageHeader(
                        project.text("name"),
                        subtitle = project.text("repositoryLabel").ifEmpty { null },
                    )
                    NessiePageMargin {
                        NessieButton(
                            session.proj("deepTest.review.start"),
                            onClick = {
                                actions.submit("start-review", session.proj("common.forms.actionFailed")) {
                                    session.exchange(
                                        "/api/v1/integrations/deeptest/projects/$seg/reviews",
                                        "POST",
                                        JSONObject(),
                                    )
                                    toast = NessieToast(session.proj("boardSettings.saved"))
                                    actions.refresh()
                                }
                            },
                            variant = NessieButtonVariant.Primary,
                            fullWidth = true,
                            isLoading = actions.busy == "start-review",
                        )
                    }
                    NessieSection(title = session.proj("deepTest.findings.label")) {
                        if (findings.isEmpty()) {
                            NessieEmptyState(
                                session.proj("deepTest.findings.empty.clean.title"),
                                icon = NessieIconName.ShieldCheck,
                            )
                        } else {
                            findings.forEach { finding ->
                                val sev = finding.text("severity")
                                NessieListRow(
                                    finding.text("title"),
                                    subtitle = finding.text("summary").ifEmpty { null },
                                    leading = NessieRowLeading.Icon(NessieIconName.ShieldAlert, projStatusTone(sev)),
                                    accessory = NessieRowAccessory.Pill(sev.uppercase(), projStatusTone(sev)),
                                    onClick = {
                                        session.open("/projects/security/$seg/findings/${segment(finding.id)}")
                                    },
                                )
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
internal fun ProjectSecurityFindingPage(session: PageSession, projectId: String, findingId: String) {
    val actions = rememberActions()
    val pSeg = segment(projectId)
    val fSeg = segment(findingId)
    var toast by remember { mutableStateOf<NessieToast?>(null) }

    val read = readPage(projectId to findingId, actions.version) {
        session.projObj("/api/v1/integrations/deeptest/projects/$pSeg/findings/$fSeg")
    }

    val title = read.value?.text("title")?.ifEmpty { null } ?: session.proj("deepTest.findings.label")

    NessieScreen(
        surface = NessieScreenSurface.Grouped,
        topBar = {
            NessieTopBar(title, leading = NessieBarLeading.Back { session.emit("back") })
        },
        onRefresh = { actions.refresh() },
        toast = toast,
        onDismissToast = { toast = null },
    ) {
        when {
            read.loading && read.value == null -> NessieSkeleton(variant = NessieSkeletonVariant.Detail)
            read.failed && read.value == null -> NessieErrorState(
                session.proj("directory.error"),
                onRetry = actions::refresh,
            )
            else -> {
                val finding = read.value ?: return@NessieScreen
                val sev = finding.text("severity")
                NessiePageMargin {
                    NessieCard {
                        NessieCardHeader(
                            title = finding.text("title"),
                            status = sev.uppercase().ifEmpty { null },
                            tone = projStatusTone(sev),
                        )
                        val summary = finding.text("summary")
                        if (summary.isNotEmpty()) NessieText(summary, role = NessieTextRole.Body)
                        val location = finding.text("location")
                        if (location.isNotEmpty()) NessieCodeBlock(location)
                    }
                }
                val rec = finding.text("recommendation")
                if (rec.isNotEmpty()) {
                    NessiePageMargin {
                        NessieCard {
                            NessieCardHeader(session.proj("deepTest.finding.fix"))
                            NessieText(rec, role = NessieTextRole.Body)
                        }
                    }
                }
                NessiePageMargin {
                    NessieButton(
                        session.proj("knowledge.openTicket"),
                        onClick = {
                            actions.submit("finding-ticket", session.proj("common.forms.actionFailed")) {
                                session.exchange(
                                    "/api/v1/integrations/deeptest/projects/$pSeg/findings/$fSeg/ticket",
                                    "POST",
                                    JSONObject(),
                                )
                                toast = NessieToast(session.proj("boardSettings.saved"))
                                actions.refresh()
                            }
                        },
                        variant = NessieButtonVariant.Primary,
                        fullWidth = true,
                        isLoading = actions.busy == "finding-ticket",
                    )
                }
            }
        }
    }
}
