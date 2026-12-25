package works.nessie.chat

import org.junit.Assert.assertEquals
import org.junit.Test

class TableCellFormatTest {
    @Test
    fun aUnitComesOffEitherEndAndTheSignStays() {
        assertEquals("-12", tableStripUnit("-£12", "£"))
        assertEquals("12", tableStripUnit("£12", "£"))
        assertEquals("12", tableStripUnit("12 kg", "kg"))
        assertEquals("12", tableStripUnit("12", null))
    }
}
