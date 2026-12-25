package works.nessie.chat

import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import works.nessie.ui.*
import java.io.ByteArrayOutputStream
import java.io.InputStream

private const val FILE_LIMIT = 5_000_000

/** One workflow: what it does, where it is installed, and the ways out of it (`Workflows.tsx`, Template). */
@Composable
internal fun AutoWorkflowTemplate(
    session: AdminSession, id: String, head: AutoLines.() -> Unit, installation: (String) -> Unit,
    deleted: () -> Unit,
) {
    val query = remember { AutoQuery() }
    val list = remember { AutoPages() }
    val work = remember { AutoWork() }
    val removal = remember { AutoWork() }
    var confirming by remember { mutableStateOf(false) }
    val path = "/api/v1/workflows/" + segment(id)
    val places = list.path("/api/v1/workflows/workflow-installations", "workflowTemplateId" to id)
    AutoLoad { query.load(session, path) }
    AutoLoad(places) { list.load(session, places) }
    val template = query.data?.takeIf { it.id == id }
    val rows = list.rows.filter { it["workflowTemplateId"].text == id }.sortedByDescending { it["updatedAt"].text }
    val installed = (template?.get("installationSummary")?.get("total")?.count ?: 0) > 0 || (list.total ?: 0) > 0 ||
        rows.isNotEmpty()
    val removable = !installed && !work.busy && list.query.data != null && list.query.failure == null &&
        !list.query.fetching
    val resolver = LocalContext.current.contentResolver
    val exporter = rememberLauncherForActivityResult(
        ActivityResultContracts.CreateDocument("application/json")) { uri ->
        if (uri != null && template != null) work.run("export", session) {
            withContext(Dispatchers.IO) {
                checkNotNull(resolver.openOutputStream(uri)).use {
                    it.write(AutoWorkflowFile.write(template).toByteArray())
                }
            }
        }
    }
    val close: () -> Unit = {
        if (!removal.busy) {
            removal.error = null
            confirming = false
        }
    }
    val sheet = if (!confirming || template == null || !(removable || removal.busy)) null else {
        val title = session.adminText("workflows.deleteWorkflowQuestion", "name" to template["name"].text)
        session.autoSheet(title, removal.busy, close) {
            notice("warning", adminText("workflows.deleteWorkflowBody"), NessieTone.Warning)
            removal.error?.let { notice("error", it, NessieTone.Danger) }
            val label = if (removal.busy) adminText("workflows.deleting") else adminText("workflows.delete")
            button("confirm", label, danger = true, disabled = removal.busy) {
                removal.run("delete", session, adminText("workflows.deleteWorkflowError")) {
                    session.autoSend("DELETE", path)
                    confirming = false
                    deleted()
                }
            }
            button("cancel", adminText("workflows.cancel"), disabled = removal.busy, run = close)
        }
    }
    AutoScreen(session, session.adminText("triggers.automations.title"), sheet, refresh = {
        query.load(session, path)
        list.load(session, places)
    }) {
        head()
        val failed = adminText("workflows.loadWorkflowsError")
        if (pending(query, failed)) return@AutoScreen
        if (template == null) return@AutoScreen empty("missing", failed)
        val steps = template["graph"]["steps"].items
        row("template", template["name"].text, adminCount("workflows.templateSummary", steps.size,
            "version" to template["version"].count, "date" to flowWhen(template["updatedAt"].text)),
            if (installed) adminText("workflows.installed") else adminText("workflows.draft"))
        Auto.filled(template["description"].text)?.let { notice("description", it) }

        val installing = work.running == "install"
        button("install", if (installing) adminText("workflows.installing") else adminText("workflows.install"),
            primary = true, disabled = work.busy) {
            work.run("install", session) { installation(session.autoSend("POST", "$path/install", autoObject()).id) }
        }
        button("design", adminText("workflows.openDesigner")) {
            session.open("/admin/automations/workflows/designer/" + segment(id))
        }
        button("export", adminText("workflows.export"), disabled = work.busy) {
            work.run("export", session) { exporter.launch(AutoWorkflowFile.name(template)) }
        }
        button("delete", adminText("workflows.delete"), danger = true, disabled = !removable) { confirming = true }
        if (installed) notice("installed", adminText("workflows.deleteInstalledDisabled"))
        work.error?.let { notice("failed", it, NessieTone.Danger) }

        heading("steps", adminText("workflows.stepsSection"))
        if (steps.isEmpty()) empty("no-steps", adminText("workflows.noStepsDefined"))
        steps.forEachIndexed { index, step ->
            val type = flowStep(step["type"].text)
            val title = step["title"].text.trim()
            row("step-$index", "${index + 1}. " + title.ifEmpty { type },
                if (title.isEmpty() || title == type) null else type)
        }

        heading("installations", adminText("workflows.installations"))
        if (pending(list, failed, "installations-")) return@AutoScreen
        if (rows.isEmpty()) empty("empty", adminText("workflows.notInstalled"))
        for (place in rows) {
            row(place.id, adminText("workflows.installationTitle", "id" to flowShort(place.id)),
                adminText("workflows.installationUpdated", "version" to place["workflowTemplateVersion"].count,
                    "date" to flowWhen(place["updatedAt"].text)),
                flowInstallation(place["status"].text)) { installation(place.id) }
        }
        pager(list)
    }
}

/** Chooses a workflow file and creates the workflow in it. */
@Composable
internal fun AutoWorkflowImport(
    session: AdminSession, work: AutoWork, close: () -> Unit, imported: (String) -> Unit,
) {
    val resolver = LocalContext.current.contentResolver
    var file by remember { mutableStateOf<Uri?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    val picker = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
        if (uri != null) {
            file = uri
            error = null
        }
    }
    val send = {
        error = null
        work.run("import", session) {
            try {
                val text = try {
                    withContext(Dispatchers.IO) {
                        checkNotNull(file?.let(resolver::openInputStream)).use { limited(it).decodeToString() }
                    }
                } catch (stopped: CancellationException) {
                    throw stopped
                } catch (_: Exception) {
                    throw AutoWorkflowFile.Refused(session.adminText("workflows.couldNotReadFile"))
                }
                val body = AutoWorkflowFile.read(session, text)
                imported(session.autoSend("POST", "/api/v1/workflows", body).id)
            } catch (stopped: CancellationException) {
                throw stopped
            } catch (refused: AutoWorkflowFile.Refused) {
                error = refused.message
            } catch (_: Exception) {
                error = session.adminText("workflows.importFailed")
            }
        }
    }
    NessiePageMargin {
        NessieFormField(session.adminText("workflows.workflowFile"), isRequired = true, help = ".workflow.json") {
            NessieButton(
                file?.lastPathSegment?.substringAfterLast('/') ?: session.page.copy("Choose file"),
                { picker.launch(arrayOf("application/json", "text/plain", "application/octet-stream")) },
                fullWidth = true, enabled = !work.busy)
        }
    }
    AutoItems(session.autoLines {
        error?.let { notice("error", it, NessieTone.Danger) }
        button("import-file", if (work.busy) adminText("workflows.importing") else adminText("workflows.import"),
            primary = true, disabled = work.busy || file == null, run = send)
        button("cancel", adminText("workflows.cancel"), disabled = work.busy, run = close)
    })
}

private fun limited(stream: InputStream): ByteArray {
    val data = ByteArrayOutputStream()
    val buffer = ByteArray(32 * 1024)
    while (true) {
        val count = stream.read(buffer)
        if (count < 0) return data.toByteArray()
        require(data.size() + count <= FILE_LIMIT)
        data.write(buffer, 0, count)
    }
}
