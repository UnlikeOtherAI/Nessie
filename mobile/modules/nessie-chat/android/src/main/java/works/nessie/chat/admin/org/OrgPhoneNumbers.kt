package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

/** The organisation's phone numbers, its applications for more, and who called. */
@Composable
internal fun OrgPhoneNumbers(session: AdminSession) {
    var tab by remember {
        val asked = session.query["tab"].orEmpty()
        mutableStateOf(if (asked == "applications" || asked == "calls") asked else "numbers")
    }
    var returned by remember {
        val billing = session.query["uoa_billing"].orEmpty()
        mutableStateOf(billing != "recurring_addon_success" && billing != "recurring_addon_cancel")
    }
    OrgScreen(session, session.adminText("sms.phoneNumbers")) {
        if (!session.viewer.isOwnerOrAdmin) {
            NessieEmptyState(session.adminText("sms.adminRequired"), icon = NessieIconName.Lock)
        } else OrgPhonesConfigured(session, team = false) {
            NessieTabStrip(tab, { tab = it }, listOf(NessieTab("numbers", session.adminText("sms.numbers")),
                NessieTab("applications", session.adminText("sms.applications")),
                NessieTab("calls", session.adminText("sms.calls"))))
            if (!returned) OrgPhoneDirectory(session) { desk -> CheckoutReturn(desk) { returned = true } }
            if (tab == "calls") OrgCallUsage(session)
            else OrgPhoneDirectory(session) { desk ->
                OrgButton(session.adminText("sms.addNumber"), primary = true) {
                    session.open("/admin/phone-numbers/new")
                }
                if (tab == "numbers") PhoneList(session, desk.numbers.filter(OrgPhones::isListed))
                else PhoneApplications(desk)
            }
        }
    }
}

/** Back from a number's checkout, paid or not: its payment continues where it was left. */
@Composable
private fun CheckoutReturn(desk: OrgPhoneDesk, handled: () -> Unit) = LaunchedEffect(desk) {
    val held = desk.numbers.filter {
        val operation = it.obj("operation")
        it.text("status") == "setup" && operation.text("kind") == "acquire" &&
            operation.text("state") == "awaiting_payment"
    }
    val first = held.firstOrNull()
    val application = first?.text("applicationId").orEmpty()
    if (first != null && application.isNotEmpty()) {
        val together = held.filter { it.text("applicationId") == application }.map { it.obj("operation").id }
        desk.session.open(OrgPhones.wizard(first.text("country"), application, "chooseNumber", together))
    }
    handled()
}

@Composable
private fun PhoneList(session: AdminSession, numbers: List<JSONObject>) {
    if (numbers.isEmpty()) NessieEmptyState(session.adminText("sms.noNumbers"), icon = NessieIconName.Phone)
    else NessieSection {
        for (number in numbers) key(number.id) {
            val raw = number.text("number")
            val parts = listOf(if (number.text("name") == raw) "" else raw,
                OrgPhones.country(session, number.text("country")), number.text("businessName"),
                number.text("teamName").ifEmpty { session.adminText("sms.unassigned") },
                OrgPhones.owner(session, number))
            NessieListRow(number.text("name"), subtitle = parts.filter(String::isNotEmpty).joinToString(" · "),
                meta = OrgPhones.status(session, number.text("status")),
                leading = NessieRowLeading.Icon(NessieIconName.Phone), accessory = NessieRowAccessory.Chevron,
                subtitleLines = 3, onClick = { session.open("/admin/phone-numbers/" + segment(number.id)) })
        }
    }
}

@Composable
private fun PhoneApplications(desk: OrgPhoneDesk) {
    val session = desk.session
    val action = rememberOrgAction()
    var cancelling by remember { mutableStateOf<JSONObject?>(null) }
    OrgProblem(session, action)
    if (desk.applications.isEmpty()) {
        NessieEmptyState(session.adminText("sms.noApplications"), icon = NessieIconName.File)
    } else NessieSection {
        for (application in desk.applications) key(application.id) {
            val menu = if (OrgPhones.isCancellable(application)) {
                listOf(NessieMenuItem(session.adminText("sms.cancelApplication"), icon = NessieIconName.Trash,
                    destructive = true, enabled = !action.busy) { cancelling = application })
            } else emptyList()
            OrgMenuRow(menu) {
                NessieListRow(OrgPhones.country(session, application.text("country")) + " · " +
                    OrgPhones.rental(session, application.text("numberType")),
                    subtitle = desk.business(application.text("businessId"))?.text("name").orEmpty()
                        .ifEmpty { session.adminText("sms.businessDetailsNeeded") },
                    meta = OrgPhones.status(session, application.text("status")),
                    accessory = NessieRowAccessory.Chevron,
                    onClick = { session.open("/admin/phone-numbers/applications/" + segment(application.id)) })
            }
        }
    }
    OrgCancelApplication(desk, cancelling, action) { cancelling = null }
}

/** Asks before an application is cancelled, then cancels it. A refusal is left on [action]. */
@Composable
internal fun OrgCancelApplication(
    desk: OrgPhoneDesk, application: JSONObject?, action: OrgAction, dismiss: () -> Unit,
) {
    if (application == null) return
    val session = desk.session
    val reviewing = application.text("status") in setOf("pending", "reviewing", "provisional")
    NessieConfirm(true, session.adminText("sms.cancelApplication"), session.adminText("sms.cancelApplication"),
        session.adminText("sms.keepApplication"), onConfirm = {
            dismiss()
            action.run("cancel", { cancelRefusal(session, it) }) {
                desk.act("applications/" + segment(application.id) + "/cancel",
                    orgBody("revision" to application.optInt("revision")))
            }
        }, onDismiss = dismiss,
        message = if (reviewing) session.adminText("sms.cancelApplicationReviewing")
            else session.adminText("sms.cancelApplicationConfirm"))
}

private fun cancelRefusal(session: AdminSession, error: Throwable): String = when (error.orgCode) {
    "APPLICATION_IN_USE" -> session.adminText("sms.cancelApplicationInUse")
    "APPLICATION_OPERATION_PENDING" -> session.adminText("sms.cancelApplicationPending")
    else -> OrgPhones.message(session, error)
}
