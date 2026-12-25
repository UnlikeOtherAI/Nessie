package works.nessie.chat

import org.json.JSONObject

/**
 * What one prepared Computers change does, in the reader's words. `reviewable` is false when the change is of a
 * kind this build cannot describe, or names somebody it could not load: it can then only be cancelled.
 */
internal data class ExecutorChangeCopy(
    val title: String, val description: String, val action: String, val reviewable: Boolean = true,
)

internal data class ExecutorTerm(val text: String, val warning: Boolean = false)

private val executorOperations = linkedMapOf(
    "file.list" to "Browse files", "file.read" to "Read files", "file.write" to "Edit draft copies",
    "command.run" to "Run permitted programs", "browser.open" to "Open an isolated browser",
    "browser.observe" to "Read the isolated browser", "browser.act" to "Use the isolated browser",
    "browser.connected.open" to "Connect an approved browser tab",
    "browser.connected.observe" to "Read the connected tab", "browser.connected.act" to "Use the connected tab",
    "coding.launch" to "Start a coding session", "coding.observe" to "Check coding progress",
    "workspace.review" to "Review draft changes",
    "workspace.promote" to "Apply approved changes to the computer", "sandbox.stop" to "Stop a work session",
    "mcp.tools" to "Discover local app tools", "mcp.call" to "Use local app tools",
)

private val executorStates = mapOf(
    "pause" to ("Pause computer" to "Stops current work and prevents new work until you resume this computer."),
    "resume" to ("Resume computer" to "Allows new work on this computer. Stopped sessions will not restart."),
    "revoke" to ("Disconnect computer" to
        "Stops all work and revokes this pairing. Pair the computer again to use it. Its history stays in Nessie."),
    "remove" to ("Delete computer" to
        "Stops all work, revokes this pairing and removes it from the Computers list. Pair it again to use it. " +
        "Its history stays in Nessie."),
    "drain" to ("Stop accepting work" to
        "Stops current sessions and prevents new work. This state cannot be resumed."),
)

internal fun executorOperation(t: PageCopy, key: String) = executorOperations[key]?.let { t(it) } ?: key

/**
 * The suite a whole-computer grant gives an agent: every operation of the reviewed revision, in catalogue
 * order, without the one only a person may run.
 */
internal fun executorWholeSuite(keys: List<String>) =
    executorOperations.keys.filter { it in keys && it != "workspace.promote" }

private fun principal(change: JSONObject) = change.optJSONObject("assignment") ?: change.obj("principal")

internal fun executorAgentId(change: JSONObject) =
    change.text("agentId").ifEmpty { principal(change).text("agentId") }

internal fun executorPersonId(change: JSONObject): String {
    val subject = principal(change)
    if (change.text("kind") != "private_assignment" || subject.text("principalKind") != "user") return ""
    return subject.text("userId")
}

private fun unknownChange(t: PageCopy) = ExecutorChangeCopy(
    t("Review computer change"), t("This change cannot be reviewed in this version of Nessie."), t("Confirm"),
    reviewable = false,
)

internal fun executorChangeCopy(t: PageCopy, change: JSONObject, agent: String?, person: String?) =
    when (change.text("kind")) {
        "lifecycle" -> executorStates[change.text("action")]
            ?.let { ExecutorChangeCopy(t(it.first), t(it.second), t(it.first)) } ?: unknownChange(t)
        "descriptor_review" -> if (change.text("status") == "active") ExecutorChangeCopy(
            t("Approve computer changes"), t("These are the permissions agents will be allowed to use."),
            t("Approve changes"),
        ) else ExecutorChangeCopy(
            t("Disable computer permissions"), t("Agents will no longer be able to use these permissions."),
            t("Disable permissions"),
        )
        "agent_executor_access", "agent_executor_grant", "agent_operation_grant" -> agentGrant(t, change, agent)
        "private_assignment" -> assignmentChange(t, change, agent, person)
        "standing_policy" -> standingPolicy(t, change, agent)
        else -> unknownChange(t)
    }

