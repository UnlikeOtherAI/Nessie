package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import org.json.JSONObject
import works.nessie.ui.*

private val numberTypes = listOf("mobile", "local", "national", "toll-free")

/** Where adding a number has got to. It starts where the address says. */
private class PhoneFlow(query: Map<String, String>) {
    var country by mutableStateOf(query["country"].orEmpty())
    var application by mutableStateOf(query["application"].orEmpty())
    var step by mutableStateOf(query["step"] ?: "country")

    /** Payments begun for the numbers chosen. */
    var operations by mutableStateOf(query["operation"].orEmpty().split(',').filter(String::isNotEmpty))
    var business by mutableStateOf(query["business"])
    var type by mutableStateOf<String?>(null)
    var use by mutableStateOf<String?>(null)

    fun moveTo(chosen: String) {
        country = chosen
        application = ""
        operations = emptyList()
        type = null
        use = null
    }

    fun begin(id: String, status: String) {
        application = id
        operations = emptyList()
        step = resume(status)
    }

    companion object {
        /** Where an application picks up again. */
        fun resume(status: String): String = when (status) {
            "approved" -> "chooseNumber"
            "", "draft", "rejected" -> "requirements"
            else -> "review"
        }
    }
}

/** The numbers on offer in the country, read once per country. */
private class PhoneOffers {
    var answer by mutableStateOf<JSONObject?>(null)
        private set
    var unread by mutableStateOf(false)
        private set
    val numbers: List<JSONObject> get() = answer?.rows("numbers").orEmpty()

    suspend fun read(session: AdminSession, country: String) {
        answer = null
        unread = false
        if (country.isEmpty()) return
        try {
            answer = session.get(OrgPhones.BASE + "countries/" + segment(country) + "/numbers")
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            unread = true
        }
    }
}

/** What the wizard's steps share: its place, the application it stands on, and what can be had there. */
private class PhoneSetup(
    val desk: OrgPhoneDesk, val flow: PhoneFlow, val offers: PhoneOffers, val action: OrgAction,
) {
    val session: AdminSession get() = desk.session
    val application: JSONObject? get() =
        desk.application(flow.application)?.takeIf { it.text("country") == flow.country }
    val business: JSONObject? get() = application?.let { desk.business(it.text("businessId")) }
    val usable: List<JSONObject> get() =
        desk.businesses.filter { !it.optBoolean("archived") && it.text("name").isNotEmpty() }

    val choice: OrgPhoneChoice get() {
        val own = application?.text("numberType")
        if (flow.use != null || flow.step != "chooseNumber" || own == null) {
            return OrgPhoneChoice.of(offers.numbers, flow.use)
        }
        val fitting = OrgPhoneChoice.of(offers.numbers.filter { it.text("numberType") == own })
        return OrgPhoneChoice.of(offers.numbers, fitting.use)
    }
    val types: List<String> get() {
        val offered = choice.numbers.map { it.text("numberType") }
        return numberTypes.filter { it in offered }
    }
    val type: String? get() {
        val wished = flow.type ?: application?.text("numberType")
        return types.firstOrNull { it == wished } ?: types.firstOrNull()
    }

    val step: String get() {
        val held = application ?: return flow.step
        return when {
            flow.step == "chooseNumber" && held.text("status") != "approved" -> "review"
            flow.step == "verification" && !needsIdentity(held) -> "requirements"
            else -> flow.step
        }
    }

    val applicantId: String get() = flow.business ?: business?.id ?: usable.singleOrNull()?.id.orEmpty()

    /** The business whose application for this kind of number is already approved, when there is just one. */
    val approvedBusiness: String get() = desk.applications.filter { row ->
        row.text("country") == flow.country && row.text("status") == "approved" &&
            row.text("numberType") == type && usable.any { it.id == row.text("businessId") }
    }.singleOrNull()?.text("businessId").orEmpty()

    fun approval(businessId: String): JSONObject? = desk.applications.firstOrNull {
        it.text("country") == flow.country && it.text("numberType") == type &&
            it.text("businessId") == businessId && it.text("status") != "cancelled"
    }

    fun move(next: String) {
        // A refusal belongs to the step it was pressed on.
        action.reset()
        flow.step = next
    }

    /** Goes on with the business's application for this country, or begins one. null is a new business. */
    fun start(businessId: String?, numberType: String?) {
        if (numberType == null) return
        val existing = desk.applications.firstOrNull {
            it.text("country") == flow.country && it.text("numberType") == numberType &&
                it.text("status") != "cancelled" && belongs(it, businessId)
        }
        if (existing != null) {
            flow.begin(existing.id, existing.text("status"))
            return
        }
        val body = orgBody("country" to flow.country, "numberType" to numberType)
        if (businessId == null) body.put("newBusiness", true) else body.put("businessId", businessId)
        action.run("start", { OrgPhones.message(session, it) }) {
            val made = desk.act("applications", body)
            if (made.id.isNotEmpty()) flow.begin(made.id, made.text("state"))
        }
    }

    private fun belongs(row: JSONObject, businessId: String?): Boolean {
        val held = row.text("businessId")
        if (businessId != null) return held == businessId
        return row.text("status") == "draft" && desk.business(held)?.text("name")?.isEmpty() == true
    }
}

