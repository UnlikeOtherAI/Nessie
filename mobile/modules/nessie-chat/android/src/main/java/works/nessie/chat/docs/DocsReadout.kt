package works.nessie.chat

import org.json.JSONObject

/** The sentences that say who can see something a person does not hand out themselves. */
internal fun docsReadout(session: PageSession, info: JSONObject, names: DocsNames): Pair<String, String> {
    val access = info.obj("access")
    return when (access.text("mode")) {
        "project" -> session.docs("access.projectHeadline", "projectName" to access.text("projectName")) to
            session.docs("access.projectMembers")
        "space" -> spaceReadout(session, access, info.obj("home").text("projectName"))
        "agent" -> {
            val added = access.optInt("memberUserCount")
            session.docs("access.agent", "agentName" to access.text("agentName")) to
                if (added > 0) session.docsCount("access.directPeople", added)
                else session.docs("access.nobodyDirect")
        }
        "shared_to_me" -> {
            val sharer = "sharerName" to names.name(session, "user", access.text("sharedByUserId"))
            val edits = access.text("access") == "edit"
            session.docs(if (edits) "access.sharedEditHeadline" else "access.sharedViewHeadline", sharer) to
                session.docs(if (edits) "access.sharedEditBody" else "access.sharedViewBody", sharer)
        }
        else -> session.docs("access.defaultHeadline") to session.docs("access.defaultBody")
    }
}

private fun spaceReadout(session: PageSession, access: JSONObject, projectName: String): Pair<String, String> {
    val visibility = access.text("visibility")
    val name = "spaceName" to access.text("spaceName")
    val headline = when (visibility) {
        "organization" -> session.docs("access.organization")
        "project" -> session.docs("access.project", "projectName" to projectName)
        "team" -> session.docs("access.team")
        "channel" -> session.docs("access.channel")
        else -> session.docs("access.private", name)
    }
    val lines = mutableListOf<String>()
    if (visibility == "team" || visibility == "channel") {
        lines += session.docs("access.plusPeople", name)
    } else if (visibility != "private") {
        lines += session.docs("access.inFolder", name)
    }
    if (access.optBoolean("writeRestricted")) lines += session.docs("access.restricted")
    val people = access.optInt("memberUserCount")
    val agents = access.optInt("memberAgentCount")
    val direct = projDetails(
        if (people > 0) session.docsCount("access.people", people) else "",
        if (agents > 0) session.docsCount("access.agents", agents) else "",
    )
    lines += direct.ifEmpty { session.docs("access.nobodyDirect") }
    return headline to lines.joinToString(" ")
}