private fun agentGrant(t: PageCopy, change: JSONObject, agent: String?): ExecutorChangeCopy {
    val allowed = change.text("state") == "allowed"
    var description = t("The selected agent could not be loaded. Close this change and try again.")
    if (agent != null) {
        description = t(
            if (allowed) "%@ will be able to use this computer’s approved permissions."
            else "%@ will no longer be allowed to use this computer.", agent,
        )
        val key = change.text("operationKey")
        if (key.isNotEmpty()) description += "\n" + executorOperation(t, key)
    }
    return ExecutorChangeCopy(
        t(if (allowed) "Add agent" else "Remove agent access"), description,
        t(if (allowed) "Allow access" else "Remove access"), reviewable = agent != null,
    )
}

private fun assignmentChange(
    t: PageCopy, change: JSONObject, agent: String?, person: String?,
): ExecutorChangeCopy {
    val subject = change.obj(if (change.text("action") == "set") "assignment" else "principal")
    val name = if (subject.text("principalKind") == "agent") agent else person
    val removes = change.text("action") == "remove"
    var description = t("The selected person or agent could not be loaded. Close this change and try again.")
    if (name != null) {
        val sentence = when {
            removes -> "%@ will lose access to this computer."
            subject.text("role") == "admin" -> "%@ will be able to manage this computer and who can use it."
            else -> "%@ will be able to use this computer."
        }
        description = t(sentence, name)
    }
    return ExecutorChangeCopy(
        t(if (removes) "Remove computer access" else "Change computer access"), description,
        t(if (removes) "Remove access" else "Allow access"), reviewable = name != null,
    )
}

private fun standingPolicy(t: PageCopy, change: JSONObject, agent: String?): ExecutorChangeCopy {
    val summary = change.obj("summary")
    val machines = summary.cardStrings("machineLabels").joinToString(", ")
    val trigger = summary.text("triggerName")
    val known = agent != null && trigger.isNotEmpty() && machines.isNotEmpty()
    var description = t("The agent could not be loaded. Close this change and try again.")
    if (agent != null && known) {
        description = t(
            "%1\$@ will work tickets from “%2\$@” on %3\$@. Anyone who can edit that board can then make " +
                "Claude run commands there as you, with your git and coding-agent login, within the limits and " +
                "instructions you were shown.",
            agent, trigger, machines,
        )
    }
    return ExecutorChangeCopy(
        t("Allow standing machine access"), description, t("Allow machine access"), reviewable = known,
    )
}

/** Every term a person approves with a revision, one sentence a line, as the computer signed them. */
internal fun executorPermissions(t: PageCopy, revision: JSONObject, keys: List<String>): List<ExecutorTerm> =
    buildList {
        keys.forEach { add(ExecutorTerm(executorOperation(t, it))) }
        folderTerms(t, revision, keys)
        localAppTerms(t, revision, keys)
        revision.optJSONObject("codingSessions")?.let { codingTerms(t, it) }
        programTerms(t, revision, keys)
        if ("browser.open" in keys) {
            add(ExecutorTerm(t("Browser access is limited to sites approved on the machine.")))
        }
        if ("coding.launch" in keys) {
            add(ExecutorTerm(t("Coding runs in an isolated copy. Login details stay on the machine.")))
        }
    }

private fun MutableList<ExecutorTerm>.counted(t: PageCopy, sentence: String, names: List<String>) {
    add(ExecutorTerm(t(sentence, names.size.toString(), names.joinToString(", "))))
}

private fun MutableList<ExecutorTerm>.folderTerms(t: PageCopy, revision: JSONObject, keys: List<String>) {
    if (revision.isNull("workspaceFolders")) {
        add(ExecutorTerm(t("Folders: one folder; its name was not provided by this older computer setup.")))
        return
    }
    val names = revision.cardStrings("workspaceFolders")
    counted(t, "Folders (%1\$@): %2\$@", names)
    if (names.size > 1 && listOf("command.run", "coding.launch", "coding.observe").any { it in keys }) {
        add(ExecutorTerm(
            t("Running programs or coding requires selecting a single folder on the computer."), warning = true,
        ))
    }
}

private fun MutableList<ExecutorTerm>.localAppTerms(t: PageCopy, revision: JSONObject, keys: List<String>) {
    val proxies = "mcp.tools" in keys || "mcp.call" in keys
    if (revision.isNull("mcpServers")) {
        val none = "Local apps: none selected. Choose an app on the computer before an agent can use its tools."
        if (proxies) add(ExecutorTerm(t(none), warning = true))
        return
    }
    counted(t, "Local apps (%1\$@): %2\$@", revision.cardStrings("mcpServers"))
    if (!proxies) add(ExecutorTerm(t("Using their tools is not enabled.")))
}

