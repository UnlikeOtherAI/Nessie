package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

private const val LINKS = "documents.publicLinks"

/** Whether documents may be shared by link, for everyone and for this team, and every link that is open now. */
@Composable
internal fun AdvancedSharing(session: AdminSession, version: Int) {
    AdvancedRead(
        session, "sharing", session.adminText("knowledgeContent.publicLinks.policyLoadFailed"), version = version,
        load = {
            val organisation = advancedQuietly { session.get("/api/v1/identity/organizations/current") }.text("name")
            val team = session.envelope("/api/v1/identity/teams").rows("data")
                .firstOrNull { it.id == session.viewer.teamId }?.text("name").orEmpty()
            organisation.ifEmpty { session.adminText("knowledgeContent.publicLinks.organization") } to team
        },
    ) { (organisation, team) ->
        val actions = rememberAdvancedActions(session)
        val changed = version to actions.version
        LinkPolicy(session, actions, changed, organisation, "")
        if (team.isNotEmpty()) LinkPolicy(session, actions, changed, organisation, team)
        AdvancedOutcome(actions)
        if (team.isNotEmpty()) SharedLinks(session, version, team)
    }
}

/** The rule of the organisation, or of [team] when it has a name. */
@Composable
private fun LinkPolicy(
    session: AdminSession, actions: AdvancedActions, version: Any, organisation: String, team: String,
) {
    val whole = team.isEmpty()
    val scope = if (whole) "organization" else "team"
    val teamId = if (whole) null else session.viewer.teamId
    fun change(value: String, locked: Boolean) = actions.run(
        scope, session.adminText("knowledgeContent.publicLinks.policySaveFailed"), exactly = true,
    ) {
        session.writeAdvancedSetting(LINKS, scope, value, locked, teamId)
        actions.refresh()
    }
    AdvancedRead(
        session, scope, session.adminText("knowledgeContent.publicLinks.policyLoadFailed"), version = version,
        load = {
            checkNotNull(session.advancedSetting(LINKS, scope, teamId))
                .also { check(it.raw.text("value") in listOf("allowed", "off")) }
        },
    ) { setting ->
        val value = setting.raw.text("value")
        val free = setting.canEdit && actions.busy == null
        NessieSectionHeader(team.ifEmpty { organisation })
        lockReason(session, setting, organisation, whole)?.let { AdvancedNotice(it) }
        NessieSection {
            NessieSwitchRow(
                if (whole) session.adminText("knowledgeContent.publicLinks.allow")
                else session.adminText("knowledgeContent.publicLinks.allowTeam", "team" to team),
                value == "allowed",
                { if (free) change(if (it) "allowed" else "off", whole && setting.lockedHere) },
                detail = if (whole) session.adminText("knowledgeContent.publicLinks.allowDescription") else null,
                isBusy = actions.busy == scope,
            )
            if (whole) NessieSwitchRow(
                session.adminText("knowledgeContent.publicLinks.lockOrganization"), setting.lockedHere,
                { if (free) change(value, it) },
                detail = session.adminText("knowledgeContent.publicLinks.lockDescription"),
                isBusy = actions.busy == scope,
            )
        }
    }
}

private fun lockReason(
    session: AdminSession, setting: AdvancedSetting, organisation: String, whole: Boolean,
): String? = when {
    setting.canEdit -> null
    !whole && setting.lockedAtScope == "organization" ->
        session.adminText("knowledgeContent.publicLinks.teamLockedCanEdit", "organization" to organisation)
    setting.lockedAtScope.isEmpty() -> session.adminText("settings.settingsGate.locked")
    else -> session.adminText(
        "settings.settingsGate.lockedAtScope",
        "scope" to session.adminText("settings.settingsGate.scopes." + setting.lockedAtScope),
    )
}

@Composable
private fun SharedLinks(session: AdminSession, version: Int, team: String) {
    val actions = rememberAdvancedActions(session)
    var stopping by remember { mutableStateOf<JSONObject?>(null) }
    AdvancedOutcome(actions)
    AdvancedRead(
        session, "links", session.adminText("knowledgeContent.publicLinks.listFailed"),
        version = version to actions.version,
        load = {
            session.envelope("/api/v1/knowledge/public-links").rows("data") to AdvancedActors.read(session).people
        },
    ) { (rows, people) ->
        if (rows.isEmpty()) {
            NessieEmptyState(session.adminText("knowledgeContent.publicLinks.noLinks", "team" to team))
        } else AdvancedPages(
            session, rows, { it.text("pageId") },
            title = session.adminText("knowledgeContent.publicLinks.sharedDocuments", "team" to team),
        ) { row ->
            SharedDocument(session, row, people[row.text("createdByUserId")])
            NessieListRow(
                session.adminText("knowledgeContent.publicLinks.stop"), destructive = true,
                onClick = { if (actions.busy == null) stopping = row },
            )
        }
    }
    val chosen = stopping
    NessieConfirm(
        isPresented = chosen != null,
        title = session.adminText(
            "knowledgeContent.publicLinks.stopQuestion", "title" to chosen?.text("title").orEmpty(),
        ),
        confirmTitle = session.adminText("knowledgeContent.publicLinks.stop"),
        cancelTitle = session.adminText("common.cancel"),
        onConfirm = {
            stopping = null
            if (chosen != null) actions.run(
                "stop", session.adminText("knowledgeContent.publicLinks.saveFailed"), exactly = true,
            ) {
                session.delete("/api/v1/knowledge/pages/" + segment(chosen.text("pageId")) + "/public-link")
                actions.refresh()
            }
        },
        onDismiss = { stopping = null },
        message = session.adminText("knowledgeContent.publicLinks.stopConsequence"),
        destructive = true,
    )
}

@Composable
private fun SharedDocument(session: AdminSession, row: JSONObject, person: String?) {
    val copy = rememberAdvancedCopy(session)
    val reason = row.text("notOpening")
    val status = when {
        row.optBoolean("opens") -> session.adminText("knowledgeContent.publicLinks.opens")
        reason.isNotEmpty() -> session.adminText(
            "knowledgeContent.publicLinks.notOpening",
            "reason" to session.adminText("knowledgeContent.publicLinks.reasons." + reason),
        )
        else -> session.adminText("knowledgeContent.publicLinks.notOpeningUnspecified")
    }
    val shared = session.adminText(
        "knowledgeContent.publicLinks.sharedMetadata",
        "name" to (person ?: session.adminText("knowledgeContent.publicLinks.unknownSharer")),
        "date" to copy.dateTime(row.text("createdAt")),
    )
    NessieListRow(
        row.text("title"), subtitle = shared + "\n" + status, subtitleLines = 4,
        accessory = NessieRowAccessory.Chevron,
        onClick = {
            session.open(
                advancedPath(
                    "/knowledge-base/spaces/" + segment(row.text("spaceId")), "pageId" to row.text("pageId"),
                ),
            )
        },
    )
}
