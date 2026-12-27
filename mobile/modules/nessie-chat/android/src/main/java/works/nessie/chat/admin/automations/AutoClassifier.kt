package works.nessie.chat

import works.nessie.ui.NessieTone
import kotlin.math.roundToInt

/** A change to a step's settings. A null value takes the setting away. */
internal typealias AutoPatch = Map<String, Any?>

internal fun AutoValue.patched(patch: AutoPatch): AutoValue =
    patch.entries.fold(this) { config, (name, value) -> config.setting(name, value) }

/**
 * A classifier step: one typed question whose answer picks the path (`workflow-classifier.ts`, `classifier.ts`). It
 * reads a setting somebody is still typing, so it reads structure and never validity.
 */
internal object AutoClassifier {
    val KINDS = listOf("choice", "yes_no", "score")
    const val LABEL = 64
    const val DESCRIPTION = 1000

    /** One that [stops] ends its path: the card draws no connector for it. */
    class Outcome(val id: String, val name: String, val stops: Boolean)

    fun kind(config: AutoValue): String = config["kind"].text.takeIf { it in KINDS } ?: "choice"

    fun stops(config: AutoValue): List<String> = config["stopOutcomes"].strings

    private fun named(list: AutoValue): List<Pair<String, String>> = list.items.filter { it.id.isNotEmpty() }.map {
        it.id to it["label"].text.trim().ifEmpty { it.id }
    }

    /** Every outcome in the order the card lists them, under the name it is shown by. */
    fun outcomes(session: AdminSession, config: AutoValue): List<Outcome> {
        val stops = stops(config)
        val found = when (config["kind"].text) {
            "yes_no" -> listOf("yes" to session.adminText("workflows.classify.yes"),
                "no" to session.adminText("workflows.classify.no"))
            "score" -> named(config["bands"])
            "choice" -> named(config["options"]) +
                if (unsure(config)) listOf("unsure" to session.adminText("workflows.classify.unsure")) else emptyList()
            else -> emptyList()
        }
        return found.map { (id, name) -> Outcome(id, name, id in stops) }
    }

    private fun unsure(config: AutoValue): Boolean = (config["minimumConfidence"].number ?: 0.0) > 0

    /** The outcomes by their ids alone, as the canvas counts them. */
    fun ids(config: AutoValue): List<String> = when (config["kind"].text) {
        "yes_no" -> listOf("yes", "no")
        "score" -> named(config["bands"]).map { it.first }
        "choice" -> named(config["options"]).map { it.first } + if (unsure(config)) listOf("unsure") else emptyList()
        else -> emptyList()
    }

    /** The outcomes a path leaves by. */
    fun ports(config: AutoValue): List<String> = ids(config).filter { it !in stops(config) }

    // MARK: Starting points

    fun numbered(session: AdminSession, kind: String, index: Int): String =
        if (kind == "band") session.adminText("workflows.classify.presetBand", "index" to index)
        else session.adminText("workflows.classify.presetOption", "index" to index)

    fun nextName(rows: List<AutoValue>, numbered: (Int) -> String): String {
        val names = rows.map { it["label"].text.trim() }.toSet()
        var index = rows.size + 1
        var name = numbered(index)
        while (index <= rows.size + names.size && name.trim() in names) name = numbered(++index)
        return name
    }

    fun band(from: Int, id: String, name: String): AutoValue = autoObject("from" to from, "id" to id, "label" to name)

    /** Insertion index and start of a new range, splitting the last one with room for an integer start. */
    fun bandInsertion(starts: List<Int>): Pair<Int, Int> {
        var end = 100
        for (index in starts.indices.reversed()) {
            val start = starts[index]
            if (end - start > 1) return index + 1 to (start + end + 1) / 2
            end = start
        }
        return 0 to 0
    }

