package se.sensnology.rave.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import se.sensnology.rave.core.Capture.Kind

class CaptureTest {
    @Test
    fun kindsFollowTheAcceptTypes() {
        assertEquals(listOf(Kind.IMAGE), Capture.kinds(arrayOf("image/*")))
        assertEquals(listOf(Kind.VIDEO), Capture.kinds(arrayOf("video/*")))
        assertEquals(listOf(Kind.IMAGE, Kind.VIDEO), Capture.kinds(arrayOf("image/*,video/*")))
        assertEquals(listOf(Kind.IMAGE, Kind.VIDEO), Capture.kinds(arrayOf("image/png", " video/mp4")))
        assertEquals(listOf(Kind.IMAGE, Kind.VIDEO), Capture.kinds(null))
        assertEquals(listOf(Kind.IMAGE, Kind.VIDEO), Capture.kinds(arrayOf("")))
        assertEquals(listOf(Kind.IMAGE, Kind.VIDEO), Capture.kinds(arrayOf("*/*")))
        assertEquals(listOf(Kind.IMAGE), Capture.kinds(arrayOf(".jpg")))
        assertEquals(listOf(Kind.AUDIO), Capture.kinds(arrayOf("audio/*")))
        assertEquals(emptyList<Kind>(), Capture.kinds(arrayOf("application/pdf")))
        assertEquals(emptyList<Kind>(), Capture.kinds(arrayOf("text/plain,.csv")))
    }

    @Test
    fun captureOpensTheCameraAtOnce() {
        assertEquals(Kind.IMAGE, Capture.direct(true, listOf(Kind.IMAGE, Kind.VIDEO)))
        assertEquals(Kind.VIDEO, Capture.direct(true, listOf(Kind.VIDEO)))
        assertNull(Capture.direct(false, listOf(Kind.IMAGE)))
        assertNull(Capture.direct(true, emptyList()))
        assertEquals("VID_20261210_101502.mp4", Capture.fileName(Kind.VIDEO, "20261210_101502"))
    }
}