/** Adding a phone number: a country, the business that applies, its application, then the number itself. */
@Composable
internal fun OrgPhoneWizard(session: AdminSession) {
    val flow = remember { PhoneFlow(session.query) }
    // Pulling down would put the form away; the directory is read again every ten seconds.
    OrgScreen(session, session.adminText("sms.addNumber"), refreshes = false) {
        OrgPhoneAdmin(session) { desk ->
            OrgLoaded(session, OrgPhones.BASE + "countries", session.adminText("sms.loadFailed")) { answer, _ ->
                val action = rememberOrgAction()
                val offers = remember { PhoneOffers() }
                val setup = remember(desk, action) { PhoneSetup(desk, flow, offers, action) }
                WizardStep(setup, answer.rows("data").map { it.text("country") })
            }
        }
    }
}

@Composable
private fun WizardStep(setup: PhoneSetup, countries: List<String>) {
    val session = setup.session
    var attempt by remember { mutableIntStateOf(0) }
    LaunchedEffect(setup.flow.country, attempt) { setup.offers.read(session, setup.flow.country) }
    val step = setup.step
    val application = setup.application
    val business = setup.business
    if (step != "country" && step != "business" && setup.flow.country.isNotEmpty()) Heading(setup)
    OrgProblem(session, setup.action)
    when {
        step == "country" -> CountryStep(setup, countries) { attempt++ }
        step == "business" -> {
            val held = business?.let { if (it.text("name").isEmpty()) "new" else it.id } ?: setup.approvedBusiness
            OrgPhoneBusiness(session, setup.usable, held, setup.action.busy, back = {
                setup.move(application?.let { PhoneFlow.resume(it.text("status")) } ?: "country")
            }) { chosen ->
                setup.start(chosen.takeIf { it != "new" }, application?.text("numberType") ?: setup.type)
            }
        }
        application == null || business == null -> {
            OrgNote(session.adminText("sms.notFound"), NessieTone.Warning)
            OrgButton(session.adminText("sms.back")) { setup.move("country") }
        }
        step == "chooseNumber" -> NumberStep(setup, application, business)
        else -> key(application.id) {
            OrgPhoneSteps(setup.desk, application, business, step, setup::move, back = {
                setup.move(when {
                    step == "requirements" -> if (setup.usable.size > 1) "business" else "country"
                    step == "review" && needsIdentity(application) -> "verification"
                    else -> "requirements"
                })
            }, done = session::back)
        }
    }
}

@Composable
private fun Heading(setup: PhoneSetup) {
    val session = setup.session
    val name = setup.business?.text("name").orEmpty()
    NessieSection {
        NessieListRow(OrgPhones.country(session, setup.flow.country),
            subtitle = setup.application?.let { OrgPhones.rental(session, it.text("numberType")) },
            leading = NessieRowLeading.Icon(NessieIconName.Phone, NessieTone.Accent), isEmphasized = true)
        if (name.isNotEmpty()) NessieListRow(session.adminText("sms.applyingAs", "business" to name),
            accessory = NessieRowAccessory.Value(session.adminText("sms.change")),
            onClick = { setup.move("business") })
    }
}

