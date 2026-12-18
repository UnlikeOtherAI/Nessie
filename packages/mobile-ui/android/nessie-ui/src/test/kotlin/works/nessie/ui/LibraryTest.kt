package works.nessie.ui

import androidx.compose.ui.graphics.Color
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** The same cases as `tests/library.test.ts` and the Swift tests, so the three halves agree. */
class LibraryTest {
    @Test
    fun readsCssColours() {
        assertEquals(Color(31, 111, 235), NessieColor.css("#1f6feb"))
        assertEquals(Color.White, NessieColor.css("#fff"))
        assertEquals(Color(0, 0, 0, 128), NessieColor.css("#00000080"))
        assertEquals(Color(11 / 255f, 23 / 255f, 42 / 255f, 0.45f), NessieColor.css("rgba(11, 23, 42, 0.45)"))
        assertEquals(Color(11, 23, 42), NessieColor.css(" rgb(11,23,42) "))
        assertNull(NessieColor.css("tomato"))
        assertNull(NessieColor.css("#12"))
        assertNull(NessieColor.css("rgb(1, 2)"))
    }

    @Test
    fun theSurfaceDecidesTheScheme() {
        assertEquals(false, NessieColor.isDarkSurface("#ffffff"))
        assertEquals(true, NessieColor.isDarkSurface("#0b1120"))
        assertEquals(true, NessieColor.isDarkSurface("#232646"))
        assertNull(NessieColor.isDarkSurface("nonsense"))
    }

    @Test
    fun hostColoursReplaceRolesAndSwitchTheScheme() {
        val base = NessieThemes.light.content
        val palette = base.applying(
            mapOf(
                NessieColorRole.Surface to "#0b1120",
                NessieColorRole.Accent to "#ff0000",
                NessieColorRole.Ink to "nonsense",
            ),
        )
        assertTrue(palette.isDark)
        assertEquals(Color(255, 0, 0), palette.accent)
        assertEquals(Color(255, 0, 0), palette[NessieColorRole.Accent])
        assertEquals(base.ink, palette.ink)
        assertFalse(base.isDark)
        assertEquals(base.border, palette.border)
    }

    @Test
    fun everyRoleCanBeReplaced() {
        val marker = Color(1, 2, 3)
        for (role in NessieColorRole.entries) {
            assertEquals(marker, NessieThemes.dark.bar.replacing(role, marker)[role])
        }
    }

    @Test
    fun thePageStringTakesBothNumbers() {
        assertEquals("Page 2 of 7", NessieStrings().page(2, 7))
        assertEquals("Strana 3 z 9", NessieStrings(pageOf = "Strana %1\$d z %2\$d").page(3, 9))
        assertEquals("99+", NessieStrings().overflow(99))
    }

    @Test
    fun aMonthIsLaidOutInWholeWeeks() {
        // December 2026 starts on a Tuesday.
        val monday = nessieMonthGrid(2026, 11, 1)
        assertEquals(5, monday.size)
        assertEquals(listOf(null, 1, 2, 3, 4, 5, 6), monday[0])
        assertEquals(listOf(28, 29, 30, 31, null, null, null), monday[4])
        assertEquals(listOf(null, null, 1, 2, 3, 4, 5), nessieMonthGrid(2026, 11, 0)[0])
        // February 2026 starts on a Sunday and has exactly four weeks.
        assertEquals(4, nessieMonthGrid(2026, 1, 0).size)
        assertEquals(5, nessieMonthGrid(2026, 1, 1).size)
    }

    @Test
    fun avatarsFallBackToInitialsAndAColourChosenFromTheName() {
        assertEquals("AN", nessieAvatarInitials("Ana Novak"))
        assertEquals("B", nessieAvatarInitials("billing"))
        assertEquals("ČŘ", nessieAvatarInitials("Čeněk Řezáč"))
        assertEquals("AM", nessieAvatarInitials("Ana-Maria de la Cruz"))
        assertEquals("", nessieAvatarInitials("  "))
        // Every half sums the same Unicode scalars, so these hold on all three.
        assertEquals(NessieTone.Accent, nessieAvatarTone("Ana Novak"))
        assertEquals(NessieTone.Info, nessieAvatarTone("Ben Okoro"))
        assertEquals(NessieTone.Success, nessieAvatarTone("Čeněk Řezáč"))
        assertEquals(NessieTone.Danger, nessieAvatarTone("Billing agent"))
    }

    @Test
    fun everyIconHasAGlyphOfItsOwnName() {
        assertTrue(NessieIconName.entries.size > 100)
        assertEquals(NessieIconName.entries.size, NessieIconName.entries.map { it.name }.toSet().size)
        assertTrue(NessieIconName.entries.all { it.glyph > 0 })
    }
}
