package works.nessie.chat

import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*

/** The apps keep no answers from the family website, so the three that help run a home. */
private val familySetupSuggested = listOf("basil", "tick", "clip")

/** The first helpers, for the parent who made the family. */
@Composable
internal fun FamilySetupHelpers(session: PageSession) {
    fun word(key: String) = session.famHouse("setup.helpers.$key")
    var version by remember { mutableIntStateOf(0) }
    val read = familyUncachedRead("${session.route.owner}:family-setup-helpers", version) {
        session.projObj("/api/v1/agents/recruits").rows("recruits")
    }
    FamilyPlanNote(word("ledeNoAnswers"))
    val recruits = read.value
    when {
        recruits == null && read.failed -> NessieErrorState(word("loadFailed"), onRetry = { version++ })
        recruits == null -> NessieSkeleton(variant = NessieSkeletonVariant.List)
        else -> {
            val offers = familySetupSuggested.mapNotNull { key ->
                recruits.firstOrNull { it.text("key") == key && !it.optBoolean("hireAccessRequired") }
            }
            if (offers.isEmpty()) NessiePageMargin { NessieNotice(word("none")) }
            else FamilyCardGrid(offers) { offer ->
                key(offer.text("key")) { FamilySetupHelper(session, offer) { version++ } }
            }
        }
    }
    FamilyPlanNote(word("more"))
}

/** One suggested helper, what it will be able to do, and Add. Using the web starts switched off. */
@Composable
private fun FamilySetupHelper(session: PageSession, recruit: JSONObject, added: () -> Unit) {
    fun word(key: String, vararg values: Pair<String, Any?>) = session.famHouse("setup.helpers.$key", *values)
    val actions = rememberActions()
    // What the parent has switched, over what each switch starts as.
    var chosen by remember { mutableStateOf(mapOf<String, Boolean>()) }
    var problem by remember { mutableStateOf<String?>(null) }
    val helperKey = recruit.text("key")
    val name = session.famHome("shell.helpers.$helperKey")
    val access = recruit.rows("access")
    val hired = recruit.text("hiredAgentId").isNotEmpty()

    fun allowed(offer: JSONObject): Boolean =
        offer.optBoolean("canGrant") && (chosen[offer.text("access")] ?: (offer.text("access") != "browser"))

    fun add() {
        val granted = access.filter(::allowed).map { it.text("access") }
        val body = JSONObject()
        if (granted.isNotEmpty()) body.put("access", JSONArray(granted))
        problem = null
        actions.submitRecovering("family-hire", { failure ->
            val taken = (failure as? PageFailure)?.detail?.text("code") == "RECRUIT_NAME_TAKEN"
            word(if (taken) "nameTaken" else "addFailed", "name" to name)
        }) {
            session.post("/api/v1/agents/recruits/${segment(helperKey)}/hire", body)
            added()
        }
    }

    val age = recruit.opt("minimumAge") as? Number
    val audience = when {
        age != null -> session.famHome("helpers.store.fromAge", "age" to age.toInt())
        recruit.text("offeredTo") == "adults" -> session.famHome("helpers.store.forAdults")
        recruit.text("offeredTo") == "supervised" -> session.famHome("helpers.store.forChildren")
        else -> session.famHome("helpers.store.forEveryone")
    }
    NessieSection(footer = audience) {
        NessieListRow(
            name, subtitle = session.famHome("helpers.helper.$helperKey.job"),
            leading = NessieRowLeading.Avatar(name, familyHelperArt(helperKey), NessieIconName.Bot),
        )
        FamilyPlanNote(session.famHome("helpers.helper.$helperKey.about"))
        // Once added, the switches are the helper's own, and each saves as it is pressed.
        if (hired) FamilyHelperAccess(session, recruit.text("hiredAgentId"), name)
        else if (access.isNotEmpty()) {
            FamilyPlanNote(word("willBeAble", "name" to name))
            access.forEach { offer ->
                val label = session.familyHelperAccessLabel(offer.text("access"))
                if (offer.optBoolean("canGrant")) {
                    NessieSwitchRow(label, allowed(offer), { chosen = chosen + (offer.text("access") to it) })
                } else {
                    NessieListRow(label, titleLines = 3)
                }
            }
            if (access.any { it.text("access") == "browser" }) {
                FamilyPlanNote(word("browserLater", "name" to name))
            }
        }
        actions.error?.let { FamilyRefusalLine(it) }
        when {
            hired -> NessiePageMargin { NessieNotice(word("added", "name" to name), tone = NessieTone.Success) }
            !recruit.optBoolean("available") -> NessiePageMargin { NessieNotice(word("notReady")) }
            recruit.optBoolean("canHire") -> NessiePageMargin {
                NessieButton(
                    word(if (actions.busy != null) "adding" else "add"), ::add, fullWidth = true,
                    enabled = actions.busy == null,
                    modifier = Modifier.semantics { contentDescription = word("addNamed", "name" to name) },
                )
            }
        }
    }
}
