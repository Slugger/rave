package se.sensnology.rave.core

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import se.sensnology.rave.core.PushPolicy.Plan

class PushPolicyTest {
    private val now = 1_800_000_000_000L
    private val day = 24L * 60 * 60 * 1000

    @Test
    fun recognisesRefErrors() {
        assertTrue(PushPolicy.isRefError("invalid_ref"))
        assertTrue(PushPolicy.isRefError("relay answered 404 unknown_ref"))
        assertTrue(PushPolicy.isRefError("Request failed: unknown_ref (400)"))
        assertFalse(PushPolicy.isRefError(null))
        assertFalse(PushPolicy.isRefError("rate_limited"))
        assertFalse(PushPolicy.isRefError("my_invalid_refs"))
    }

    @Test
    fun nothingWhilePushIsOff() {
        assertEquals(Plan.NONE, PushPolicy.onReady(false, true, 0L, now, listed = false))
    }

    @Test
    fun aDeviceTheServerNoLongerListsGetsANewToken() {
        assertEquals(Plan.NEW_TOKEN, PushPolicy.onReady(true, false, now - day, now, listed = false))
    }

    @Test
    fun registersAgainWhenPendingOrDue() {
        assertEquals(Plan.REGISTER, PushPolicy.onReady(true, true, now - day, now, listed = true))
        assertEquals(Plan.REGISTER, PushPolicy.onReady(true, false, 0L, now, listed = null))
        assertEquals(Plan.REGISTER, PushPolicy.onReady(true, false, now - 30 * day, now, listed = true))
        assertEquals(Plan.REGISTER, PushPolicy.onReady(true, false, now + day, now, listed = null)) // clock went back
    }

    @Test
    fun nothingWhenRecentAndListed() {
        assertEquals(Plan.NONE, PushPolicy.onReady(true, false, now - 29 * day, now, listed = true))
        assertEquals(Plan.NONE, PushPolicy.onReady(true, false, now - day, now, listed = null))
    }

    @Test
    fun aRefErrorIsRetriedOnceWithANewToken() {
        assertEquals(Plan.NEW_TOKEN, PushPolicy.afterFailure("invalid_ref", attemptHadNewToken = false))
        assertEquals(Plan.NONE, PushPolicy.afterFailure("invalid_ref", attemptHadNewToken = true))
        assertEquals(Plan.NONE, PushPolicy.afterFailure("Not signed in", attemptHadNewToken = false))
        assertEquals(Plan.NONE, PushPolicy.afterFailure(null, attemptHadNewToken = false))
    }

    @Test
    fun readsTheDeviceList() {
        val listed = """{"devices":[{"id":"a1","service":"fcm.googleapis.com","created_at":1,"current":false},
            {"id":"b2","service":"app","created_at":2,"current":true,"name":"Phone","platform":"android"}]}"""
        assertEquals(true, PushPolicy.deviceListed(listed))
        val other = """{"devices":[{"id":"b2","service":"app","created_at":2,"current":false,"name":"Tablet"}]}"""
        assertEquals(false, PushPolicy.deviceListed(other))
        assertEquals(false, PushPolicy.deviceListed("""{"devices":[]}"""))
        // A browser subscription marked current is not this app device.
        assertEquals(false, PushPolicy.deviceListed("""{"devices":[{"service":"fcm.googleapis.com","current":true}]}"""))
        assertNull(PushPolicy.deviceListed("<html>sign in</html>"))
        assertNull(PushPolicy.deviceListed("""{"error":"unauthorized"}"""))
    }

    @Test
    fun recognisesTheSignOutRequest() {
        val o = Origin("https", "mail.example.com", 443)
        assertTrue(SignOut.isSignOut("POST", "https://mail.example.com/api/auth/logout", o))
        assertFalse(SignOut.isSignOut("GET", "https://mail.example.com/api/auth/logout", o))
        assertFalse(SignOut.isSignOut("POST", "https://evil.example/api/auth/logout", o))
        assertFalse(SignOut.isSignOut("POST", "https://mail.example.com/api/auth/logout/x", o))
        assertFalse(SignOut.isSignOut("POST", "https://mail.example.com/api/push/native", o))
    }

    @Test
    fun offersNotificationsOnceAfterSignIn() {
        assertTrue(PushPolicy.offerAfterSignIn(pushEnabled = false, offered = false))
        assertFalse(PushPolicy.offerAfterSignIn(pushEnabled = false, offered = true))
        assertFalse(PushPolicy.offerAfterSignIn(pushEnabled = true, offered = false))
    }
}
