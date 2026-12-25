package works.nessie.chat

import org.json.JSONObject

private const val FAMILY_FIRST_RUN = "person.firstRun"
private const val FAMILY_SETTINGS = "/api/v1/workflows/settings/scoped"
internal val familySetupCanWait = setOf("email", "helpers", "people")

/**
 * The family's first run (`admin/src/family/setup/steps.ts`). Which steps a person gets depends
 * only on who they are in the family; which they have passed is their own setting.
 */
internal data class FamilySetupState(
    val userId: String,
    val teamName: String,
    val supervised: Boolean,
    /** The person who made the family: the organisation's owner. */
    val madeTheFamily: Boolean,
    /** The steps passed, each `done` or `later`. */
    val passed: Map<String, String>,
) {
    val steps: List<String> get() = familySetupSteps(supervised, madeTheFamily)

    /** The first step neither finished nor put off; setup reopened on purpose starts again. */
    val next: String get() = steps.firstOrNull { it !in passed } ?: "welcome"

    fun after(step: String): String? = steps.getOrNull(steps.indexOf(step).takeIf { it >= 0 }?.plus(1) ?: -1)

    fun before(step: String): String? = steps.getOrNull(steps.indexOf(step) - 1)
}

/** "Step 2 of 4": Done is not a step to count, and one counted step shows no count. */
internal fun PageSession.familySetupCount(state: FamilySetupState, step: String): String? {
    val counted = state.steps.filter { it != "done" }
    val index = counted.indexOf(step)
    if (index < 0 || counted.size < 2) return null
    return famHouse("setup.count", "number" to index + 1, "total" to counted.size)
}

internal fun familySetupPath(step: String): String = "${FamilyPaths.SETUP}/$step"

internal suspend fun PageSession.familySetupState(): FamilySetupState {
    val me = projObj("/api/auth/me")
    val rows = projObj("$FAMILY_SETTINGS?keys=$FAMILY_FIRST_RUN&scope=user").rows("settings")
    val stored = rows.firstOrNull { it.text("key") == FAMILY_FIRST_RUN }?.obj("value")?.obj("steps") ?: JSONObject()
    return FamilySetupState(
        userId = me.obj("user").id,
        teamName = route.teams.firstOrNull { it.id == route.team }?.directoryName.orEmpty(),
        supervised = me.obj("context").optBoolean("supervised"),
        madeTheFamily = familyMadeTheFamily(me),
        passed = familyAllSetupSteps.filter { stored.text(it).isNotEmpty() }.associateWith { stored.text(it) },
    )
}

internal suspend fun PageSession.familyRecordSetup(passed: Map<String, String>) {
    val steps = JSONObject()
    passed.forEach { (step, state) -> steps.put(step, state) }
    exchange(
        "$FAMILY_SETTINGS/$FAMILY_FIRST_RUN", "PUT",
        JSONObject().put("value", JSONObject().put("steps", steps)).put("scope", "user").put("locked", false),
    )
}
