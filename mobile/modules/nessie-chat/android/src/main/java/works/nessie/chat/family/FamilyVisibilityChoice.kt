package works.nessie.chat

import androidx.compose.runtime.*
import org.json.JSONObject
import works.nessie.ui.*

private const val VISIBILITY_KEY = "calendar.teamVisibility"
private val VISIBILITY_CHOICES = listOf("guests", "everything", "busy", "nothing")

/** Null while the person has chosen nothing; a stored value this build does not know shows nothing shared. */
private suspend fun PageSession.familyVisibility(): Pair<String, Boolean> {
    val stored = projObj("/api/v1/workflows/settings/scoped?keys=$VISIBILITY_KEY&scope=user")
        .rows("settings").firstOrNull { it.text("key") == VISIBILITY_KEY }?.opt("value")
    return when {
        stored == null || stored == JSONObject.NULL -> "busy" to false
        stored is String && stored in VISIBILITY_CHOICES -> stored to true
        else -> "nothing" to true
    }
}

/**
 * What the family sees of this person's calendar (`calendar.teamVisibility`, their own setting).
 * Setup words it its own way and says what most families choose until the person has.
 */
@Composable
internal fun FamilyVisibilityChoice(session: PageSession, changed: () -> Unit = {}, setup: Boolean = false) {
    val actions = rememberActions()
    val read = readPage("family-visibility", actions.version) { session.familyVisibility() }
    var chosen by remember { mutableStateOf<String?>(null) }
    val value = chosen ?: read.value?.first ?: return
    val suggest = setup && chosen == null && read.value?.second == false
    fun word(key: String) =
        if (setup) session.famHouse("setup.sharing.$key") else session.fam("calendar.sharing.$key")
    val failure = word("saveFailed")
    NessieSection(title = word("title")) {
        if (suggest) FamilyPlanNote(session.famHouse("setup.sharing.suggested"))
        VISIBILITY_CHOICES.forEach { choice ->
            NessieChoiceRow(
                word(choice), value == choice,
                onClick = {
                    if (value != choice && actions.busy == null) actions.submit("family-visibility", failure) {
                        chosen = choice
                        try {
                            session.exchange(
                                "/api/v1/workflows/settings/scoped/$VISIBILITY_KEY", "PUT",
                                JSONObject().put("locked", false).put("scope", "user").put("value", choice))
                        } catch (error: Exception) {
                            chosen = value
                            throw error
                        }
                        changed()
                    }
                },
                detail = word("${choice}Help"),
            )
        }
        actions.error?.let { NessieErrorState(it, layout = NessieStateLayout.Inline) }
    }
}
