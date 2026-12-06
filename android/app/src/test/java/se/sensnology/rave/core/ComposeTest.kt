package se.sensnology.rave.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ComposeTest {
    @Test
    fun parsesRfc6068() {
        val p = Mailto.parse("mailto:a@example.com,b@example.com?cc=c@example.com&subject=Hej%20d%C3%A5&body=Rad%201%0D%0ARad+2&bcc=d@example.com")!!
        assertEquals(listOf("a@example.com", "b@example.com"), p.to)
        assertEquals(listOf("c@example.com"), p.cc)
        assertEquals(listOf("d@example.com"), p.bcc)
        assertEquals("Hej då", p.subject)
        assertEquals("Rad 1\r\nRad+2", p.body) // '+' is literal in mailto
    }

    @Test
    fun parsesToInTheQueryAndEncodedAddresses() {
        val p = Mailto.parse("MAILTO:?to=a%40example.com&To=b@example.com&in-reply-to=%3Cx%3E")!!
        assertEquals(listOf("a@example.com", "b@example.com"), p.to)
        assertNull(p.subject)
        assertNull(Mailto.parse("https://example.com"))
    }

    @Test
    fun keepsMalformedEscapes() {
        assertEquals("100% sure", Mailto.parse("mailto:?subject=100%25%20sure")!!.subject)
        assertEquals("50%", Mailto.parse("mailto:?subject=50%")!!.subject)
        assertEquals("%zz", Mailto.percentDecode("%zz"))
    }

    @Test
    fun mergesMailtoWithExtras() {
        val req = ComposeMerge.merge(
            IntentParts(
                mailtoUri = "mailto:a@example.com?subject=From%20link&body=Link%20body",
                extraTo = listOf("A@example.com", "b@example.com"),
                extraCc = listOf("c@example.com"),
                extraSubject = "From extras",
                extraText = null,
            ),
        )
        assertEquals(listOf("a@example.com", "b@example.com"), req.to) // case-insensitive duplicate dropped
        assertEquals(listOf("c@example.com"), req.cc)
        assertEquals("From extras", req.subject)
        assertEquals("Link body", req.body)
    }

    @Test
    fun textBeatsHtmlAndSubjectsAreOneLine() {
        val req = ComposeMerge.merge(
            IntentParts(extraSubject = "Line 1\r\nLine 2", extraText = "plain", extraHtmlAsText = "html"),
        )
        assertEquals("Line 1 Line 2", req.subject)
        assertEquals("plain", req.body)
        assertEquals("html", ComposeMerge.merge(IntentParts(extraHtmlAsText = "html")).body)
    }

    @Test
    fun capsRecipientsAndText() {
        val many = (1..150).map { "u$it@example.com" }
        val req = ComposeMerge.merge(IntentParts(extraTo = many + listOf("x".repeat(400)), extraText = "a".repeat(200_000)))
        assertEquals(ComposeMerge.MAX_RECIPIENTS, req.to.size)
        assertEquals(ComposeMerge.MAX_BODY, req.body!!.length)
        assertTrue(ComposeMerge.merge(IntentParts()).isEmpty())
    }

    @Test
    fun guardsSharedUris() {
        val pkg = "se.sensnology.rave"
        assertNull(AttachmentGuard.checkUri("content", "com.android.providers.media.documents", pkg))
        assertEquals(AttachmentGuard.Rejection.SCHEME, AttachmentGuard.checkUri("file", "", pkg))
        assertEquals(AttachmentGuard.Rejection.SCHEME, AttachmentGuard.checkUri("FILE", null, pkg))
        assertEquals(AttachmentGuard.Rejection.SCHEME, AttachmentGuard.checkUri("https", "example.com", pkg))
        assertEquals(AttachmentGuard.Rejection.OWN_PROVIDER, AttachmentGuard.checkUri("content", "se.sensnology.rave", pkg))
        assertEquals(AttachmentGuard.Rejection.OWN_PROVIDER, AttachmentGuard.checkUri("content", "se.sensnology.rave.firebaseinitprovider", pkg))
        assertNull(AttachmentGuard.checkUri("content", "se.sensnology.ravex", pkg))
    }

    @Test
    fun guardsSizesAndCounts() {
        val mb = 1024L * 1024
        assertNull(AttachmentGuard.checkSize(0, 0, 25 * mb))
        assertEquals(AttachmentGuard.Rejection.SIZE, AttachmentGuard.checkSize(0, 0, 25 * mb + 1))
        assertEquals(AttachmentGuard.Rejection.SIZE, AttachmentGuard.checkSize(2, 40 * mb, 11 * mb))
        assertEquals(AttachmentGuard.Rejection.COUNT, AttachmentGuard.checkSize(10, 0, 1))
        assertEquals("report.pdf", AttachmentGuard.safeName("../../etc/report.pdf"))
        assertEquals("file", AttachmentGuard.safeName("..."))
        assertEquals("a.txt", AttachmentGuard.safeName("a\u0000.txt"))
        assertEquals("image/png", AttachmentGuard.safeType("IMAGE/PNG"))
        assertEquals("application/octet-stream", AttachmentGuard.safeType("text/html\r\nX: y"))
    }
}
