package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

/** One saved application for a number: its answers, its identity check and what the provider decided. */
@Composable
internal fun OrgPhoneApplication(session: AdminSession, applicationId: String) =
    // Pulling down would put the form away; the directory is read again every ten seconds.
    OrgScreen(session, session.adminText("sms.application"), refreshes = false) {
        OrgPhoneAdmin(session) { desk ->
            val application = desk.application(applicationId)
            val business = application?.let { desk.business(it.text("businessId")) }
            if (application == null || business == null) {
                NessieEmptyState(session.adminText("sms.notFound"), icon = NessieIconName.File)
            } else SavedApplication(desk, application, business)
        }
    }

@Composable
private fun SavedApplication(desk: OrgPhoneDesk, application: JSONObject, business: JSONObject) {
    val session = desk.session
    val action = rememberOrgAction(application.id)
    var step by remember {
        val asked = session.query["step"].orEmpty()
        mutableStateOf(if (asked == "verification" || asked == "review") asked else "requirements")
    }
    var cancelling by remember { mutableStateOf(false) }
    val cancelled = application.text("status") == "cancelled"
    NessieSection(footer = if (cancelled) null else session.adminText("sms.help.wizard")) {
        NessieListRow(OrgPhones.country(session, application.text("country")) + " · " +
            OrgPhones.rental(session, application.text("numberType")),
            subtitle = business.text("name").ifEmpty { session.adminText("sms.businessDetailsNeeded") },
            meta = OrgPhones.status(session, application.text("status")), isEmphasized = true)
    }
    if (cancelled) {
        EndedApplication(desk, application, business)
        return
    }
    val steps = buildList {
        add("requirements")
        if (needsIdentity(application)) add("verification")
        add("review")
        if (application.text("status") == "approved") add("chooseNumber")
    }
    val shown = if (step in steps) step else "requirements"
    fun move(next: String) {
        if (next == "chooseNumber") {
            session.open(OrgPhones.wizard(application.text("country"), application.id, next))
        } else step = next
    }
    NessieTabStrip(shown, ::move, steps.mapIndexed { index, name ->
        NessieTab(name, "${index + 1}. " + orgPhoneStepTitle(session, name))
    })
    key(application.id) { OrgPhoneSteps(desk, application, business, shown, ::move) }
    if (OrgPhones.isCancellable(application)) {
        OrgProblem(session, action)
        OrgButton(session.adminText("sms.cancelApplication"), destructive = true, loading = action.busy) {
            cancelling = true
        }
    }
    OrgCancelApplication(desk, application.takeIf { cancelling }, action) { cancelling = false }
}

@Composable
private fun EndedApplication(desk: OrgPhoneDesk, application: JSONObject, business: JSONObject) {
    val session = desk.session
    val action = rememberOrgAction(application.id)
    NessieSection {
        NessieListRow(session.adminText("sms.applicationCancelled"),
            subtitle = session.adminText("sms.cancelledExplanation"), subtitleLines = 4)
    }
    OrgPhoneSummary(session, application, business)
    OrgProblem(session, action)
    OrgButton(session.adminText("sms.startNewApplication"), primary = true, loading = action.busy) {
        val country = application.text("country")
        val body = orgBody("country" to country)
        if (business.text("name").isEmpty()) body.put("newBusiness", true) else body.put("businessId", business.id)
        action.run("start", { OrgPhones.message(session, it) }) {
            val made = desk.act("applications", body)
            if (made.id.isNotEmpty()) session.open(OrgPhones.wizard(country, made.id, "requirements"))
        }
    }
}

/** The answers an application was sent with. */
@Composable
internal fun OrgPhoneSummary(session: AdminSession, application: JSONObject, business: JSONObject) {
    val answers = application.orgTexts("fields")
    val asked = OrgPhoneForm.asked(application, answers).filter { !it.optBoolean("internal") }
    val country = business.text("country")
    val registered = application.rows("requirements").any { it.text("key") == OrgPhoneForm.AUTHORITY }
    val email = application.text("contactEmail")
    NessieSection(title = session.adminText("sms.submittedDetails")) {
        if (registered && country.isNotEmpty()) {
            NessieListRow(session.adminText("sms.registeredIn"), subtitle = OrgPhones.country(session, country))
        }
        for (requirement in asked) key(requirement.text("key")) {
            val answer = answers[requirement.text("key")].orEmpty()
            if (requirement.text("type") == "document") SentDocument(session, requirement, application, business)
            else if (answer.isNotEmpty()) NessieListRow(OrgPhoneForm.label(session, requirement),
                subtitle = OrgPhoneForm.options(session, requirement).firstOrNull { it.value == answer }?.title
                    ?: answer, subtitleLines = 8)
        }
        if (email.isNotEmpty()) {
            NessieListRow(session.adminText("sms.applicationContactEmail"), subtitle = email)
        }
    }
}

@Composable
private fun SentDocument(
    session: AdminSession, requirement: JSONObject, application: JSONObject, business: JSONObject,
) {
    val sent = application.orgStrings("documentIds")
    val held = business.rows("documents").firstOrNull { it.id in sent && OrgPhoneForm.accepts(requirement, it) }
    val type = requirement.rows("documentTypes").firstOrNull { it.text("value") == held?.text("kind") }
    val places = type?.rows("fields").orEmpty().filter { it.text("type") == "address" }
        .flatMap { held?.obj("attributes")?.orgStrings(it.text("key")).orEmpty() }
    val addresses = business.rows("addresses").filter { it.id in places }.map { orgAddressLine(session, it) }
    val label = OrgPhoneForm.document(session, requirement)
    val name = held?.text("name").orEmpty()
    val detail = (listOf(name).filter { it.isNotEmpty() && it != label } + addresses).joinToString("\n")
    NessieListRow(label, subtitle = detail.ifEmpty { null },
        leading = NessieRowLeading.Icon(NessieIconName.File), subtitleLines = 6)
}
