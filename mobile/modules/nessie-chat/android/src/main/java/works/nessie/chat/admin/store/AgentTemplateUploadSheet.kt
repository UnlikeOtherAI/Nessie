package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import org.json.JSONObject
import works.nessie.ui.*

/**
 * Sends a package `.zip` to Nessie and says what came with it. [replacing] names the template whose
 * working copy the person is looking at.
 */
@Composable
internal fun AgentTemplateUploadSheet(session: AdminSession, replacing: String?, open: (String) -> Unit) {
    var file by remember { mutableStateOf<AdminDocument?>(null) }
    var uploading by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var missing by remember { mutableStateOf(false) }
    var result by remember { mutableStateOf<JSONObject?>(null) }
    val scope = rememberCoroutineScope()

    fun upload() {
        if (uploading) return
        val chosen = file
        if (chosen == null) {
            missing = true
            return
        }
        uploading = true
        error = null
        scope.launch {
            try {
                val answer = session.page.upload(
                    chosen.uri.toString(), chosen.name, "application/zip", "$AGENT_TEMPLATES_API/import",
                    64L * 1024 * 1024,
                )
                val report = answer.obj("report")
                if (report.rows("skills").isEmpty() && report.rows("portraits").isEmpty()) {
                    open(answer.obj("template").text("key"))
                } else {
                    result = answer
                }
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (refused: Exception) {
                val problems = (refused as? PageFailure)?.details?.strings("problems").orEmpty()
                error = if (problems.isEmpty()) {
                    session.adminText("agentStore.templates.uploadDialog.failed")
                } else {
                    (listOf(session.adminText("agentStore.templates.uploadDialog.refusedTitle")) + problems)
                        .joinToString("\n")
                }
            } finally {
                uploading = false
            }
        }
    }

    val answer = result
    if (answer != null) {
        AgentTemplateUploadReceipt(session, answer, open)
        return
    }
    val intro = if (replacing == null) session.adminText("agentStore.templates.uploadDialog.intro")
    else session.adminText("agentStore.templates.uploadDialog.replaces", "name" to replacing)
    StoreNote(intro)
    val field = JSONObject().put("kind", "templateUpload")
        .put("label", session.adminText("agentStore.templates.uploadDialog.file"))
        .put("detail", session.adminText("agentStore.templates.uploadDialog.fileHelp"))
    val required = if (missing) session.adminText("agentStore.templates.uploadDialog.fileRequired") else null
    AdminFilePicker(
        session.page.copy, field, arrayOf("application/zip", "application/x-zip-compressed"), !uploading,
        file, required,
    ) { document ->
        file = document
        missing = false
        error = null
    }
    StoreBlock {
        error?.let { NessieNotice(it, tone = NessieTone.Danger) }
        val label = if (uploading) session.adminText("agentStore.templates.uploadDialog.uploading")
        else session.adminText("agentStore.templates.uploadDialog.upload")
        NessieButton(
            label, { upload() }, variant = NessieButtonVariant.Primary, fullWidth = true, isLoading = uploading,
            enabled = !uploading,
        )
    }
}

@Composable
private fun AgentTemplateUploadReceipt(session: AdminSession, result: JSONObject, open: (String) -> Unit) {
    val report = result.obj("report")
    val template = result.obj("template")
    val skills = report.rows("skills")
    if (skills.isNotEmpty()) {
        NessieSection {
            for ((index, skill) in skills.withIndex()) key(index) {
                val state = skill.text("state")
                val added = state == "added"
                val target = skill.text("skillId")
                NessieListRow(
                    session.adminText(
                        "agentStore.templates.imported.skill." + state, "name" to skill.text("name"),
                    ),
                    subtitle = if (added) session.adminText("agentStore.templates.check.openSkill") else null,
                    accessory = if (added) NessieRowAccessory.Chevron else null, titleLines = 6,
                    onClick = if (added) {
                        {
                            session.open(
                                "/admin/advanced/skills" + if (target.isEmpty()) "" else "/" + segment(target),
                            )
                        }
                    } else null,
                )
            }
        }
    }
    val portraits = report.rows("portraits")
    if (portraits.isNotEmpty()) {
        val names = portraits.joinToString(", ") { agentTemplateName(template.obj("draft"), it.text("agentId")) }
        StoreNote(session.adminText("agentStore.templates.imported.picturesFor", "names" to names))
    }
    NessieSection {
        NessieListRow(
            session.adminText("agentStore.templates.check.see"),
            accessory = NessieRowAccessory.Chevron, onClick = { open(template.text("key")) },
        )
    }
}