@Composable
private fun CountryStep(setup: PhoneSetup, countries: List<String>, retry: () -> Unit) {
    val session = setup.session
    val flow = setup.flow
    val usable = setup.usable
    val applicantId = setup.applicantId
    val applicant = usable.firstOrNull { it.id == applicantId }
    OrgPhoneCountryRow(session, countries, flow.country, applicant) {
        flow.moveTo(it)
        setup.action.reset()
    }
    if (usable.isNotEmpty()) OrgBusinessSelect(session, usable, applicantId) { flow.business = it }
    when {
        flow.country.isEmpty() -> return
        setup.offers.unread -> NessieErrorState(session.adminText("sms.loadFailed"),
            layout = NessieStateLayout.Inline, onRetry = retry)
        setup.offers.answer == null -> NessieSpinner()
        else -> {
            Offerings(setup)
            val type = setup.type ?: return
            val undecided = usable.isNotEmpty() && applicant == null && applicantId != "new"
            OrgPhoneEligibility(session, flow.country, type, applicant, setup.approval(applicantId),
                busy = setup.action.busy || undecided) { setup.start(applicant?.id, type) }
        }
    }
}

/** What the numbers on offer can do, and of which kind they are. */
@Composable
private fun Offerings(setup: PhoneSetup) {
    val session = setup.session
    val choice = setup.choice
    val type = setup.type
    OrgPhoneUse(session, choice, setup.offers.numbers.any { it.isNull("voice") }) { setup.flow.use = it }
    if (choice.uses.size == 2 && "callsAndTexts" !in choice.uses) {
        OrgNote(session.adminText("sms.separateNumbers"))
    }
    if (setup.offers.answer?.optBoolean("incomplete") == true) {
        OrgNote(session.adminText("sms.inventoryIncomplete"), NessieTone.Warning)
    } else if (choice.uses.isEmpty()) {
        NessieEmptyState(session.adminText("sms.noInventory"), icon = NessieIconName.Phone)
    }
    if (type == null) return
    val matching = choice.numbers.filter { it.text("numberType") == type }
    OrgSelect(session.adminText("sms.numberType"), type,
        setup.types.map { NessieOption(it, OrgPhones.rental(session, it)) }) { setup.flow.type = it }
    if (setup.step == "country" && matching.isNotEmpty()) {
        val shown = matching.take(3)
        NessieSection(title = session.adminText("sms.previewNumbers"), footer = session.adminText("sms.numberPreview",
            "shown" to shown.size, "found" to matching.size)) {
            for (row in shown) key(row.text("number")) {
                NessieListRow(row.text("number"), leading = NessieRowLeading.Icon(NessieIconName.Phone))
            }
        }
    }
}

@Composable
private fun NumberStep(setup: PhoneSetup, application: JSONObject, business: JSONObject) {
    val session = setup.session
    val flow = setup.flow
    val type = setup.type
    val paying = flow.operations.isNotEmpty() || isPaying(setup.desk, application)
    if (!paying && !setup.offers.unread && setup.offers.answer == null) {
        NessieSpinner()
        return
    }
    if (!paying && type != null && type != application.text("numberType")) {
        // Another kind of number needs an application of its own.
        Offerings(setup)
        OrgPhoneEligibility(session, flow.country, type, business, setup.approval(business.id),
            busy = setup.action.busy) { setup.start(business.id, type) }
        OrgButton(session.adminText("sms.back")) { setup.move("country") }
        return
    }
    if (!paying && type != null) Offerings(setup)
    // One place in the page whether or not a payment is running, so a purchase under way keeps its state.
    key(application.id) {
        OrgPhonePurchase(setup.desk, application, business,
            requestedUse = if (paying || type == null) null else setup.choice.use,
            operations = flow.operations, onOperations = { flow.operations = it }) { setup.move("country") }
    }
}

private fun isPaying(desk: OrgPhoneDesk, application: JSONObject): Boolean = desk.numbers.any {
    val operation = it.obj("operation")
    it.text("applicationId") == application.id && operation.text("kind") == "acquire" &&
        operation.text("state") !in setOf("cancelled", "succeeded", "failed")
}
