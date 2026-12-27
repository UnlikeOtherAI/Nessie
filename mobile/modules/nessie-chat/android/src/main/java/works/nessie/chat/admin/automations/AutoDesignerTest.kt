package works.nessie.chat

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay

private const val INSTALLATIONS = "/api/v1/workflows/workflow-installations"

/**
 * A test run from the designer: saves, makes sure the workflow is installed, starts a run of what was saved and
 * follows it (`useWorkflowTestRun.ts`). The installation keeps the version it was installed with. A step's result
 * is found by the step's own id.
 */
internal class AutoDesignerTest(private val model: AutoDesignerModel) {
    private val session = model.session
    var runId by mutableStateOf<String?>(null)
        private set
    var status by mutableStateOf("")
        private set
    var starting by mutableStateOf(false)
        private set
    var error by mutableStateOf<String?>(null)
        private set
    var samples by mutableStateOf(AutoValue.NULL)
        private set
    private var steps by mutableStateOf(emptyMap<String, AutoValue>())
    private var recorded = ""

    val running: Boolean get() = runId != null && status in listOf("", "pending", "running")

    fun step(id: String): AutoValue? = steps[id]

    fun start() {
        if (starting || running) return
        starting = true
        error = null
        runId = null
        status = ""
        steps = emptyMap()
        autoLaunch {
            try {
                model.save(AutoDesignerModel.Mode.Manual)?.let { run(it) }
            } catch (stopped: CancellationException) {
                throw stopped
            } catch (failed: Exception) {
                error = session.autoError(failed, session.adminText("workflows.testRunError"))
            } finally {
                starting = false
            }
        }
    }

    private suspend fun run(template: String) {
        val ours = session.autoRead("$INSTALLATIONS?limit=100").items.filter {
            it["workflowTemplateId"].text == template && it["active"].yes
        }
        val installation = ours.firstOrNull { it["status"].text == "active" } ?: ours.firstOrNull()
            ?: session.autoSend("POST", "/api/v1/workflows/" + segment(template) + "/install", autoObject())
        if (installation.id.isEmpty()) return
        val run = session.autoSend("POST", INSTALLATIONS + "/" + segment(installation.id) + "/run",
            autoObject("input" to autoObject(), "useSavedGraph" to true))
        status = run["status"].text
        runId = Auto.filled(run.id)
    }

    /** Reads the run until it ends. The screen stops this when it goes away and starts it again when it is back. */
    suspend fun follow() {
        val id = runId ?: return
        while (running) {
            val answer = quietly { session.autoRead("/api/v1/workflows/workflow-runs/" + segment(id)) }
            if (id != runId) return
            if (answer != null) {
                status = answer["run"]["status"].text
                steps = answer["steps"].items.associateBy { it["stepKey"].text }
                if (status == "completed") record(answer["run"])
            }
            if (running) delay(1_500)
        }
    }

    /** Keeps what the steps answered, so an expression can be written against it later. The run stands without it. */
    private suspend fun record(run: AutoValue) {
        val installation = run["installationId"].text
        val template = model.id
        if (template == null || installation.isEmpty() || recorded == run.id) return
        recorded = run.id
        val outputs = steps.filterValues { it["status"].text == "completed" }.mapValues { it.value["output"] }
        quietly {
            session.autoSend("POST", "/api/v1/workflows/" + segment(template) + "/step-samples", autoObject(
                "stepOutputs" to outputs, "workflowInstallationId" to installation, "workflowRunId" to run.id))
        }
        load()
    }

    suspend fun load() {
        val template = model.id ?: return
        quietly { session.autoRead("/api/v1/workflows/" + segment(template) + "/step-samples") }
            ?.let { samples = it["steps"] }
    }

    private suspend fun quietly(call: suspend () -> AutoValue): AutoValue? = try {
        call()
    } catch (stopped: CancellationException) {
        throw stopped
    } catch (_: Exception) {
        null
    }
}
