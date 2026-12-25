package works.nessie.chat

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Test

class ShakeCounterTest {
    private val rest = 9.8f

    /** How many shakes [turns] throws from side to side make, [gap] milliseconds apart. */
    private fun shakes(turns: Int, force: Float, gap: Long): Int {
        val counter = ShakeCounter()
        return (0 until turns).count { turn ->
            counter.sample(if (turn % 2 == 0) force else -force, 0f, rest, 1_000 + turn * gap)
        }
    }

    @Test fun throwingItBackAndForthIsOneShake() {
        assertEquals(1, shakes(turns = 8, force = 20f, gap = 120))
        assertEquals(0, shakes(turns = 7, force = 20f, gap = 120))
    }

    @Test fun walkingAndSlowTurnsAreNone() {
        assertEquals(0, shakes(turns = 40, force = 11f, gap = 120))
        assertEquals(0, shakes(turns = 40, force = 20f, gap = 3_500))
    }

    @Test fun aLongPushOneWayIsNone() {
        val counter = ShakeCounter()
        repeat(50) { assertFalse(counter.sample(25f, 0f, rest, 1_000L + it * 20)) }
    }
}
