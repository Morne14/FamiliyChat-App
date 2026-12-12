package com.family.chat

import android.content.Intent
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.WritableMap
import com.facebook.react.modules.core.DeviceEventManagerModule

// Reads content shared INTO the app from Android's share sheet (ACTION_SEND /
// ACTION_SEND_MULTIPLE) and exposes it to JS.
//
// MainActivity uses launchMode="singleTask", so a share while the app is already
// running arrives via onNewIntent() rather than a fresh cold start. MainActivity
// forwards that straight to this module's live instance (held in `instance`) so
// it can emit immediately; `getPendingShare()` covers the cold-start / resumed-
// from-background case, where JS just asks for whatever the current Activity
// intent holds.
class ShareIntentModule(reactContext: ReactApplicationContext) :
  ReactContextBaseJavaModule(reactContext) {

  init {
    instance = this
  }

  override fun getName(): String = "ShareIntentModule"

  private fun intentToMap(intent: Intent?): WritableMap? {
    if (intent == null) return null
    val action = intent.action
    if (action != Intent.ACTION_SEND && action != Intent.ACTION_SEND_MULTIPLE) return null

    val text = intent.getStringExtra(Intent.EXTRA_TEXT)
    val uris = Arguments.createArray()
    if (action == Intent.ACTION_SEND) {
      val uri = intent.getParcelableExtra<android.net.Uri>(Intent.EXTRA_STREAM)
      if (uri != null) uris.pushString(uri.toString())
    } else {
      val list = intent.getParcelableArrayListExtra<android.net.Uri>(Intent.EXTRA_STREAM)
      list?.forEach { uris.pushString(it.toString()) }
    }

    // Nothing usable in this intent (e.g. a stray re-delivery with no payload)
    if (text == null && uris.size() == 0) return null

    val map = Arguments.createMap()
    map.putString("action", action)
    map.putString("type", intent.type)
    if (text != null) map.putString("text", text)
    map.putArray("uris", uris)
    return map
  }

  // Cold start, or resumed from background: whatever Intent the Activity currently holds.
  @ReactMethod
  fun getPendingShare(promise: Promise) {
    promise.resolve(intentToMap(currentActivity?.intent))
  }

  // Called by JS once a share has been consumed, so resuming the app later
  // (or the next getPendingShare() call) doesn't re-process the same intent.
  @ReactMethod
  fun clearShare() {
    currentActivity?.intent?.action = null
  }

  fun emitLiveShare(intent: Intent) {
    val map = intentToMap(intent) ?: return
    reactApplicationContext
      .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
      .emit("onShareIntent", map)
  }

  companion object {
    @Volatile
    var instance: ShareIntentModule? = null
  }
}
