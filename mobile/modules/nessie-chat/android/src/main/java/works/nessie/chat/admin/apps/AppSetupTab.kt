package works.nessie.chat

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import org.json.JSONObject
import works.nessie.ui.*

/** Connect: who the connection is for, and where each kind of connection is made. */
@Composable
internal fun AppSetupTab(session: AdminSession, app: JSONObject, onConnect: (String) -> Unit) {
    var choosingBoard by remember { mutableStateOf(false) }
    AppsStack {
        if (app.appsBool("availableForNewConnections") == false) {
            NessiePageMargin { NessieNotice(session.adminText("apps.catalog.unavailableForNewConnections")) }
        } else if (app.text("slug") == "deep-water") {
            NessiePageMargin { NessieNotice(session.adminText("apps.connect.deepWaterProduct")) }
            AppResearchBlock(session)
        } else {
            AppSetupChoices(session, app, onConnect) { choosingBoard = true }
        }
    }
    NessieSheet(
        session.adminText("apps.connect.projectBoard"), choosingBoard, { choosingBoard = false },
        size = NessieSheetSize.Large,
    ) {
        AppBoardPicker(session, app.obj("setupSurface").text("provider")) { choosingBoard = false }
    }
}

@Composable
private fun AppSetupChoices(
    session: AdminSession, app: JSONObject, onConnect: (String) -> Unit, onChooseBoard: () -> Unit,
) {
    val disabled = AppsCard.action(session, app)?.kind != AppsCardKind.Connect
    val shopify = app.id == AppConnectCopy.SHOPIFY_ID
    val surface = app.optJSONObject("setupSurface")
    AppGuideRow(session, app.text("slug"))
    val reason = if (disabled) AppsCard.unavailableReason(session, app) else null
    if (reason != null) NessiePageMargin { NessieNotice(reason, tone = NessieTone.Warning) }
    NessieSection {
        NessieListRow(
            session.adminText("apps.connect.forYou"),
            subtitle = session.adminText("apps.connect.forYouDescription"), subtitleLines = 6,
        )
    }
    AppsAction(
        session.adminText("apps.connect.connectForYou"), variant = NessieButtonVariant.Primary,
        disabled = disabled,
    ) { onConnect("user") }
    if (!shopify) {
        NessieSection {
            NessieListRow(
                session.adminText("apps.connect.projectOrChannel"),
                subtitle = session.adminText("apps.connect.projectChannelDescription"), subtitleLines = 6,
            )
        }
        AppsAction(session.adminText("apps.connect.connectProjectOrChannel"), disabled = disabled) {
            onConnect("project")
        }
    }
    if (surface != null) {
        NessieSection {
            NessieListRow(
                session.adminText("apps.connect.projectBoard"),
                subtitle = session.adminText("apps.connect.projectBoardDescription"), meta = surface.text("label"),
                accessory = NessieRowAccessory.Chevron, subtitleLines = 6, onClick = onChooseBoard,
            )
        }
    }
    if (!shopify) AppSetupCompany(session)
}

@Composable
private fun AppSetupCompany(session: AdminSession) {
    val administers = session.viewer.isOwnerOrAdmin
    val next = if (administers) session.adminText("apps.connect.companyConnectionsPrefix")
    else session.adminText("apps.connect.askCompanyAdmin")
    val open: (() -> Unit)? = if (administers) ({ session.open("/admin/connections") }) else null
    NessieSection {
        NessieListRow(
            session.adminText("apps.connect.company"),
            subtitle = "${session.adminText("apps.connect.companyDescription")} $next",
            meta = if (administers) session.adminText("apps.connect.companyConnections") else null,
            accessory = if (administers) NessieRowAccessory.Chevron else null, subtitleLines = 8,
            onClick = open,
        )
    }
}

/** Picks the project and then the board whose settings connect this service. */
@Composable
private fun AppBoardPicker(session: AdminSession, provider: String, onClose: () -> Unit) {
    var project by remember { mutableStateOf<JSONObject?>(null) }
    val chosen = project
    if (chosen == null) {
        AppsRead(session, "setup-projects", { session.envelope("/api/v1/tasks/projects") }) { answer, _ ->
            val open = answer.rows("data").filter {
                it.text("archivedAt").isEmpty() && it.appsBool("viewerCanWrite") != false
            }
            if (open.isEmpty()) {
                NessieEmptyState(session.adminText("apps.detail.noProjectsYet"), icon = NessieIconName.Folder)
            } else {
                NessieSection {
                    open.forEach { row ->
                        key(row.id) {
                            NessieListRow(
                                row.text("name"), accessory = NessieRowAccessory.Chevron,
                                onClick = { project = row },
                            )
                        }
                    }
                }
            }
        }
        return
    }
    AppsAction(session.adminText("common.back")) { project = null }
    AppsRead(
        session, "setup-boards-${chosen.id}",
        { session.envelope("/api/v1/tasks/projects/${segment(chosen.id)}/boards") },
    ) { answer, _ ->
        NessieSection(title = chosen.text("name")) {
            answer.rows("data").forEach { board ->
                key(board.id) {
                    NessieListRow(
                        if (board.text("systemNameKey") == "main") {
                            session.adminText("projects.boardNames.board.main")
                        } else {
                            board.text("name")
                        },
                        accessory = NessieRowAccessory.Chevron,
                        onClick = {
                            onClose()
                            session.open(
                                "/projects/${segment(chosen.id)}/boards/${segment(board.id)}" +
                                    "/settings?tab=sources&connect=$provider",
                            )
                        },
                    )
                }
            }
        }
    }
}
