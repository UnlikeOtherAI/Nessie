package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*

internal data class ComputerOperation(val keys: List<String>, val title: String, val detail: String)

internal val computerOperations = listOf(
    ComputerOperation(listOf("file.list"),
        "List workspace files",
        "The agent sees the names of the files in the folders this computer shares."),
    ComputerOperation(listOf("file.read"),
        "Read a workspace file",
        "The agent reads one file from the folders this computer shares."),
    ComputerOperation(listOf("file.write"),
        "Write a draft copy",
        "The agent writes in a separate copy of the folder; the original files stay as they are."),
    ComputerOperation(listOf("file.write", "workspace.review"),
        "Write and review a draft copy",
        "The agent writes in a separate copy and lists what it changed for you to review. Nothing reaches the original files until you apply it."),
    ComputerOperation(listOf("browser.open", "browser.observe", "browser.act", "sandbox.stop"),
        "Act in an approved site",
        "The agent opens one site the computer’s owner allowed, reads it, and clicks and types in it. Check the site with the owner first: the list of allowed sites stays on the computer."),
    ComputerOperation(listOf("command.run", "workspace.review", "sandbox.stop"),
        "Run and review a workspace command",
        "The agent runs one of the programs this computer allows, in a separate copy of the folder, and lists what changed for you to review before anything is applied."),
    ComputerOperation(listOf("coding.launch", "coding.observe", "workspace.review", "sandbox.stop"),
        "Work in a managed Codex session",
        "The agent starts one Codex task in a separate copy on the computer. Its sign-in stays on the computer; Nessie sees only how the task is going and what it changed, never what it printed."),
    ComputerOperation(listOf("mcp.tools", "mcp.call"),
        "Local apps on this computer",
        "Programs this computer’s owner enabled in its local configuration — for example a local browser or a coding agent. The agent sees each program’s own tools."),
)

private fun reason(code: String) = when (code) {
    "credential_unavailable" -> "a sign-in the computer needs is missing"
    "descriptor_unreviewed" -> "its owner has not approved this on the computer yet"
    "executor_not_discoverable" -> "no computer is shared with this agent here"
    "executor_offline" -> "the computers it could use are offline"
    "owner_paused" -> "its owner paused the computer it would use"
    "local_policy_denied" -> "the computer’s own settings do not allow it"
    "logical_tool_ungranted" -> "the agent has not been given this tool"
    "operation_ungranted" -> "the agent may not do this on any computer"
    "scope_mismatch" -> "no computer is shared with this project"
    else -> "no computer that can do this is online"
}

internal fun eligibleComputer(required: List<String>, handle: String, allowed: List<String>) =
    handle.isNotBlank() && allowed.containsAll(required)

@Composable
internal fun ConversationComputer(
    session: PageSession, thread: String, project: String, agents: List<JSONObject>,
    text: String, leases: Int,
    /** Set by a trigger's link: the agent and what it may do are then fixed. */
    repositoryAgent: String? = null,
    /** The message the run was started with. */
    launched: (String) -> Unit = {},
    close: (Boolean) -> Unit,
) {
    val copy = session.copy
    val actions = rememberActions()
    var agentId by remember { mutableStateOf(repositoryAgent ?: agents.first().id) }
    var operation by remember {
        mutableStateOf(if (repositoryAgent == null) computerOperations.first()
            else computerOperations.first { "mcp.tools" in it.keys })
    }
    var instruction by remember { mutableStateOf(text) }
    val busy = actions.busy != null
    val allowed = agents.any { it.id == agentId }
    val availability = readPage(Triple(agentId, project, operation), actions.version) {
        val request = JSONObject().put("agentId", agentId).put("operationKeys", JSONArray(operation.keys))
        if (project.isNotEmpty()) request.put("projectId", project)
        session.post("/api/v1/executors/executor-availability", request)
    }
    val candidates = availability.value?.rows("candidates").orEmpty().filter { entry ->
        eligibleComputer(operation.keys, entry.text("handle"), entry.cardStrings("operationKeys"))
    }
    var choice by remember(availability.value) { mutableStateOf(candidates.singleOrNull()?.text("handle")) }
    NessieSheet(copy("Run on a computer"), true, { if (!busy) close(false) }) {
        if (repositoryAgent != null) NessieText(copy("repository.connect"))
        ConversationLeases(session, thread, "", agents, leases, everything = true)
        NessieText(copy("Choose an agent from this conversation and what it may do on a computer. You see only what kind of computer it is; its name and who else can use it stay private."))
        val agent = copy("Agent")
        NessieFormField(agent) {
            NessieSelect(agent, agentId, { agentId = it },
                agents.map { NessieOption(it.id, it.conversationLabel()) },
                enabled = !busy && repositoryAgent == null)
        }
        val label = copy("What it may do")
        NessieFormField(label, help = copy(operation.detail)) {
            NessieSelect(label, operation, { operation = it },
                computerOperations.map { NessieOption(it, copy(it.title)) },
                enabled = !busy && repositoryAgent == null)
        }
        when {
            availability.loading -> NessieSpinner(label = copy("Loading…"))
            availability.failed -> NessieErrorState(copy("Could not check which computers are ready. Try again."),
                onRetry = actions::refresh, layout = NessieStateLayout.Inline)
            candidates.isEmpty() -> {
                val code = availability.value?.rows("explanations")?.firstOrNull()?.text("reason").orEmpty()
                NessieNotice(copy("No computer ready: %@.", copy(reason(code))))
            }
            else -> NessieSection(title = copy("Computer")) {
                candidates.forEachIndexed { index, item ->
                    val scope = copy(when (item.text("scopeKind")) {
                        "project" -> "Project computer"
                        "organization" -> "Organisation computer"
                        else -> "Private computer"
                    })
                    val name = if (candidates.size > 1) "$scope ${index + 1}" else scope
                    val handle = item.text("handle")
                    NessieListRow(name, isSelected = choice == handle,
                        accessory = if (choice == handle) NessieRowAccessory.Check else null,
                        onClick = if (busy) null else ({ choice = handle }))
                }
            }
        }
        NessieFormField(copy("Instruction")) {
            NessieTextArea(instruction, { instruction = it }, copy("Tell the agent what to do on the computer."),
                enabled = !busy)
        }
        actions.error?.let { NessieErrorState(it, layout = NessieStateLayout.Inline) }
        val words = instruction.trim()
        val selected = choice?.takeIf { value -> candidates.any { it.text("handle") == value } }
        NessieButton(copy("Start computer run"), {
            actions.submit("run", copy("The run could not be started. Try again.")) {
                val started = session.post("/api/v1/executors/threads/${segment(thread)}/executor-runs",
                    JSONObject().put("agentId", agentId).put("candidateHandle", requireNotNull(selected))
                        .put("content", words).put("operationKeys", JSONArray(operation.keys)))
                launched(started.text("messageId"))
                close(true)
            }
        }, enabled = !busy && !availability.loading && !availability.failed && allowed &&
            words.length in 1..4000 && selected != null, isLoading = busy)
    }
}
