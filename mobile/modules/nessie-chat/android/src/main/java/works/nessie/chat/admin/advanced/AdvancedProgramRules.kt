package works.nessie.chat

import android.text.format.DateUtils
import java.util.Date
import org.json.JSONObject

/** A team this person can work in, as `/api/auth/me` lists them. */
internal data class AdvancedTeam(
    val id: String, val organizationId: String, val label: String, val organizationName: String,
    val nessieId: String, val active: Boolean,
) {
    companion object {
        fun all(viewer: AdminViewer): List<AdvancedTeam> {
            val memberships = viewer.raw.rows("memberships")
            if (viewer.isUoa) {
                val names = memberships.associate { it.text("organizationId") to it.text("organizationName") }
                return viewer.raw.rows("uoaTeams").map {
                    val organization = it.text("organizationId")
                    AdvancedTeam(
                        it.text("teamId"), organization, it.text("label"),
                        it.text("orgName").ifEmpty { names[organization].orEmpty() }, it.text("avatarTeamId"),
                        it.optBoolean("active"),
                    )
                }
            }
            return memberships.flatMap { membership ->
                membership.rows("projects").flatMap { project ->
                    project.rows("teams").map { team ->
                        AdvancedTeam(
                            team.text("teamId"), membership.text("organizationId"),
                            team.text("teamName").ifEmpty { project.text("projectName") },
                            membership.text("organizationName"), "", team.text("teamId") == viewer.teamId,
                        )
                    }
                }
            }.distinctBy { it.id }
        }

        fun current(viewer: AdminViewer): AdvancedTeam? =
            all(viewer).firstOrNull { it.active || it.id == viewer.teamId }

        /** The team in use, by the name people know it by. */
        fun currentName(viewer: AdminViewer): String =
            current(viewer)?.label ?: viewer.teamName.ifEmpty { viewer.teamId }

        /** How many of the person's teams a program does not reach. */
        fun others(viewer: AdminViewer, connected: List<String> = emptyList()): Int = all(viewer).count { team ->
            if (connected.isEmpty()) {
                !team.active && team.id != viewer.teamId && team.nessieId != viewer.teamId
            } else team.id !in connected && (team.nessieId.isEmpty() || team.nessieId !in connected)
        }
    }
}

/** What a program may do, for how long, and in which words Nessie says so. */
internal class AdvancedProgramRules(private val session: AdminSession) {
    private val copy = AdvancedCopy(session)

    fun label(scope: String): String = session.adminText("settings.pairedAgents.scopes." + scope + ".label")
    fun detail(scope: String): String = session.adminText("settings.pairedAgents.scopes." + scope + ".detail")

    /** The permissions of a program in one line. Changing something says reading it too. */
    fun summary(held: List<String>): String {
        val words = SCOPES.filter { it in held }.mapNotNull { scope ->
            if (scope in APPROVALS) return@mapNotNull label(scope)
            val topic = scope.removeSuffix("_read")
            if (scope.endsWith("_read") && topic in PAIRED && topic + "_write" in held) return@mapNotNull null
            val name = scope.split("_").mapIndexed { index, part ->
                if (index == 0) part else part.replaceFirstChar { it.uppercaseChar() }
            }.joinToString("")
            session.adminText("settings.pairedAgents.scopeSummary." + name)
        }
        return if (words.isEmpty()) session.adminText("settings.pairedAgents.scopeSummary.none")
        else words.joinToString(session.adminText("settings.pairedAgents.scopeSummary.separator"))
    }

    fun ends(program: JSONObject): String {
        val revoked = program.text("revokedAt")
        return if (revoked.isEmpty()) {
            session.adminText("settings.pairedAgents.expires") + " " + copy.day(program.text("expiresAt"))
        } else session.adminText("settings.pairedAgents.revoked") + " " + copy.day(revoked)
    }

    fun lastUsed(program: JSONObject): String {
        val raw = program.text("lastUsedAt")
        val date = parseTime(raw) ?: return session.adminText("settings.pairedAgents.neverUsed")
        val elapsed = System.currentTimeMillis() - date.time
        return when {
            elapsed < DateUtils.MINUTE_IN_MILLIS -> session.adminText("settings.pairedAgents.usedJustNow")
            elapsed < 30 * DateUtils.DAY_IN_MILLIS ->
                session.adminText("settings.pairedAgents.usedRelative", "time" to copy.relative(date))
            else -> session.adminText("settings.pairedAgents.usedOn", "date" to copy.day(raw))
        }
    }

    fun mailbox(box: JSONObject): String {
        val source = when (box.text("source")) {
            "gmail" -> session.adminText("settings.pairedAgents.mail.providers.gmail")
            "microsoft" -> session.adminText("settings.pairedAgents.mail.providers.microsoft")
            else -> session.adminText("settings.pairedAgents.mail.providers.mailbox")
        }
        val address = box.text("address").takeIf { it != box.text("label") }.orEmpty()
        val owner = if (box.text("scope") == "personal") session.adminText("settings.pairedAgents.mail.personal")
            else session.adminText("settings.pairedAgents.mail.shared")
        return listOf(source, address, owner).filter { it.isNotEmpty() }.joinToString(" · ")
    }

    companion object {
        const val BASE = "/api/v1/integrations/mcp/agent-access/"
        val APPROVALS = listOf("approvals_read", "approvals_write")
        val MAIL = listOf("mail_read", "mail_write", "mail_send")
        val SCOPES = listOf(
            "boards_read", "boards_write", "documents_read", "documents_write", "clients_read", "clients_write",
            "clients_send", "mail_read", "mail_write", "mail_send", "channels_read", "channels_write",
            "website_tools", "coding_sessions_read", "coding_sessions_execute", "agents_read", "agents_write",
            "approvals_read", "approvals_write", "calendar_read", "calendar_write", "finance_read", "finance_write",
        )
        private val PAIRED = listOf("boards", "documents", "clients", "channels", "agents", "calendar")

        fun held(program: JSONObject): List<String> = program.advancedStrings("scopes")

        fun lifecycle(program: JSONObject): String = when {
            program.text("revokedAt").isNotEmpty() -> "revoked"
            parseTime(program.text("expiresAt"))?.after(Date()) == false -> "expired"
            else -> "active"
        }
    }
}