    fun preset(session: AdminSession, kind: String): AutoValue = when (kind) {
        "yes_no" -> autoObject("kind" to kind, "stopOutcomes" to listOf("no"))
        "score" -> autoObject(
            "kind" to kind,
            "bands" to listOf(
                band(0, "band-1", session.adminText("workflows.classify.presetBandLow")),
                band(50, "band-2", session.adminText("workflows.classify.presetBandHigh"))),
            "levels" to listOf(session.adminText("workflows.classify.presetLevelLow"),
                session.adminText("workflows.classify.presetLevelHigh")))
        else -> autoObject("kind" to kind, "options" to listOf(1, 2).map {
            autoObject("id" to "option-$it", "label" to numbered(session, "option", it))
        })
    }

    fun switched(session: AdminSession, kind: String): AutoPatch = listOf(
        "bands", "levels", "minimumConfidence", "noMeans", "options", "stopOutcomes", "threshold", "yesMeans",
    ).associateWith { null } + preset(session, kind).fields

    /** The first id not taken: an outcome keeps its id through renames. */
    fun next(taken: List<String>, prefix: String): String =
        generateSequence(1) { it + 1 }.map { "$prefix-$it" }.first { it !in taken }

    fun stopping(config: AutoValue, id: String, stops: Boolean): List<String>? =
        (stops(config).filter { it != id } + if (stops) listOf(id) else emptyList()).ifEmpty { null }

    fun whole(value: AutoValue, fallback: Int): Int = value.number?.roundToInt() ?: fallback

    // MARK: What would be refused

    fun problems(config: AutoValue): List<String> = buildList {
        val kind = kind(config)
        if (config["instructions"].text.isBlank()) add("instructions")
        val bands = config["bands"].items
        val named = if (kind == "choice") config["options"].items else if (kind == "score") bands else emptyList()
        val labels = named.map { it["label"].text.trim() }
        if ("" in labels) add("outcomeNames")
        val filled = labels.filter { it.isNotEmpty() }
        if (kind == "choice" && filled.distinct().size != filled.size) add("duplicateNames")
        if (kind == "score") {
            if (config["levels"].items.any { it.text.isBlank() }) add("levels")
            val starts = bands.map { whole(it["from"], 0) }
            if ((starts.firstOrNull() ?: 0) != 0 || starts.zipWithNext().any { it.first >= it.second }) add("bandOrder")
        }
        if (ports(config).isEmpty() && ids(config).isNotEmpty()) add("pathOut")
    }

    fun problem(session: AdminSession, name: String): String =
        AutoLines(session).word(Auto.adminKey("workflows.classify.problem." + name), name)

    fun kindWord(session: AdminSession, kind: String): String =
        AutoLines(session).word(Auto.adminKey("workflows.classify.kind." + kind), kind)
}

// MARK: Its settings

/** [projected]: a step of a version 2 workflow, which names what it reads elsewhere. */
internal fun AutoLines.classifierFields(config: AutoValue, projected: Boolean = false, patch: (AutoPatch) -> Unit) {
    val kind = AutoClassifier.kind(config)
    field("instructions", adminText("workflows.classify.question"), config["instructions"].text, area = true,
        placeholder = adminText("workflows.classify.questionPlaceholder")) { patch(mapOf("instructions" to it)) }
    select("answer-type", adminText("workflows.classify.answerType"), kind,
        AutoClassifier.KINDS.map { it to AutoClassifier.kindWord(session, it) }) {
        patch(AutoClassifier.switched(session, it))
    }
    notice("kind-help", word(Auto.adminKey("workflows.classify.kindHelp." + kind), kind))
    if (!projected) {
        field("source", adminText("workflows.classify.source"), config["source"].text, verbatim = true,
            detail = adminText("workflows.classify.sourceHelp")) { patch(mapOf("source" to it)) }
    }
    when (kind) {
        "yes_no" -> yesNoFields(config, patch)
        "score" -> scoreFields(config, patch)
        else -> choiceFields(config, patch)
    }
    val all = AutoClassifier.ids(config).size
    val open = AutoClassifier.ports(config).size
    row("paths", adminCount("workflows.classify.pathsSummary", open),
        if (open < all) adminCount("workflows.classify.stopsSummary", all - open) else null)
    for (name in AutoClassifier.problems(config)) {
        notice("problem-$name", AutoClassifier.problem(session, name), NessieTone.Warning)
    }
}

