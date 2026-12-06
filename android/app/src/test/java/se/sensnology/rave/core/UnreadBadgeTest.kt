package se.sensnology.rave.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import se.sensnology.rave.core.UnreadBadge.Action

class UnreadBadgeTest {
    @Test
    fun countsChangeTheMailNotification() {
        // 0 removes the notification (the badge goes), shown or not.
        assertEquals(Action.Cancel, UnreadBadge.plan(0, showing = true, current = 3))
        assertEquals(Action.Cancel, UnreadBadge.plan(0, showing = false, current = 0))
        // A new count renumbers the one showing.
        assertEquals(Action.Renumber(2), UnreadBadge.plan(2, showing = true, current = 3))
        // Nothing showing: no new notification just for a badge.
        assertEquals(Action.None, UnreadBadge.plan(5, showing = false, current = 0))
        // The same count, or none known: nothing.
        assertEquals(Action.None, UnreadBadge.plan(3, showing = true, current = 3))
        assertEquals(Action.None, UnreadBadge.plan(null, showing = true, current = 3))
        assertEquals(Action.None, UnreadBadge.plan(-1, showing = true, current = 3))
    }

    @Test
    fun countsAreSane() {
        assertEquals(4, UnreadBadge.sane(4))
        assertEquals(4, UnreadBadge.sane(4L))
        assertEquals(4, UnreadBadge.sane(4.0))
        assertEquals(0, UnreadBadge.sane(0))
        assertNull(UnreadBadge.sane(-1))
        assertNull(UnreadBadge.sane(4.5))
        assertNull(UnreadBadge.sane("4"))
        assertNull(UnreadBadge.sane(null))
        assertNull(UnreadBadge.sane(Long.MAX_VALUE))
    }

    @Test
    fun badgeTipOnlyWhereTheSettingIsOffByDefault() {
        listOf("OnePlus", "OPPO", "realme", " oneplus ").forEach { assertTrue(it, UnreadBadge.needsBadgeSettingTip(it)) }
        listOf("Google", "samsung", "Xiaomi", "", null).forEach { assertFalse("$it", UnreadBadge.needsBadgeSettingTip(it)) }
    }

    @Test
    fun payloadsCarryTheCount() {
        val mail = PushPayload.parse("""{"title":"Ann – Hi","body":"Inbox","tag":"rav-INBOX","hash":"#/mail/INBOX/1","unread":7}""")!!
        assertEquals(7, mail.unread)
        assertFalse(mail.isBadge)
        val badge = PushPayload.parse("""{"title":"","body":"","tag":"rav-badge","hash":"#/mail/INBOX","kind":"badge","unread":0}""")!!
        assertTrue(badge.isBadge)
        assertEquals(0, badge.unread)
        // Older servers send none; nonsense is ignored.
        assertNull(PushPayload.parse("""{"title":"x","body":"","tag":"t","hash":""}""")!!.unread)
        assertNull(PushPayload.parse("""{"title":"x","body":"","tag":"t","hash":"","unread":"3"}""")!!.unread)
    }

    @Test
    fun pageSendsTheCount() {
        assertEquals(PageMessage.Unread(12), BridgeProtocol.parse("""{"type":"unread","count":12}"""))
        assertEquals(PageMessage.Unread(0), BridgeProtocol.parse("""{"type":"unread","count":0}"""))
        assertNull(BridgeProtocol.parse("""{"type":"unread"}"""))
        assertNull(BridgeProtocol.parse("""{"type":"unread","count":-2}"""))
        assertNull(BridgeProtocol.parse("""{"type":"unread","count":"12"}"""))
    }
}
