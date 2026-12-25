package works.nessie.chat

/** How a session's coding agent is named. The toast for a session that starts waiting is the app's
 *  own, on every screen (mobile/src/core/services/session-watch.ts). */
internal object DevSessionNotice {
    /// The coding agents the built-in bridge runs, as a person names them.
    fun program(agent: String): String = when (agent) {
        "claude" -> "Claude Code"
        "codex" -> "Codex"
        "terminal" -> "Terminal"
        else -> agent.ifEmpty { "T3" }
    }
}
