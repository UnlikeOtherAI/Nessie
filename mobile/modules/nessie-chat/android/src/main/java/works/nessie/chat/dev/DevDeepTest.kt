package works.nessie.chat

import android.net.Uri
import androidx.compose.runtime.*
import kotlinx.coroutines.delay
import java.util.UUID
import org.json.JSONObject
import works.nessie.ui.*

private data class DeepTestRead(val access: JSONObject, val document: JSONObject, val directory: JSONObject?)

/**
 * `/dev/deeptest` and `/dev/deeptest/agreement`: what stands between a person and their first review, then the
 * security projects and who may open them. Access checks and people are never written to DevSnapshots.
 */
@Composable
internal fun DevDeepTest(session: PageSession, agreement: Boolean) {
    val actions = rememberActions()
    var tab by remember { mutableStateOf("projects") }
    var asking by remember { mutableStateOf(false) }
    var creating by remember { mutableStateOf(false) }
    val read = readPageWithPolicy(session.route.owner, actions.version, true) {
        val result = session.get("$DEEP_TEST/access")
        val access = result.obj("access")
        val directory = if (!agreement && deepGranted(access)) {
            session.get("$DEEP_TEST/projects").takeUnless { it.optBoolean("locked", true) }
        } else {
            null
        }
        DeepTestRead(access, result.obj("document"), directory)
    }
    LaunchedEffect(read.loading, actions.version) {
        if (!read.loading) {
            delay(30_000L)
            if (session.active()) actions.refresh()
        }
    }
    val verify = rememberIdentityCheck(session, actions)
    val title = session.deep(if (agreement) "agreement.title" else "title")
    DevScreen(session, title, actions) {
        val data = read.value
        when {
            data == null && read.loading -> NessieSkeleton(variant = NessieSkeletonVariant.Detail)
            data == null -> NessieErrorState(
                session.proj("common.forms.actionFailed"), onRetry = actions::refresh,
            )
            agreement -> DeepTestAgreement(session, actions, data.access, data.document) {
                session.open("/dev/deeptest")
            }
            deepGranted(data.access) -> DeepTestHome(session, data, tab, { tab = it }) { creating = true }
            else -> DeepTestWelcome(
                session, actions, data.access, verify, ask = { asking = true }, showExample = { session.open(DEEP_TEST_EXAMPLE) },
            )
        }
    }
    val organisation = read.value?.access?.text("organisation").orEmpty()
    NessieSheet(
        session.deep("ask.title"), isPresented = asking, onClose = { asking = false }, size = NessieSheetSize.Large,
    ) {
        DeepTestAskToSign(session, organisation) {
            asking = false
            actions.refresh()
        }
    }
    NessieSheet(
        session.deep("newProject"), isPresented = creating, onClose = { creating = false },
        size = NessieSheetSize.Large,
    ) {
        DeepTestNewProject(session, organisation, created = actions::refresh) { creating = false }
    }
}

/**
 * Stripe's check happens in the system browser and comes back to this app, which then asks the server how it
 * went. Closing the browser asks too.
 */
@Composable
private fun rememberIdentityCheck(session: PageSession, actions: PageActions): () -> Unit {
    val host = LocalClientsAccountAuthorization.current
    return {
        actions.submit("deep-verify", session.proj("common.forms.actionFailed")) {
            val app = host ?: throw PageFailure("CONSENT_FAILED")
            val state = UUID.randomUUID().toString()
            val back = session.route.origin.trimEnd('/') +
                "/api/v1/integrations/deeptest/kyc/return?app=${app.app}&state=$state"
            val started = session.post("$DEEP_TEST/kyc/start", JSONObject().put("returnUrl", back))
            if (started.text("status") != "verified") {
                val url = started.text("url")
                if (!url.startsWith("https://")) throw PageFailure("CONSENT_FAILED")
                val returned = app.authenticate(url, state)?.let(Uri::parse)
                if (returned != null && !AccountConnections.callbackValid(returned, app.scheme, "deeptest", state)) {
                    throw PageFailure("CONSENT_FAILED")
                }
                session.post("$DEEP_TEST/kyc/refresh", JSONObject())
            }
            actions.refresh()
        }
    }
}