private fun AutoLines.percent(id: String, label: String, value: Int, range: IntRange, change: (Int) -> Unit) =
    select(id, label, value.toString(), range.map { it.toString() to "$it%" }) { change(it.toIntOrNull() ?: value) }

/** What follows an outcome: a path of its own, or nothing. */
private fun AutoLines.thenField(config: AutoValue, id: String, name: String, patch: (AutoPatch) -> Unit) = select(
    "then-$id", adminText("workflows.classify.thenFor", "outcome" to name),
    if (id in AutoClassifier.stops(config)) "stop" else "continue", listOf(
        "continue" to adminText("workflows.classify.thenContinue"),
        "stop" to adminText("workflows.classify.thenStop"))) {
    patch(mapOf("stopOutcomes" to AutoClassifier.stopping(config, id, it == "stop")))
}

private fun edited(list: List<AutoValue>, index: Int, key: String, value: Any): List<AutoValue> =
    list.mapIndexed { at, item -> if (at == index) item.setting(key, value) else item }

private fun without(list: List<AutoValue>, index: Int): List<AutoValue> = list.filterIndexed { at, _ -> at != index }

private fun AutoLines.choiceFields(config: AutoValue, patch: (AutoPatch) -> Unit) {
    val options = config["options"].items
    options.forEachIndexed { index, option ->
        val id = option.id
        val name = option["label"].text.ifEmpty { (index + 1).toString() }
        field("option-$id", adminText("workflows.classify.outcomeName", "index" to index + 1), option["label"].text,
            limit = AutoClassifier.LABEL) { patch(mapOf("options" to edited(options, index, "label", it))) }
        field("when-$id", adminText("workflows.classify.outcomeWhen", "outcome" to name),
            option["description"].text, placeholder = adminText("workflows.classify.outcomeWhenPlaceholder"),
            limit = AutoClassifier.DESCRIPTION) {
            patch(mapOf("options" to edited(options, index, "description", it)))
        }
        thenField(config, id, name, patch)
        button("delete-$id", adminText("workflows.classify.removeOutcome", "outcome" to name), danger = true,
            disabled = options.size <= 2) {
            patch(mapOf("options" to without(options, index),
                "stopOutcomes" to AutoClassifier.stopping(config, id, false)))
        }
    }
    button("add-choice", adminText("workflows.classify.addOutcome"), disabled = options.size >= 16) {
        patch(mapOf("options" to options + autoObject(
            "description" to "", "id" to AutoClassifier.next(options.map { it.id }, "option"),
            "label" to AutoClassifier.nextName(options) { AutoClassifier.numbered(session, "option", it) })))
    }
    val sure = AutoClassifier.whole(config["minimumConfidence"], 0)
    percent("confidence", adminText("workflows.classify.minimumConfidence"), sure, 0..100) { value ->
        val change = mapOf<String, Any?>("minimumConfidence" to value)
        patch(if (value > 0) change else {
            change + ("stopOutcomes" to AutoClassifier.stopping(config, "unsure", false))
        })
    }
    notice("confidence-help", adminText("workflows.classify.minimumConfidenceHelp"))
    if (sure > 0) thenField(config, "unsure", adminText("workflows.classify.unsure"), patch)
}

