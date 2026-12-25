package works.nessie.chat

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import kotlinx.coroutines.CancellationException
import org.json.JSONObject
import works.nessie.ui.*

/** The company signature and the named ones beside it, for the organisation and the team. */
@Composable
internal fun CompanySignaturePanel(session: AdminSession) {
    var overview by remember { mutableStateOf<JSONObject?>(null) }
    var catalog by remember { mutableStateOf(JSONObject()) }
    var failed by remember { mutableStateOf(false) }
    var active by remember { mutableStateOf("") }
    var removing by remember { mutableStateOf(false) }
    var turn by remember { mutableIntStateOf(0) }
    val write = rememberAppsWrite(session)

    LaunchedEffect(turn) {
        failed = false
        try {
            val next = session.get("/api/v1/comms/email-signature")
            catalog = session.get("/api/v1/comms/email-signature/catalog")
            overview = next
        } catch (error: CancellationException) {
            throw error
        } catch (_: Exception) {
            failed = true
        }
    }

    val templates = catalog.rows("templates")
    val template = templates.firstOrNull { it.id == active }
    val scope = if (active == "organization" || active == "team") active else template?.appsText("scope")
    val canManage = if (scope == "team") {
        catalog.optBoolean("canManageTeam")
    } else {
        catalog.optBoolean("canManageOrganization")
    }

    AppsStack {
        val loaded = overview
        if (failed) {
            NessieErrorState(
                session.adminText("emailSignatures.panel.loadError"), layout = NessieStateLayout.Inline,
                onRetry = { turn++ },
            )
        } else if (loaded != null) {
            val title = session.adminText("emailSignatures.library.title")
            NessiePageMargin {
                NessieFormField(title) {
                    NessieSelect(title, active, { active = it }, signatureChoices(session, catalog, templates))
                }
            }
            AppsFailure(write.failure)
            if (template != null && canManage) {
                AppsAction(
                    session.adminText("emailSignatures.library.delete"), destructive = true,
                    disabled = write.busy,
                ) { removing = true }
            }
            val stamp = "$active-${template?.text("updatedAt").orEmpty()}-" +
                loaded.obj("template").text("updatedAt")
            key(stamp) {
                CompanySignatureEditor(session, loaded, template, scope, canManage) { savedId ->
                    if (savedId != null) active = savedId
                    turn++
                }
            }
            if (scope == null && canManage) {
                SignatureFieldsBlock(session, loaded.rows("fields")) { turn++ }
            }
        } else {
            NessieSpinner(label = session.adminText("emailSignatures.panel.loading"))
        }
    }
    NessieConfirm(
        removing,
        session.adminText("emailSignatures.library.deleteTitle", "name" to template?.text("name").orEmpty()),
        confirmTitle = session.adminText("emailSignatures.library.delete"),
        cancelTitle = session.adminText("emailSignatures.fields.removeCancel"),
        onConfirm = {
            if (template != null) {
                write.run(session.adminText("emailSignatures.library.deleteError")) {
                    session.delete("/api/v1/comms/email-signature/templates/${segment(template.id)}")
                    active = ""
                    turn++
                }
            }
        },
        onDismiss = { removing = false },
        message = session.adminText("emailSignatures.library.deleteBody"),
    )
}

private fun signatureChoices(
    session: AdminSession, catalog: JSONObject, templates: List<JSONObject>,
): List<NessieOption<String>> {
    val options = mutableListOf(NessieOption("", session.adminText("emailSignatures.library.default")))
    listOf("organization", "team").forEach { scope ->
        val team = scope == "team"
        val prefix = if (team) {
            session.adminText("emailSignatures.library.team")
        } else {
            session.adminText("emailSignatures.library.organization")
        }
        templates.filter { it.text("scope") == scope }.forEach {
            options.add(NessieOption(it.id, "$prefix · ${it.text("name")}"))
        }
        if (catalog.optBoolean(if (team) "canManageTeam" else "canManageOrganization")) {
            options.add(NessieOption(scope, "$prefix · ${session.adminText("emailSignatures.library.add")}"))
        }
    }
    return options
}