@Composable
private fun DeepTestWelcome(
    session: PageSession, actions: PageActions, access: JSONObject, verify: () -> Unit, ask: () -> Unit,
    showExample: () -> Unit,
) {
    val organisation = "organisation" to access.text("organisation")
    val identity = access.obj("identity")
    val agreement = access.obj("agreement")
    val verified = identity.text("state") == "verified"
    val signed = agreement.text("state") == "signed"
    NessiePageHeader(session.deep("welcome.lead"), subtitle = session.deep("welcome.how"))
    NessieSection(title = session.deep("welcome.example.group")) {
        NessieListRow(
            session.deep("welcome.example.title"), subtitle = session.deep("welcome.example.text"),
            leading = NessieRowLeading.Icon(NessieIconName.File), accessory = NessieRowAccessory.Chevron,
            onClick = showExample,
        )
    }
    NessieSectionHeader(session.deep(if (signed) "welcome.joinTitle" else "welcome.stepsTitle"))
    NessiePageMargin {
        NessieNotice(session.deep(if (signed) "welcome.joinText" else "welcome.stepsText", organisation))
    }
    NessiePageMargin {
        NessieCard {
            NessieCardHeader("1. " + session.deep("steps.identity.title"))
            NessieText(
                if (verified) {
                    session.deep(
                        "steps.identity.verified", "name" to identity.text("name"),
                        "date" to session.copy.date(identity.text("at")),
                    )
                } else {
                    session.deep("steps.identity.text")
                },
            )
            when (identity.text("state")) {
                "checking" -> NessieNotice(session.deep("steps.identity.checking"))
                "refused" -> NessieNotice(
                    session.deep(
                        "steps.identity.refused.lead",
                        "reason" to session.deep("steps.identity.refused.${identity.text("reason")}"),
                    ),
                    tone = NessieTone.Danger,
                )
            }
            if (identity.text("state") == "none" || identity.text("state") == "refused") {
                NessieButton(
                    session.deep(
                        if (identity.text("state") == "refused") "steps.identity.again" else "steps.identity.action",
                    ),
                    onClick = verify, variant = NessieButtonVariant.Primary,
                    isLoading = actions.busy == "deep-verify",
                )
            }
        }
    }
    NessiePageMargin {
        NessieCard {
            NessieCardHeader("2. " + session.deep("steps.agreement.title", organisation))
            NessieText(
                if (signed) {
                    session.deep(
                        "steps.agreement.signed", "by" to agreement.text("by"), "role" to agreement.text("role"),
                        "date" to session.copy.date(agreement.text("at")),
                    )
                } else {
                    session.deep("steps.agreement.text", organisation)
                },
            )
            if (agreement.text("state") == "asked") {
                NessieNotice(
                    session.deep(
                        "steps.agreement.asked", "name" to agreement.text("askedName"),
                        "date" to session.copy.date(agreement.text("askedAt")),
                    ),
                )
            }
            if (!signed && !verified) NessieText(session.deep("steps.agreement.later"), role = NessieTextRole.Caption)
            NessieButtonRow {
                NessieButton(
                    session.deep(if (verified && !signed) "steps.agreement.action" else "steps.agreement.read"),
                    onClick = { session.open("/dev/deeptest/agreement") },
                    variant = if (verified && !signed) NessieButtonVariant.Primary else NessieButtonVariant.Secondary,
                    size = NessieButtonSize.Compact,
                )
                if (verified && !signed) {
                    NessieButton(
                        session.deep(
                            if (agreement.text("state") == "asked") "steps.agreement.askOther"
                            else "steps.agreement.ask",
                        ),
                        onClick = ask, size = NessieButtonSize.Compact,
                    )
                }
            }
        }
    }
    val waiting = access.rows("waiting")
    NessiePageMargin {
        NessieCard {
            if (waiting.isNotEmpty() && !verified) {
                NessieCardHeader(
                    "3. " + session.projCount("deepTest.steps.open.title", waiting.size)
                        .replace("{{project}}", waiting.first().text("name")),
                )
                waiting.forEach { project ->
                    NessieText(
                        session.deep(
                            "steps.open.added", "date" to session.copy.date(project.text("addedAt")),
                            "name" to project.text("addedBy"), "project" to project.text("name"),
                        ),
                    )
                }
                NessieText(session.deep("steps.open.later"), role = NessieTextRole.Caption)
            } else {
                NessieCardHeader("3. " + session.deep("steps.project.title"))
                NessieText(session.deep("steps.project.text"))
                val later = when {
                    verified -> "steps.project.laterAgreement"
                    signed -> "steps.project.laterIdentity"
                    else -> "steps.project.later"
                }
                NessieText(session.deep(later), role = NessieTextRole.Caption)
            }
        }
    }
}

@Composable
private fun DeepTestHome(
    session: PageSession, data: DeepTestRead, tab: String, setTab: (String) -> Unit, newProject: () -> Unit,
) {
    NessiePageMargin { NessieNotice(session.deep("home.description")) }
    NessieTabStrip(
        value = tab, onChange = setTab,
        tabs = listOf("projects", "access").map { NessieTab(it, session.deep("home.tabs.$it")) },
    )
    val directory = data.directory
    when {
        tab == "access" -> DeepTestAccess(session, data)
        directory == null -> NessiePageMargin {
            NessieNotice(session.proj("common.forms.actionFailed"), tone = NessieTone.Danger)
        }
        else -> DeepTestProjects(session, directory.rows("projects"), newProject)
    }
}

