package works.nessie.chat

/** Which models do a step's work, and what they must agree on (`WorkflowModels.ts`). */
internal class AutoPlanScenarios(
    private val lines: AutoLines, private val starters: AutoPlanStarters, private val plan: AutoValue,
    /** Earlier steps whose model family this one can be kept away from. */
    private val upstream: List<AutoValue>, private val save: (AutoValue) -> Unit,
) {
    private val scenarios: List<AutoValue> = plan["scenarios"].items

    private fun write(scenarios: List<AutoValue>) = save(plan.setting("scenarios", scenarios))

    private fun edit(index: Int, key: String, value: Any) =
        write(scenarios.mapIndexed { at, scenario -> if (at == index) scenario.setting(key, value) else scenario })

    private fun rail(key: String, value: Any) =
        save(plan.setting("guardRails", plan["guardRails"].setting(key, value)))

    fun all(): Unit = with(lines) {
        val title = adminText("workflows.v2.scenarios")
        if (plan.isNull) return@with button("create-models", title) { save(starters.scenarios()) }
        heading("models", title)
        scenarios.forEachIndexed { index, scenario -> scenarioFields(scenario, index) }
        button("add-scenario", "+ " + adminText("workflows.v2.scenario")) {
            val fresh = autoObject(
                "id" to Auto.uuid(), "name" to adminText("workflows.v2.scenario"), "match" to "",
                "participants" to listOf(AutoPlanStarters.participant("inherit")))
            // The last one stays last: it is what happens when no other matches.
            write(scenarios.dropLast(1) + fresh + scenarios.takeLast(1))
        }
        policy()
    }

    private fun scenarioFields(scenario: AutoValue, index: Int): Unit = with(lines) {
        val prefix = "scenario-" + scenario.id
        val name = scenario["name"].text
        field(prefix, (index + 1).toString() + " · " + adminText("workflows.stepName"), name) {
            edit(index, "name", it)
        }
        if (!scenario["isDefault"].yes) {
            field("$prefix-match", adminText("workflows.editorV2.jmes"), scenario["match"].text, verbatim = true) {
                edit(index, "match", it)
            }
            button("$prefix-up", "↑ " + adminText("workflows.v2.priority"), disabled = index == 0) {
                val next = scenarios.toMutableList()
                next.add(index - 1, next.removeAt(index))
                write(next)
            }
            button("$prefix-remove", starters.kindWord("remove") + " · " + name, danger = true) {
                write(scenarios.filterIndexed { at, _ -> at != index })
            }
        }
        val participants = scenario["participants"].items
        participants.forEachIndexed { place, participant ->
            participantFields(participant, "$prefix-$place", participants.size == 1) { change ->
                edit(index, "participants", participants.mapIndexedNotNull { at, held ->
                    if (at == place) change else held
                })
            }
        }
        button("$prefix-add", "+ " + adminText("workflows.v2.model")) {
            edit(index, "participants", participants + AutoPlanStarters.participant(""))
        }
    }

    /** One participant: its model, and those to try when that one cannot answer. Null takes it away. */
    private fun participantFields(
        participant: AutoValue, id: String, last: Boolean, change: (AutoValue?) -> Unit,
    ): Unit = with(lines) {
        val fallbacks = participant["fallbacks"].items
        val model = adminText("workflows.v2.model")
        val fallback = adminText("workflows.v2.fallback")
        entry(participant, "$id-0", model) { change(it) }
        fallbacks.forEachIndexed { index, held ->
            val key = id + "-" + (index + 1)
            entry(held, key, fallback) { next ->
                change(participant.setting("fallbacks", fallbacks.mapIndexed { at, other ->
                    if (at == index) next else other
                }))
            }
            button("$key-remove", starters.kindWord("remove") + " · " + fallback, danger = true) {
                change(participant.setting("fallbacks", fallbacks.filterIndexed { at, _ -> at != index }))
            }
        }
        button("$id-fallback", "+ $fallback") {
            change(participant.setting("fallbacks", fallbacks + autoObject("model" to "", "effort" to "inherit")))
        }
        if (!last) {
            button("$id-remove", starters.kindWord("remove") + " · " + model, danger = true) { change(null) }
        }
    }

    private fun entry(entry: AutoValue, id: String, label: String, change: (AutoValue) -> Unit): Unit = with(lines) {
        field(id, label, entry["model"].text, verbatim = true) { change(entry.setting("model", it)) }
        select("$id-effort", adminText("workflows.v2.effort"), entry["effort"].text,
            EFFORTS.map { it to starters.kindWord(it) }) { change(entry.setting("effort", it)) }
    }

    private fun policy(): Unit = with(lines) {
        val rails = plan["guardRails"]
        val distinct = rails["requireDistinctModels"].yes
        val family = adminText("workflows.v2.family")
        val away = rails["crossFamilyAgainstStepIds"].strings
        wholeNumber("model-quorum", adminText("workflows.v2.quorum"), plan["quorum"]) {
            save(plan.setting("quorum", it ?: 0))
        }
        wholeNumber("model-min", adminText("workflows.v2.minimum"), rails["minParticipants"]) {
            rail("minParticipants", it ?: 0)
        }
        toggle("model-distinct", adminText("workflows.v2.distinct"), distinct) {
            rail("requireDistinctModels", !distinct)
        }
        for (step in upstream) {
            val on = step.id in away
            toggle("family-" + step.id, step["title"].text, on, family) {
                rail("crossFamilyAgainstStepIds", Auto.toggled(away, step.id, !on))
            }
        }
        select("model-policy", family, rails["mode"].text, listOf(
            "warn" to adminText("workflows.v2.warn"), "block" to adminText("workflows.v2.block"))) {
            rail("mode", it)
        }
    }

    private companion object {
        val EFFORTS = listOf("inherit", "minimal", "low", "medium", "high", "xhigh", "max")
    }
}