private fun MutableList<ExecutorTerm>.programTerms(t: PageCopy, revision: JSONObject, keys: List<String>) {
    val runs = "command.run" in keys
    if (revision.isNull("commandAllowlist")) {
        val none = "Permitted programs: none named. No programs can run until one is selected on the computer."
        if (runs) add(ExecutorTerm(t(none), warning = true))
        return
    }
    counted(t, "Permitted programs (%1\$@): %2\$@", revision.cardStrings("commandAllowlist"))
    if (!runs) add(ExecutorTerm(t("Running programs is not enabled.")))
}

private val claudeModes = mapOf(
    "acceptEdits" to "accept edits", "auto" to "auto mode", "bypassPermissions" to "bypasses permissions",
    "default" to "its own settings on the computer", "dontAsk" to "denies what is not pre-allowed",
    "manual" to "manual approval", "plan" to "plan mode",
)

private val codexModes = mapOf(
    "approveForMe" to "approves its own requests", "bypassApprovalsAndSandbox" to "no approvals and no sandbox",
    "default" to "its own settings on the computer", "fullAuto" to "full auto",
)

private fun codingMode(t: PageCopy, agent: String, mode: String): String {
    if (agent == "codex" && mode.startsWith("sandbox:")) return "sandbox " + mode.removePrefix("sandbox:")
    val named = if (agent == "claude") claudeModes[mode] else codexModes[mode]
    return named?.let { t(it) } ?: mode
}

private fun MutableList<ExecutorTerm>.codingTerms(t: PageCopy, facts: JSONObject) {
    val agents = facts.cardStrings("agents")
    val described = agents.filter { it != "terminal" }.map { agent ->
        val terms = mutableListOf(codingMode(t, agent, facts.obj("permissionMode").text(agent).ifEmpty { "default" }))
        if (agent == "claude") terms.add(t("pre-allowed commands: %@", facts.optInt("allowedToolCount").toString()))
        (if (agent == "claude") "Claude Code" else "Codex") + " (" + terms.joinToString(", ") + ")"
    }
    add(ExecutorTerm(t("Coding agents on this computer:")))
    if (described.isNotEmpty()) {
        add(ExecutorTerm(described.joinToString(", ")))
        add(ExecutorTerm(t("Folders they work in: %@", facts.cardStrings("rootNames").joinToString(", "))))
    }
    if ("terminal" in agents) {
        // A terminal is not confined to the named folders, so it is stated on its own.
        add(ExecutorTerm(t(
            if (facts.text("terminalCommands") == "commandRules")
                "Terminal: any program this computer’s command rules permit, in any folder, " +
                    "with full host user authority"
            else "Terminal: one program configured on the computer, with full host user authority",
        )))
    }
    if (!facts.isNull("maxLiveSessionsPerOwner")) {
        val most = facts.optInt("maxLiveSessionsPerOwner").toString()
        add(ExecutorTerm(t("Sessions each agent may keep open at once for the person it works for: %@", most)))
    }
    mergeTerms(t, facts, agents)
    val environment = facts.cardStrings("environmentNames")
    if (environment.isNotEmpty()) {
        add(ExecutorTerm(t("Given the variables %@.", environment.joinToString(", "))))
    }
    add(ExecutorTerm(t(
        "They work as this computer’s user, with its files and logins. Configuration %@…",
        facts.text("configDigest").take(19),
    )))
}

/** Whether work here can reach a merge on its own; nothing for a computer too old to say. */
private fun MutableList<ExecutorTerm>.mergeTerms(t: PageCopy, facts: JSONObject, agents: List<String>) {
    if (facts.isNull("mergeCommands") || "claude" !in agents) return
    val allowed = facts.cardStrings("mergeCommands")
    val missing = listOf("git push", "gh pr create", "gh pr checks", "gh pr merge").filter { it !in allowed }
    add(ExecutorTerm(
        if (missing.isEmpty()) t("Claude Code may push, open, watch and merge pull requests without asking.")
        else t(
            "Claude Code must ask before %@, so work here stops at an open pull request.",
            missing.joinToString(", "),
        ),
    ))
}