@Composable
private fun DeepTestProjects(session: PageSession, projects: List<JSONObject>, newProject: () -> Unit) {
    if (projects.isEmpty()) {
        NessieEmptyState(
            session.deep("projects.empty.title"), message = session.deep("projects.empty.text"),
            icon = NessieIconName.ShieldAlert,
        )
    } else {
        NessieSection {
            projects.forEach { project ->
                val state = project.optJSONObject("review")?.text("state").orEmpty()
                NessieListRow(
                    project.text("name"), subtitle = deepProjectSource(session, project.obj("repository")),
                    subtitleLines = 2, meta = deepProjectStanding(session, project),
                    accessory = NessieRowAccessory.Pill(
                        session.deep("reviewState.${state.ifEmpty { "none" }}"), deepReviewTone(state),
                    ),
                    onClick = { session.open("/projects/security/${segment(project.id)}") },
                )
            }
        }
    }
    NessiePageMargin {
        NessieButton(
            session.deep("newProject"), onClick = newProject, icon = NessieIconName.Plus,
            variant = NessieButtonVariant.Primary, fullWidth = true,
        )
    }
}

@Composable
private fun DeepTestAccess(session: PageSession, data: DeepTestRead) {
    val access = data.access
    val agreement = access.obj("agreement")
    val identity = access.obj("identity")
    NessieSection(title = session.deep("access.agreement.title")) {
        NessieListRow(
            session.deep("access.agreement.organisation"),
            accessory = NessieRowAccessory.Value(access.text("organisation")),
        )
        NessieListRow(
            session.deep("access.agreement.signedBy"),
            subtitle = session.deep(
                "access.agreement.signer", "by" to agreement.text("by"), "role" to agreement.text("role"),
            ),
        )
        NessieListRow(
            session.deep("access.agreement.signedOn"),
            accessory = NessieRowAccessory.Value(session.copy.date(agreement.text("at"))),
        )
        NessieListRow(
            session.deep("access.agreement.versionLabel"),
            subtitle = session.deep(
                "agreement.version", "version" to data.document.text("version"),
                "date" to session.copy.date(data.document.text("revisedAt")),
            ),
        )
        NessieListRow(
            session.deep("steps.agreement.read"), accessory = NessieRowAccessory.Chevron,
            onClick = { session.open("/dev/deeptest/agreement") },
        )
    }
    NessieSection(title = session.deep("access.you.title")) {
        NessieListRow(
            session.deep(
                "steps.identity.verified", "name" to identity.text("name"),
                "date" to session.copy.date(identity.text("at")),
            ),
            titleLines = 4,
        )
    }
    val people = data.directory?.rows("people").orEmpty()
    if (people.isNotEmpty()) {
        NessieSection(title = session.deep("access.people.title"), footer = session.deep("access.people.text")) {
            people.forEach { person ->
                val state = person.text("state")
                val verifiedAt = person.text("verifiedAt")
                NessieListRow(
                    person.text("name"), subtitle = person.words("projects").joinToString(", "),
                    meta = if (state == "verified" && verifiedAt.isNotEmpty()) {
                        session.deep("access.people.verifiedOn", "date" to session.copy.date(verifiedAt))
                    } else {
                        session.deep("access.people.note.$state")
                    },
                    accessory = NessieRowAccessory.Pill(
                        session.deep("access.people.state.$state"), deepPersonTone(state),
                    ),
                )
            }
        }
    }
}

/** Where a security project's code is: the host, the repository and the branch. */
private fun deepProjectSource(session: PageSession, repository: JSONObject): String = listOf(
    session.deep("host.${repository.text("host")}"), repository.text("label"), repository.text("branch"),
).filter(String::isNotEmpty).joinToString(" · ")

/** How the latest review stands (its progress, or the day it ran) and what is still open. */
private fun deepProjectStanding(session: PageSession, project: JSONObject): String {
    val review = project.optJSONObject("review") ?: return session.deep("projects.notReviewed")
    val line = when (review.text("state")) {
        "preparing" -> ""
        "running" -> {
            val parts = review.rows("parts")
            val total = parts.sumOf { it.optInt("total") }
            val percent = if (total > 0) Math.round(parts.sumOf { it.optInt("done") } * 100.0 / total) else 0
            session.deep("projects.checked", "percent" to percent)
        }
        else -> session.copy.date(review.text("finishedAt").ifEmpty { review.text("startedAt") })
    }
    val totals = listOf("critical", "high", "medium", "low").mapNotNull { level ->
        val count = project.obj("open").optInt(level)
        if (count == 0) null
        else session.deep("projects.openCount", "count" to count, "severity" to session.deep("severity.$level"))
    }
    val open = totals.joinToString(" · ").ifEmpty { session.deep("projects.nothingOpen") }
    return if (line.isEmpty()) open else "$line · $open"
}