private fun AutoLines.yesNoFields(config: AutoValue, patch: (AutoPatch) -> Unit) {
    percent("threshold", adminText("workflows.classify.threshold"),
        AutoClassifier.whole(config["threshold"], 50), 1..99) { patch(mapOf("threshold" to it)) }
    notice("threshold-help", adminText("workflows.classify.thresholdHelp"))
    field("yesMeans", adminText("workflows.classify.yesMeans"), config["yesMeans"].text,
        placeholder = adminText("workflows.classify.yesMeansPlaceholder"),
        limit = AutoClassifier.DESCRIPTION) { patch(mapOf("yesMeans" to it)) }
    field("noMeans", adminText("workflows.classify.noMeans"), config["noMeans"].text,
        placeholder = adminText("workflows.classify.noMeansPlaceholder"),
        limit = AutoClassifier.DESCRIPTION) { patch(mapOf("noMeans" to it)) }
    thenField(config, "yes", adminText("workflows.classify.yes"), patch)
    thenField(config, "no", adminText("workflows.classify.no"), patch)
}

private fun AutoLines.scoreFields(config: AutoValue, patch: (AutoPatch) -> Unit) {
    val levels = config["levels"].items
    notice("levels", adminText("workflows.classify.levelsHelp"))
    levels.forEachIndexed { index, level ->
        // The count is part of the id: a removed level must not leave its text in the next one's field.
        field("level-${levels.size}-$index", adminText("workflows.classify.levelName", "index" to index + 1),
            level.text) { text ->
            patch(mapOf("levels" to levels.mapIndexed { at, held -> if (at == index) AutoValue(text) else held }))
        }
        button("delete-level-$index", adminText("workflows.classify.removeLevel", "index" to index + 1),
            danger = true, disabled = levels.size <= 2) { patch(mapOf("levels" to without(levels, index))) }
    }
    button("add-level", adminText("workflows.classify.addLevel"), disabled = levels.size >= 10) {
        patch(mapOf("levels" to levels + AutoValue("")))
    }
    notice("bands", adminText("workflows.classify.bandsHelp"))
    bandFields(config, patch)
}

private fun AutoLines.bandFields(config: AutoValue, patch: (AutoPatch) -> Unit) {
    val bands = config["bands"].items
    bands.forEachIndexed { index, band ->
        val id = band.id
        val from = AutoClassifier.whole(band["from"], 0)
        val name = band["label"].text.ifEmpty { (index + 1).toString() }
        field("band-$id", adminText("workflows.classify.bandName", "index" to index + 1), band["label"].text,
            limit = AutoClassifier.LABEL) { patch(mapOf("bands" to edited(bands, index, "label", it))) }
        if (index > 0) {
            percent("from-$id", adminText("workflows.classify.bandFromFor", "outcome" to name), from, 0..99) {
                patch(mapOf("bands" to edited(bands, index, "from", it)))
            }
        }
        val until = bands.getOrNull(index + 1)?.let { AutoClassifier.whole(it["from"], 0) } ?: 100
        row("until-$id", adminText("workflows.classify.bandFrom") + " " + from,
            adminText("workflows.classify.bandUpTo", "value" to until))
        thenField(config, id, name, patch)
        button("delete-$id", adminText("workflows.classify.removeOutcome", "outcome" to name), danger = true,
            disabled = bands.size <= 1) {
            // The scale starts at 0, whichever range is first.
            patch(mapOf("bands" to edited(without(bands, index), 0, "from", 0),
                "stopOutcomes" to AutoClassifier.stopping(config, id, false)))
        }
    }
    button("add-band", adminText("workflows.classify.addBand"), disabled = bands.size >= 8) {
        val (index, from) = AutoClassifier.bandInsertion(bands.map { AutoClassifier.whole(it["from"], 0) })
        val fresh = AutoClassifier.band(from, AutoClassifier.next(bands.map { it.id }, "band"),
            AutoClassifier.nextName(bands) { AutoClassifier.numbered(session, "band", it) })
        patch(mapOf("bands" to bands.toMutableList().apply { add(index, fresh) }))
    }
}
