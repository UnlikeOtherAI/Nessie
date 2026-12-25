package works.nessie.chat

import androidx.compose.runtime.*
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import org.json.JSONArray
import org.json.JSONObject
import works.nessie.ui.*

private class FamilyHelperOffer(val key: String, val recruit: JSONObject) {
    val access: List<JSONObject> get() = recruit.rows("access")
}

/** Everything the person may allow, except using the web, which a parent switches on later. */
private fun startsAllowed(offer: JSONObject): Boolean =
    offer.optBoolean("canGrant") && offer.text("access") != "browser"

/** Who a helper is meant for: the age when it names one. */
private fun PageSession.familyAudience(recruit: JSONObject): String {
    val age = recruit.opt("minimumAge") as? Number
    if (age != null) return famHome("helpers.store.fromAge", "age" to age.toInt())
    return famHome(
        when (recruit.text("offeredTo")) {
            "adults" -> "helpers.store.forAdults"
            "supervised" -> "helpers.store.forChildren"
            else -> "helpers.store.forEveryone"
        })
}

/**
 * Add a helper: the ones Nessie provides that this family has not added yet, from the same shelf
 * and hire the work Agent Store uses (`/api/v1/agents/recruits`).
 */
@Composable
internal fun FamilyHelperShelf(session: PageSession, recruits: List<JSONObject>, added: (String) -> Unit) {
    val scope = rememberCoroutineScope()
    var adding by remember { mutableStateOf<String?>(null) }
    var confirming by remember { mutableStateOf<FamilyHelperOffer?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    val keys = setOf("digit", "lingo", "atom", "sage", "coach", "basil", "tick", "clip", "atlas")
    val shelf = recruits.filter {
        it.text("key") in keys && it.text("hiredAgentId").isEmpty() && !it.optBoolean("hireAccessRequired")
    }.map { FamilyHelperOffer(it.text("key"), it) }

    fun nameOf(offer: FamilyHelperOffer) = session.famHome("shell.helpers.${offer.key}")

    fun add(offer: FamilyHelperOffer) {
        if (adding != null) return
        adding = offer.key
        error = null
        // What the list showed as allowed from the start, and nothing else.
        val access = offer.access.filter(::startsAllowed).map { it.text("access") }
        val body = JSONObject()
        if (access.isNotEmpty()) body.put("access", JSONArray(access))
        val name = nameOf(offer)
        scope.launch {
            try {
                val result = session.post("/api/v1/agents/recruits/${segment(offer.key)}/hire", body)
                added(session.famHome("helpers.store.added", "name" to result.text("name").ifEmpty { name }))
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (failure: Exception) {
                val taken = (failure as? PageFailure)?.detail?.text("code") == "RECRUIT_NAME_TAKEN"
                error = session.famHome(
                    if (taken) "helpers.store.nameTaken" else "helpers.store.addFailed", "name" to name)
            }
            adding = null
            confirming = null
        }
    }

    error?.let { FamilyRefusalLine(it) }
    if (shelf.isEmpty()) {
        NessieEmptyState(session.famHome("helpers.store.allAdded"), icon = NessieIconName.Bot)
    }
    FamilyCardGrid(shelf) { offer ->
        val name = nameOf(offer)
        key(offer.key) {
            NessieSection(footer = session.familyAudience(offer.recruit)) {
                NessieListRow(
                    name, subtitle = session.famHome("helpers.helper.${offer.key}.job"),
                    leading = NessieRowLeading.Avatar(name, familyHelperArt(offer.key), NessieIconName.Bot))
                NessiePageMargin { NessieText(session.famHome("helpers.helper.${offer.key}.about")) }
                if (!offer.recruit.optBoolean("available")) {
                    NessiePageMargin { NessieNotice(session.famHome("helpers.store.notReady")) }
                } else if (offer.recruit.optBoolean("canHire")) {
                    NessiePageMargin {
                        NessieButton(
                            session.famHome(
                                if (adding == offer.key) "helpers.store.adding" else "helpers.store.add"),
                            onClick = { if (offer.access.isEmpty()) add(offer) else confirming = offer },
                            variant = NessieButtonVariant.Primary, fullWidth = true,
                            isLoading = adding == offer.key, enabled = adding == null,
                        )
                    }
                }
            }
        }
    }

    // What the helper will be able to do, before the press that allows it.
    val offer = confirming
    NessieSheet(
        offer?.let { session.famHome("helpers.access.title", "name" to nameOf(it)) }.orEmpty(),
        isPresented = offer != null,
        onClose = { if (adding == null) confirming = null },
        confirm = offer?.let { chosen ->
            NessieSheetAction(
                session.famHome("helpers.access.confirm", "name" to nameOf(chosen)),
                enabled = adding == null, isLoading = adding == chosen.key,
            ) { add(chosen) }
        },
    ) {
        if (offer != null) {
            NessieSection(title = session.famHome("helpers.access.willBeAble", "name" to nameOf(offer))) {
                offer.access.forEach { item ->
                    val note = when {
                        !item.optBoolean("canGrant") -> session.famHome("helpers.access.parentLater")
                        !startsAllowed(item) -> session.famHome("helpers.access.offToStart")
                        else -> null
                    }
                    NessieListRow(
                        session.familyHelperAccessLabel(item.text("access")), subtitle = note, titleLines = 3)
                }
            }
            if (offer.access.any { !it.optBoolean("canGrant") }) {
                NessiePageMargin {
                    NessieText(
                        session.famHome("helpers.access.addWithoutRest", "name" to nameOf(offer)),
                        role = NessieTextRole.Footnote, color = NessieColorRole.InkMuted)
                }
            }
        }
    }
}
