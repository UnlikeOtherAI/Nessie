package works.nessie.chat

import org.junit.Assert.assertEquals
import org.junit.Test
import works.nessie.ui.NessieTone

class StageToneTest {
    @Test fun sharedCrmStagesKeepTheirMeaningWhateverTheirCase() {
        assertEquals(NessieTone.Info, lifecycleStageTone("lead"))
        assertEquals(NessieTone.Success, lifecycleStageTone("Customer"))
        assertEquals(NessieTone.Neutral, lifecycleStageTone("former"))
    }

    /** The values are what the web's `seedHash` gives for the same keys. */
    @Test fun aTeamsOwnStageTakesTheWebsHashedTone() {
        assertEquals(NessieTone.Success, lifecycleStageTone("qualified"))
        assertEquals(NessieTone.Warning, lifecycleStageTone("negotiation"))
        assertEquals(NessieTone.Accent, lifecycleStageTone("won"))
        assertEquals(NessieTone.Info, lifecycleStageTone("Zákazník"))
    }
}
