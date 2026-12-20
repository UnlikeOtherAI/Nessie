package works.nessie.chat

import org.junit.Assert.*
import org.junit.Test

class NewsletterMetricsTest {
    @Test fun usesDeliveriesForEngagementAndSendsForBounces() {
        val metrics = NewsletterMetrics(100, 20, 40, 20, 8)
        assertEquals(80, metrics.delivered)
        assertEquals(0.5, metrics.rate("opened"), 0.0001)
        assertEquals(0.25, metrics.rate("clicked"), 0.0001)
        assertEquals(0.2, metrics.rate("bounced"), 0.0001)
        assertEquals(0.1, metrics.rate("unsubscribed"), 0.0001)
    }

    @Test fun comparesCampaignsWithoutWeightingByAudienceOrCountingUndeliveredMail() {
        val one = NewsletterMetrics(100, 0, 60, 0, 0)
        val two = NewsletterMetrics(10, 0, 4, 0, 0)
        val none = NewsletterMetrics(12, 12, 0, 0, 0)
        val baseline = listOf(one, two, none).averageRate("opened")
        assertEquals(0.5, baseline, 0.0001)
        assertEquals("above", one.comparison("opened", baseline))
        assertEquals("below", two.comparison("opened", baseline))
        assertEquals("typical", one.comparison("clicked", 0.0))
        assertEquals(0.0, listOf(none).averageRate("opened"), 0.0001)
    }
}
