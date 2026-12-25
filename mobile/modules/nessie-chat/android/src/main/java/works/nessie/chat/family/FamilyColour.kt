package works.nessie.chat

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import org.json.JSONObject
import works.nessie.ui.*

private val familyRotation = listOf("blue", "pink", "green", "sun")

/**
 * A person's colour (`personColours`, admin/src/components/features/team-calendar/days.ts): the one
 * they chose, or else blue, pink, green and sun in turn, skipping chosen ones while any are left.
 * The calendar gives them in the order of user ids, lists with the reader first, and the family's
 * people screens in the roster's order, as the web does.
 */
internal object FamilyColour {
    /** Pairs of a key and the colour chosen, empty for none. The turn follows the order given. */
    fun inTurn(people: List<Pair<String, String>>): Map<String, String> {
        val taken = people.map { it.second }.toSet()
        val turn = familyRotation.filter { it !in taken }.ifEmpty { familyRotation }
        var next = 0
        return people.associate { (key, chosen) -> key to chosen.ifEmpty { turn[next++ % turn.size] } }
    }

    /** The calendar's: a person has the same colour on every device (`familyPeopleOf`). */
    fun byId(roster: List<JSONObject>): Map<String, String> =
        inTurn(roster.map { it.text("userId") to it.text("colour") }.sortedBy { it.first })

    /**
     * Parents', People's and Home's: the roster's order, with the colour each chose from
     * `GET /api/v1/tasks/assignees` (`useFamilyMembers`). Keyed by [rosterKey].
     */
    fun ofRoster(rows: List<JSONObject>, assignees: List<JSONObject>): Map<String, String> {
        val chosen = assignees.associate { it.id to it.text("colour") }
        return inTurn(rows.map { rosterKey(it) to chosen[it.text("userId")].orEmpty() })
    }

    /** One roster row's stable key: the sign-in provider's subject, the local id otherwise. */
    fun rosterKey(row: JSONObject): String =
        row.text("uoaSub").ifEmpty { row.text("userId").ifEmpty { row.text("email") } }

    /** A person's own colour in the design system; null is nobody's in particular, the whole family's. */
    fun person(colour: String?): NessiePersonTone? =
        NessiePersonTone.entries.firstOrNull { it.name.equals(colour, ignoreCase = true) }
}

/**
 * A dot for each person, one under another; null is the whole family's. With no colours it only
 * keeps the room, so rows with and without a person line up. The name always stands beside it, so
 * the dots say nothing to a screen reader.
 */
@Composable
internal fun FamilyColourDots(colours: List<String?>, modifier: Modifier = Modifier) {
    Column(
        modifier.widthIn(min = NessieSize.dot), verticalArrangement = Arrangement.spacedBy(NessieSpace.s4),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        colours.take(4).forEach { NessieDot(tone = NessieTone.Neutral, person = FamilyColour.person(it)) }
    }
}

/** A row that names a person, with their colour beside it. [row] takes the width that is left. */
@Composable
internal fun FamilyColourMarked(
    colours: List<String?>, modifier: Modifier = Modifier, row: @Composable () -> Unit,
) {
    Row(modifier, verticalAlignment = Alignment.CenterVertically) {
        FamilyColourDots(colours, Modifier.padding(start = NessieSpace.s8))
        Box(Modifier.weight(1f)) { row() }
    }
}
