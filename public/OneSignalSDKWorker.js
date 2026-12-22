/* VilaSento Smart Retargeting — OneSignal service worker bridge.
 * This is the OFFICIAL OneSignal web-push worker pattern: the app's own
 * worker file importScripts the OneSignal SDK worker. Registered ONLY when
 * the active provider is "onesignal" (mutual exclusion enforced client-side).
 */
importScripts("https://cdn.onesignal.com/sdks/web/v16/OneSignalSDK.sw.js");
