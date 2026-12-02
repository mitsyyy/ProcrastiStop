const {
  withAndroidManifest,
  withAppBuildGradle,
  withDangerousMod,
  withMainActivity,
  withMainApplication,
} = require('expo/config-plugins');
const { addImports } = require('@expo/config-plugins/build/android/codeMod');
const { mergeContents } = require('@expo/config-plugins/build/utils/generateCode');
const fs = require('fs');
const path = require('path');

const REQUIRED_ANDROID_PERMISSIONS = [
  'android.permission.POST_NOTIFICATIONS',
  'android.permission.SCHEDULE_EXACT_ALARM',
  'android.permission.USE_EXACT_ALARM',
  'android.permission.USE_FULL_SCREEN_INTENT',
  'android.permission.SYSTEM_ALERT_WINDOW',
  'android.permission.PACKAGE_USAGE_STATS',
  'android.permission.FOREGROUND_SERVICE',
  'android.permission.FOREGROUND_SERVICE_SPECIAL_USE',
  'android.permission.WAKE_LOCK',
  'android.permission.VIBRATE',
  'android.permission.RECEIVE_BOOT_COMPLETED',
];

const RECEIVER_NAME = '.FocusAlarmNotificationsService';
const SWIPE_KILL_RECEIVER_NAME = '.SwipeKillAlarmReceiver';
const FOREGROUND_SERVICE_NAME = '.FocusSessionForegroundService';

function buildKotlinServiceSource(packageName, scheme) {
  return `package ${packageName}

import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.provider.Settings
import android.util.Log
import expo.modules.notifications.notifications.model.Notification
import expo.modules.notifications.notifications.model.NotificationBehaviorRecord
import expo.modules.notifications.service.NotificationsService
import expo.modules.notifications.service.delegates.ExpoPresentationDelegate
import expo.modules.notifications.service.interfaces.PresentationDelegate

/**
 * High-priority extension of Expo's NotificationsService that intercepts auto-start focus alarms
 * and launches the full-screen AI Camera Gate Activity DIRECTLY without posting a status-bar or
 * heads-up banner notification ("Time to focus: ... Your ... alarm is ringing").
 */
class FocusAlarmNotificationsService : NotificationsService() {
  override fun getPresentationDelegate(context: Context): PresentationDelegate =
    FocusAlarmPresentationDelegate(context)
}

class FocusAlarmPresentationDelegate(context: Context) : ExpoPresentationDelegate(context) {

  private fun isAutoStartAlarm(notification: Notification): Boolean {
    val data = notification.notificationRequest.content.body
    return data?.optBoolean("fullScreenAlarm", false) == true ||
      data?.optString("kind", "") == "auto_start"
  }

  private fun buildAlarmGateIntent(notification: Notification): Intent {
    val data = notification.notificationRequest.content.body
    val taskId = data?.optString("taskId", "") ?: ""
    val alarmToken = "\${notification.notificationRequest.identifier}_\${System.currentTimeMillis()}"
    val deepLinkUri = Uri.Builder()
      .scheme("${scheme}")
      .authority("focus")
      .appendPath("checkpoint")
      .appendQueryParameter("mode", "gate")
      .appendQueryParameter("alarm", "1")
      .appendQueryParameter("alarmToken", alarmToken)
      .apply {
        if (taskId.isNotEmpty()) appendQueryParameter("taskId", taskId)
      }
      .build()

    return Intent(Intent.ACTION_VIEW, deepLinkUri).apply {
      setPackage(context.packageName)
      putExtra(FocusExitLockController.EXTRA_ALARM_TASK_ID, taskId)
      putExtra(FocusExitLockController.EXTRA_ALARM_TOKEN, alarmToken)
      addFlags(
        Intent.FLAG_ACTIVITY_NEW_TASK or
          Intent.FLAG_ACTIVITY_CLEAR_TOP or
          Intent.FLAG_ACTIVITY_SINGLE_TOP or
          Intent.FLAG_ACTIVITY_REORDER_TO_FRONT
      )
    }
  }

  private fun wakeScreenBriefly() {
    val powerManager = context.getSystemService(Context.POWER_SERVICE) as? PowerManager ?: return
    try {
      @Suppress("DEPRECATION")
      val wakeLock = powerManager.newWakeLock(
        PowerManager.SCREEN_BRIGHT_WAKE_LOCK or PowerManager.ACQUIRE_CAUSES_WAKEUP,
        "\${context.packageName}:FocusAlarmWakeLock"
      )
      wakeLock.acquire(8_000L)
    } catch (wakeErr: Exception) {
      Log.w("FocusAlarmService", "Screen wake lock skipped: \${wakeErr.message}")
    }
  }

  override fun presentNotification(
    notification: Notification,
    behavior: NotificationBehaviorRecord?
  ) {
    if (!isAutoStartAlarm(notification)) {
      super.presentNotification(notification, behavior)
      return
    }

    // Never interrupt or post alarm banners while a focus session is already running
    if (FocusSessionForegroundService.isSessionRunning) {
      return
    }

    val data = notification.notificationRequest.content.body
    val taskId = data?.optString("taskId", "") ?: ""
    if (taskId.isNotEmpty() && FocusExitLockController.isTaskSkippedUntilFuture(context, taskId)) {
      return
    }

    // Launch AI Camera Gate Activity directly with ZERO status-bar or heads-up banner notification
    val launchIntent = buildAlarmGateIntent(notification)
    wakeScreenBriefly()

    Handler(Looper.getMainLooper()).post {
      try {
        context.startActivity(launchIntent)
      } catch (launchErr: Exception) {
        Log.w(
          "FocusAlarmService",
          "Direct alarm Activity launch blocked by OS; using ephemeral fullScreenIntent: \${launchErr.message}"
        )
        // Fallback only when OS blocks direct background startActivity (e.g. overlay not granted)
        super.presentNotification(notification, behavior)
        Handler(Looper.getMainLooper()).postDelayed({
          try {
            val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as? android.app.NotificationManager
            nm?.cancel(notification.notificationRequest.identifier, 0)
          } catch (_: Exception) {
          }
        }, 1200L)
      }
    }
  }

  override suspend fun createNotification(
    notification: Notification,
    notificationBehavior: NotificationBehaviorRecord?
  ): android.app.Notification {
    val built = super.createNotification(notification, notificationBehavior)
    val data = notification.notificationRequest.content.body
    val kind = data?.optString("kind", "") ?: ""

    // Feature 2 Guardrail: For 5-min pre-session notifications, verify unskippable buffer at
    // delivery time (deadline - now <= sessionDurationMs + 1h) and omit Snooze if unskippable.
    if (kind == "pre_session") {
      built.flags = built.flags or android.app.Notification.FLAG_AUTO_CANCEL
      try {
        val deadlineMs = data?.optString("deadlineMs", "")?.toLongOrNull() ?: 0L
        val sessionDurationMs = data?.optString("sessionDurationMs", "")?.toLongOrNull() ?: (45L * 60_000L)
        val flaggedUnskippable = data?.optBoolean("isUnskippable", false) == true
        val dynamicallyUnskippable =
          deadlineMs > 0L && (deadlineMs - System.currentTimeMillis()) <= (sessionDurationMs + 3_600_000L)
        if ((flaggedUnskippable || dynamicallyUnskippable) && built.actions != null) {
          built.actions = built.actions.filterNot { action ->
            action.title?.toString()?.equals("Snooze", ignoreCase = true) == true
          }.toTypedArray()
        }
      } catch (_: Throwable) {
      }
    }

    if (isAutoStartAlarm(notification) && !FocusSessionForegroundService.isSessionRunning) {
      try {
        val launchIntent = buildAlarmGateIntent(notification)
        val pendingFlags =
          PendingIntent.FLAG_UPDATE_CURRENT or
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) PendingIntent.FLAG_IMMUTABLE else 0
        val requestCode = notification.notificationRequest.identifier.hashCode()
        val fullScreenPendingIntent = PendingIntent.getActivity(
          context,
          requestCode,
          launchIntent,
          pendingFlags
        )
        built.category = android.app.Notification.CATEGORY_ALARM
        built.fullScreenIntent = fullScreenPendingIntent
        built.contentIntent = fullScreenPendingIntent
      } catch (e: Exception) {
        Log.e("FocusAlarmService", "Unable to attach fullScreenIntent: \${e.message}", e)
      }
    }
    return built
  }
}
`;
}

function buildKotlinForegroundServiceSource(packageName, scheme) {
  return `package ${packageName}

import android.app.AlarmManager
import android.app.AppOpsManager
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.app.usage.UsageEvents
import android.app.usage.UsageStatsManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.graphics.Color
import android.graphics.PixelFormat
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.Process
import android.os.SystemClock
import android.provider.Settings
import android.telecom.TelecomManager
import android.util.Log
import android.util.TypedValue
import android.view.Gravity
import android.view.KeyEvent
import android.view.View
import android.view.WindowManager
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import androidx.core.app.AlarmManagerCompat
import androidx.core.app.NotificationCompat
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.modules.core.DeviceEventManagerModule
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.concurrent.CopyOnWriteArraySet

/**
 * Real StayFree-style full-screen WindowManager TYPE_APPLICATION_OVERLAY Focus Shield.
 * Renders instantly (< 50ms) directly on top of any restricted app with zero Android 12–15
 * Background Activity Launch throttling, capturing all touches and hardware Back presses.
 */
object FocusNativeBlockOverlay {
  private val mainHandler = Handler(Looper.getMainLooper())
  private var overlayView: View? = null
  private var countdownView: TextView? = null
  private var windowManagerRef: WindowManager? = null
  @Volatile var isShowing: Boolean = false
  @Volatile var shownForPackage: String = ""

  private val countdownRunnable = object : Runnable {
    override fun run() {
      if (!isShowing) return
      if (
        !FocusSessionForegroundService.isSessionRunning ||
        !FocusAppBlockerEngine.isBlockingActive
      ) {
        dismiss()
        return
      }
      if (FocusSessionForegroundService.isSessionPaused) {
        val pauseEndMs = FocusSessionForegroundService.pauseEndTimestampMs
        val pauseRemSec = if (pauseEndMs > 0L) ((pauseEndMs - System.currentTimeMillis()) / 1000L).toInt().coerceAtLeast(0) else 0
        countdownView?.text = String.format(Locale.US, "%02d:%02d", pauseRemSec / 60, pauseRemSec % 60)
        mainHandler.postDelayed(this, 1000L)
        return
      }
      val endMs = FocusAppBlockerEngine.sessionEndTimestampMs
      val remainingSec = if (endMs > 0L) ((endMs - System.currentTimeMillis()) / 1000L).toInt() else 0
      if (endMs > 0L && remainingSec <= 0) {
        dismiss()
        return
      }
      val mins = remainingSec.coerceAtLeast(0) / 60
      val secs = remainingSec.coerceAtLeast(0) % 60
      countdownView?.text = String.format(Locale.US, "%02d:%02d", mins, secs)
      mainHandler.postDelayed(this, 1000L)
    }
  }

  private fun dp(context: Context, value: Int): Int =
    TypedValue.applyDimension(
      TypedValue.COMPLEX_UNIT_DIP,
      value.toFloat(),
      context.resources.displayMetrics
    ).toInt()

  fun show(
    context: Context,
    blockedPackage: String,
    appLabel: String,
    scheme: String
  ) {
    mainHandler.post {
      val appCtx = context.applicationContext
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M && !Settings.canDrawOverlays(appCtx)) {
        return@post
      }
      if (isShowing && shownForPackage == blockedPackage && overlayView != null) {
        return@post
      }

      dismissInternal()

      val wm = appCtx.getSystemService(Context.WINDOW_SERVICE) as? WindowManager ?: return@post
      windowManagerRef = wm

      val goHomeAction = {
        FocusAppBlockerEngine.onShieldDismissedByUser()
        dismissInternal()
        try {
          val homeIntent = Intent(Intent.ACTION_MAIN).apply {
            addCategory(Intent.CATEGORY_HOME)
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
          }
          appCtx.startActivity(homeIntent)
        } catch (_: Throwable) {
        }
      }

      val returnToFocusAction = {
        FocusAppBlockerEngine.onShieldDismissedByUser()
        dismissInternal()
        try {
          val focusUri = Uri.Builder()
            .scheme(scheme)
            .authority("focus")
            .appendPath("active")
            .build()
          val focusIntent = Intent(Intent.ACTION_VIEW, focusUri).apply {
            setPackage(appCtx.packageName)
            addFlags(
              Intent.FLAG_ACTIVITY_NEW_TASK or
                Intent.FLAG_ACTIVITY_CLEAR_TOP or
                Intent.FLAG_ACTIVITY_SINGLE_TOP or
                Intent.FLAG_ACTIVITY_REORDER_TO_FRONT
            )
          }
          appCtx.startActivity(focusIntent)
        } catch (_: Throwable) {
          goHomeAction()
        }
      }

      val root = object : FrameLayout(appCtx) {
        override fun dispatchKeyEvent(event: KeyEvent?): Boolean {
          if (event?.keyCode == KeyEvent.KEYCODE_BACK) {
            if (event.action == KeyEvent.ACTION_UP) {
              goHomeAction()
            }
            return true
          }
          return super.dispatchKeyEvent(event)
        }
      }.apply {
        setBackgroundColor(Color.parseColor("#F0061612"))
        isClickable = true
        isFocusable = true
        isFocusableInTouchMode = true
        setPadding(dp(appCtx, 24), dp(appCtx, 32), dp(appCtx, 24), dp(appCtx, 32))
      }

      val cardBg = GradientDrawable().apply {
        shape = GradientDrawable.RECTANGLE
        cornerRadius = dp(appCtx, 24).toFloat()
        setColor(Color.parseColor("#0D2921"))
        setStroke(dp(appCtx, 1), Color.parseColor("#255A49"))
      }

      val card = LinearLayout(appCtx).apply {
        orientation = LinearLayout.VERTICAL
        gravity = Gravity.CENTER_HORIZONTAL
        background = cardBg
        setPadding(dp(appCtx, 24), dp(appCtx, 28), dp(appCtx, 24), dp(appCtx, 24))
      }

      // Badge pill
      val pillBg = GradientDrawable().apply {
        shape = GradientDrawable.RECTANGLE
        cornerRadius = dp(appCtx, 999).toFloat()
        setColor(Color.parseColor("#164235"))
      }
      val pillView = TextView(appCtx).apply {
        text = "FOCUS SHIELD ACTIVE"
        setTextColor(Color.parseColor("#4ADE80"))
        setTextSize(TypedValue.COMPLEX_UNIT_SP, 11f)
        typeface = Typeface.create(Typeface.DEFAULT, Typeface.BOLD)
        letterSpacing = 0.08f
        background = pillBg
        setPadding(dp(appCtx, 14), dp(appCtx, 6), dp(appCtx, 14), dp(appCtx, 6))
      }
      card.addView(
        pillView,
        LinearLayout.LayoutParams(
          LinearLayout.LayoutParams.WRAP_CONTENT,
          LinearLayout.LayoutParams.WRAP_CONTENT
        ).apply {
          bottomMargin = dp(appCtx, 18)
        }
      )

      // Blocked app icon
      val appIconView = ImageView(appCtx).apply {
        scaleType = ImageView.ScaleType.FIT_CENTER
        try {
          setImageDrawable(appCtx.packageManager.getApplicationIcon(blockedPackage))
        } catch (_: Throwable) {
          setImageDrawable(appCtx.applicationInfo.loadIcon(appCtx.packageManager))
        }
      }
      card.addView(
        appIconView,
        LinearLayout.LayoutParams(dp(appCtx, 64), dp(appCtx, 64)).apply {
          bottomMargin = dp(appCtx, 16)
        }
      )

      // Title
      val titleView = TextView(appCtx).apply {
        text = "\$appLabel is blocked"
        setTextColor(Color.parseColor("#F3FAF7"))
        setTextSize(TypedValue.COMPLEX_UNIT_SP, 22f)
        typeface = Typeface.create(Typeface.DEFAULT, Typeface.BOLD)
        gravity = Gravity.CENTER
      }
      card.addView(
        titleView,
        LinearLayout.LayoutParams(
          LinearLayout.LayoutParams.MATCH_PARENT,
          LinearLayout.LayoutParams.WRAP_CONTENT
        ).apply {
          bottomMargin = dp(appCtx, 8)
        }
      )

      // Task subtitle
      val activeTask = FocusAppBlockerEngine.currentTaskTitle.ifEmpty { "your focus session" }
      val subView = TextView(appCtx).apply {
        text = "Stay focused on \\"\$activeTask\\". ProcrastiStop blocked \$appLabel until your session ends."
        setTextColor(Color.parseColor("#9EC0B5"))
        setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
        gravity = Gravity.CENTER
        setLineSpacing(dp(appCtx, 2).toFloat(), 1.05f)
      }
      card.addView(
        subView,
        LinearLayout.LayoutParams(
          LinearLayout.LayoutParams.MATCH_PARENT,
          LinearLayout.LayoutParams.WRAP_CONTENT
        ).apply {
          bottomMargin = dp(appCtx, 20)
        }
      )

      // Countdown timer box
      val timerBoxBg = GradientDrawable().apply {
        shape = GradientDrawable.RECTANGLE
        cornerRadius = dp(appCtx, 16).toFloat()
        setColor(Color.parseColor("#071915"))
        setStroke(dp(appCtx, 1), Color.parseColor("#1D473A"))
      }
      val timerBox = LinearLayout(appCtx).apply {
        orientation = LinearLayout.VERTICAL
        gravity = Gravity.CENTER
        background = timerBoxBg
        setPadding(dp(appCtx, 16), dp(appCtx, 14), dp(appCtx, 16), dp(appCtx, 14))
      }
      val isBreakPaused = FocusSessionForegroundService.isSessionPaused
      val timerCaption = TextView(appCtx).apply {
        text = if (isBreakPaused) "BREAK ACTIVE — APPS STAY BLOCKED" else "REMAINING FOCUS TIME"
        setTextColor(Color.parseColor("#7CA396"))
        setTextSize(TypedValue.COMPLEX_UNIT_SP, 10.5f)
        typeface = Typeface.create(Typeface.DEFAULT, Typeface.BOLD)
        letterSpacing = 0.08f
        gravity = Gravity.CENTER
      }
      val targetEndMs = if (isBreakPaused) {
        FocusSessionForegroundService.pauseEndTimestampMs
      } else {
        FocusAppBlockerEngine.sessionEndTimestampMs
      }
      val initRem = if (targetEndMs > 0L) ((targetEndMs - System.currentTimeMillis()) / 1000L).toInt().coerceAtLeast(0) else 0
      val timerValue = TextView(appCtx).apply {
        text = String.format(Locale.US, "%02d:%02d", initRem / 60, initRem % 60)
        setTextColor(Color.parseColor("#4ADE80"))
        setTextSize(TypedValue.COMPLEX_UNIT_SP, 28f)
        typeface = Typeface.create(Typeface.MONOSPACE, Typeface.BOLD)
        gravity = Gravity.CENTER
      }
      countdownView = timerValue
      timerBox.addView(timerCaption)
      timerBox.addView(timerValue)
      card.addView(
        timerBox,
        LinearLayout.LayoutParams(
          LinearLayout.LayoutParams.MATCH_PARENT,
          LinearLayout.LayoutParams.WRAP_CONTENT
        ).apply {
          bottomMargin = dp(appCtx, 20)
        }
      )

      // Primary button: Back to Focus Session
      val primaryBg = GradientDrawable().apply {
        shape = GradientDrawable.RECTANGLE
        cornerRadius = dp(appCtx, 14).toFloat()
        setColor(Color.parseColor("#2EAC73"))
      }
      val primaryBtn = TextView(appCtx).apply {
        text = "Back to Focus Session"
        setTextColor(Color.parseColor("#052016"))
        setTextSize(TypedValue.COMPLEX_UNIT_SP, 15f)
        typeface = Typeface.create(Typeface.DEFAULT, Typeface.BOLD)
        gravity = Gravity.CENTER
        background = primaryBg
        setPadding(dp(appCtx, 16), dp(appCtx, 14), dp(appCtx, 16), dp(appCtx, 14))
        setOnClickListener { returnToFocusAction() }
      }
      card.addView(
        primaryBtn,
        LinearLayout.LayoutParams(
          LinearLayout.LayoutParams.MATCH_PARENT,
          LinearLayout.LayoutParams.WRAP_CONTENT
        ).apply {
          bottomMargin = dp(appCtx, 10)
        }
      )

      // Secondary button: Go to Home Screen (StayFree-style)
      val secondaryBg = GradientDrawable().apply {
        shape = GradientDrawable.RECTANGLE
        cornerRadius = dp(appCtx, 14).toFloat()
        setColor(Color.parseColor("#13362B"))
        setStroke(dp(appCtx, 1), Color.parseColor("#2A5E4D"))
      }
      val secondaryBtn = TextView(appCtx).apply {
        text = "Close App (Go Home)"
        setTextColor(Color.parseColor("#D8EFE7"))
        setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f)
        typeface = Typeface.create(Typeface.DEFAULT, Typeface.BOLD)
        gravity = Gravity.CENTER
        background = secondaryBg
        setPadding(dp(appCtx, 16), dp(appCtx, 13), dp(appCtx, 16), dp(appCtx, 13))
        setOnClickListener { goHomeAction() }
      }
      card.addView(
        secondaryBtn,
        LinearLayout.LayoutParams(
          LinearLayout.LayoutParams.MATCH_PARENT,
          LinearLayout.LayoutParams.WRAP_CONTENT
        )
      )

      // Optional Emergency Unblock when user enabled allowEmergencyExit
      if (FocusAppBlockerEngine.allowEmergencyExit) {
        val emergencyBtn = TextView(appCtx).apply {
          text = "Emergency Exit (Pause App Blocking)"
          setTextColor(Color.parseColor("#FCA5A5"))
          setTextSize(TypedValue.COMPLEX_UNIT_SP, 12.5f)
          typeface = Typeface.create(Typeface.DEFAULT, Typeface.BOLD)
          gravity = Gravity.CENTER
          setPadding(dp(appCtx, 12), dp(appCtx, 14), dp(appCtx, 12), dp(appCtx, 6))
          setOnClickListener {
            FocusAppBlockerEngine.triggerEmergencyUnblock()
            dismissInternal()
          }
        }
        card.addView(
          emergencyBtn,
          LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT,
            LinearLayout.LayoutParams.WRAP_CONTENT
          )
        )
      }

      val maxCardPx = dp(appCtx, 390)
      val screenW = appCtx.resources.displayMetrics.widthPixels - dp(appCtx, 48)
      val cardW = screenW.coerceAtMost(maxCardPx).coerceAtLeast(dp(appCtx, 260))
      root.addView(
        card,
        FrameLayout.LayoutParams(cardW, FrameLayout.LayoutParams.WRAP_CONTENT, Gravity.CENTER)
      )

      @Suppress("DEPRECATION")
      val overlayType = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
      } else {
        WindowManager.LayoutParams.TYPE_PHONE
      }

      val params = WindowManager.LayoutParams(
        WindowManager.LayoutParams.MATCH_PARENT,
        WindowManager.LayoutParams.MATCH_PARENT,
        overlayType,
        WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN or
          WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON or
          WindowManager.LayoutParams.FLAG_ALT_FOCUSABLE_IM,
        PixelFormat.TRANSLUCENT
      ).apply {
        gravity = Gravity.CENTER
      }

      try {
        wm.addView(root, params)
        root.requestFocus()
        overlayView = root
        shownForPackage = blockedPackage
        isShowing = true
        mainHandler.removeCallbacks(countdownRunnable)
        mainHandler.postDelayed(countdownRunnable, 1000L)
      } catch (t: Throwable) {
        Log.e("FocusNativeOverlay", "Unable to show TYPE_APPLICATION_OVERLAY shield: \${t.message}")
      }
    }
  }

  fun dismiss() {
    mainHandler.post {
      dismissInternal()
    }
  }

  private fun dismissInternal() {
    mainHandler.removeCallbacks(countdownRunnable)
    val view = overlayView
    overlayView = null
    countdownView = null
    isShowing = false
    shownForPackage = ""
    if (view != null) {
      try {
        windowManagerRef?.removeViewImmediate(view)
      } catch (_: Throwable) {
        try {
          windowManagerRef?.removeView(view)
        } catch (_: Throwable) {
        }
      }
    }
  }
}

/**
 * StayFree-inspired Play-Protect-safe App Blocker engine driven by FocusSessionForegroundService
 * (250ms UsageStatsManager polling + instant WindowManager TYPE_APPLICATION_OVERLAY Focus Shield).
 * Strictly protects system launcher, dialer/emergency calls, Settings, SystemUI, IME keyboards,
 * and ProcrastiStop itself.
 */
object FocusAppBlockerEngine {
  @Volatile var isBlockingActive: Boolean = false
  @Volatile var allowEmergencyExit: Boolean = true
  @Volatile var currentTaskTitle: String = "Focus Session"
  @Volatile var sessionEndTimestampMs: Long = 0L
  val blockedPackages = CopyOnWriteArraySet<String>()

  @Volatile var reactContextRef: ReactApplicationContext? = null
  @Volatile var pendingBlockedPackage: String? = null
  @Volatile var pendingBlockedAppName: String? = null
  @Volatile var pendingBlockedTimestampMs: Long = 0L

  @Volatile private var lastInterceptedPkg: String = ""
  @Volatile private var lastInterceptedElapsedMs: Long = 0L
  @Volatile private var lastKnownForegroundPkg: String = ""
  @Volatile private var lastShieldDismissedWallMs: Long = 0L

  private val KNOWN_APP_LABELS = mapOf(
    "com.instagram.android" to "Instagram",
    "com.zhiliaoapp.musically" to "TikTok",
    "com.ss.android.ugc.trill" to "TikTok",
    "com.google.android.youtube" to "YouTube",
    "com.twitter.android" to "X (Twitter)",
    "com.facebook.katana" to "Facebook",
    "com.facebook.orca" to "Messenger",
    "com.reddit.frontpage" to "Reddit",
    "com.discord" to "Discord",
    "com.snapchat.android" to "Snapchat",
    "com.netflix.mediaclient" to "Netflix",
    "tv.twitch.android.app" to "Twitch",
    "com.pinterest" to "Pinterest",
    "com.threads.android" to "Threads",
    "com.barinsta.android" to "Threads",
    "com.spotify.music" to "Spotify",
    "com.android.chrome" to "Google Chrome",
    "com.brave.browser" to "Brave",
    "com.shopee.ph" to "Shopee",
    "com.xunmeng.pinduoduo" to "Pinduoduo"
  )

  private val STATIC_PROTECTED_PACKAGES = setOf(
    "android",
    "com.android.systemui",
    "com.android.settings",
    "com.android.phone",
    "com.android.server.telecom",
    "com.android.incallui",
    "com.android.dialer",
    "com.google.android.dialer",
    "com.samsung.android.dialer",
    "com.samsung.android.incallui",
    "com.android.emergency",
    "com.google.android.permissioncontroller",
    "com.android.permissioncontroller",
    "com.google.android.packageinstaller",
    "com.android.packageinstaller"
  )

  fun hasUsageStatsPermission(context: Context): Boolean {
    return try {
      val appOps = context.getSystemService(Context.APP_OPS_SERVICE) as? AppOpsManager ?: return false
      val mode = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
        appOps.unsafeCheckOpNoThrow(
          AppOpsManager.OPSTR_GET_USAGE_STATS,
          Process.myUid(),
          context.packageName
        )
      } else {
        @Suppress("DEPRECATION")
        appOps.checkOpNoThrow(
          AppOpsManager.OPSTR_GET_USAGE_STATS,
          Process.myUid(),
          context.packageName
        )
      }
      mode == AppOpsManager.MODE_ALLOWED
    } catch (_: Throwable) {
      false
    }
  }

  fun isUsageAccessRestrictedByOS(context: Context): Boolean {
    if (hasUsageStatsPermission(context)) return false
    if (Build.VERSION.SDK_INT < 35) return false
    return try {
      val ecm = context.getSystemService("ecm_enhanced_confirmation") ?: return false
      val method = ecm.javaClass.getMethod("isRestricted", String::class.java, String::class.java)
      (method.invoke(ecm, context.packageName, AppOpsManager.OPSTR_GET_USAGE_STATS) as? Boolean) == true
    } catch (_: Throwable) {
      false
    }
  }

  fun updateBlockedPackages(
    packages: Collection<String>,
    active: Boolean,
    emergencyAllowed: Boolean = allowEmergencyExit
  ) {
    allowEmergencyExit = emergencyAllowed
    blockedPackages.clear()
    for (pkg in packages) {
      val clean = pkg.trim()
      if (clean.isNotEmpty()) {
        blockedPackages.add(clean)
      }
    }
    isBlockingActive = active && blockedPackages.isNotEmpty()
    if (!isBlockingActive) {
      lastKnownForegroundPkg = ""
      FocusNativeBlockOverlay.dismiss()
    }
  }

  fun clear() {
    isBlockingActive = false
    blockedPackages.clear()
    lastKnownForegroundPkg = ""
    FocusNativeBlockOverlay.dismiss()
  }

  fun onShieldDismissedByUser() {
    lastKnownForegroundPkg = ""
    lastInterceptedPkg = ""
    lastInterceptedElapsedMs = 0L
    lastShieldDismissedWallMs = System.currentTimeMillis()
  }

  fun triggerEmergencyUnblock() {
    isBlockingActive = false
    lastKnownForegroundPkg = ""
    val rc = reactContextRef
    if (rc != null && rc.hasActiveReactInstance()) {
      try {
        rc.getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
          .emit("FocusAppEmergencyUnblockedEvent", null)
      } catch (_: Throwable) {
      }
    }
  }

  fun isProtectedPackage(context: Context, pkg: String): Boolean {
    if (pkg.isEmpty() || pkg == context.packageName) return true
    if (STATIC_PROTECTED_PACKAGES.contains(pkg)) return true
    if (pkg.contains(" emergency", ignoreCase = true) || pkg.endsWith(".emergency")) return true
    if (pkg.contains("incallui", ignoreCase = true)) return true

    try {
      val homeIntent = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME)
      val homeResolve = context.packageManager.resolveActivity(homeIntent, PackageManager.MATCH_DEFAULT_ONLY)
      val launcherPkg = homeResolve?.activityInfo?.packageName
      if (!launcherPkg.isNullOrEmpty() && launcherPkg == pkg) return true
    } catch (_: Throwable) {
    }

    try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
        val telecom = context.getSystemService(Context.TELECOM_SERVICE) as? TelecomManager
        val dialerPkg = telecom?.defaultDialerPackage
        if (!dialerPkg.isNullOrEmpty() && dialerPkg == pkg) return true
      }
    } catch (_: Throwable) {
    }

    try {
      val defaultIme = Settings.Secure.getString(
        context.contentResolver,
        Settings.Secure.DEFAULT_INPUT_METHOD
      )
      if (!defaultIme.isNullOrEmpty() && defaultIme.startsWith("\$pkg/")) return true
    } catch (_: Throwable) {
    }

    return false
  }

  private fun resolveFriendlyAppName(context: Context, pkg: String): String {
    return try {
      val appInfo = context.packageManager.getApplicationInfo(pkg, 0)
      context.packageManager.getApplicationLabel(appInfo).toString()
    } catch (_: Throwable) {
      KNOWN_APP_LABELS[pkg] ?: run {
        val tail = pkg.substringAfterLast('.').replaceFirstChar {
          if (it.isLowerCase()) it.titlecase(Locale.getDefault()) else it.toString()
        }
        tail.ifEmpty { pkg }
      }
    }
  }

  fun pollForegroundAndIntercept(context: Context, scheme: String) {
    if (
      !isBlockingActive ||
      blockedPackages.isEmpty() ||
      !FocusSessionForegroundService.isSessionRunning
    ) {
      if (FocusNativeBlockOverlay.isShowing) {
        FocusNativeBlockOverlay.dismiss()
      }
      return
    }
    if (!hasUsageStatsPermission(context)) return

    try {
      val usm = context.getSystemService(Context.USAGE_STATS_SERVICE) as? UsageStatsManager ?: return
      val now = System.currentTimeMillis()
      val queryStart = (now - 15_000L).coerceAtLeast(lastShieldDismissedWallMs)
      val events = usm.queryEvents(queryStart, now)
      val event = UsageEvents.Event()
      var latestResumedPkg: String? = null
      var latestTimestamp = 0L

      while (events.hasNextEvent()) {
        events.getNextEvent(event)
        val isForegroundEvent =
          event.eventType == UsageEvents.Event.ACTIVITY_RESUMED ||
            @Suppress("DEPRECATION") (event.eventType == UsageEvents.Event.MOVE_TO_FOREGROUND)
        if (isForegroundEvent && !event.packageName.isNullOrEmpty() && event.timeStamp >= latestTimestamp) {
          latestTimestamp = event.timeStamp
          latestResumedPkg = event.packageName
        }
      }

      if (!latestResumedPkg.isNullOrEmpty()) {
        lastKnownForegroundPkg = latestResumedPkg
      } else if (lastKnownForegroundPkg.isEmpty() && now - lastShieldDismissedWallMs > 2_500L) {
        val stats = usm.queryUsageStats(UsageStatsManager.INTERVAL_DAILY, now - 120_000L, now)
        val recentStat = stats
          ?.filter { !it.packageName.isNullOrEmpty() && it.lastTimeUsed > lastShieldDismissedWallMs }
          ?.maxByOrNull { it.lastTimeUsed }
        if (recentStat != null && now - recentStat.lastTimeUsed <= 12_000L) {
          lastKnownForegroundPkg = recentStat.packageName
        }
      }

      val candidate = lastKnownForegroundPkg
      if (candidate.isNotEmpty()) {
        interceptIfBlocked(context, candidate, scheme)
      }
    } catch (e: Throwable) {
      Log.w("FocusAppBlocker", "UsageStats poll skipped: \${e.message}")
    }
  }

  fun interceptIfBlocked(context: Context, foregroundPkg: String, scheme: String) {
    if (
      !isBlockingActive ||
      !FocusSessionForegroundService.isSessionRunning
    ) {
      return
    }
    if (isProtectedPackage(context, foregroundPkg)) {
      if (FocusNativeBlockOverlay.isShowing) {
        FocusNativeBlockOverlay.dismiss()
      }
      return
    }
    if (!blockedPackages.contains(foregroundPkg)) {
      if (FocusNativeBlockOverlay.isShowing) {
        FocusNativeBlockOverlay.dismiss()
      }
      return
    }

    // If StayFree overlay shield is already visibly blocking this exact package, keep holding it
    if (FocusNativeBlockOverlay.isShowing && FocusNativeBlockOverlay.shownForPackage == foregroundPkg) {
      return
    }

    val nowElapsed = SystemClock.elapsedRealtime()
    if (foregroundPkg == lastInterceptedPkg && nowElapsed - lastInterceptedElapsedMs < 600L) {
      return
    }
    lastInterceptedPkg = foregroundPkg
    lastInterceptedElapsedMs = nowElapsed

    val appLabel = resolveFriendlyAppName(context, foregroundPkg)
    val nowWall = System.currentTimeMillis()
    pendingBlockedPackage = foregroundPkg
    pendingBlockedAppName = appLabel
    pendingBlockedTimestampMs = nowWall

    // Emit JS interruption event
    val rc = reactContextRef
    if (rc != null && rc.hasActiveReactInstance()) {
      try {
        val payload = Arguments.createMap().apply {
          putString("packageName", foregroundPkg)
          putString("appName", appLabel)
          putDouble("timestampMs", nowWall.toDouble())
        }
        rc.getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
          .emit("FocusAppBlockedEvent", payload)
      } catch (_: Throwable) {
      }
    }

    // 1. Primary StayFree Mechanism: Instant TYPE_APPLICATION_OVERLAY full-screen Focus Shield!
    val canOverlay = Build.VERSION.SDK_INT < Build.VERSION_CODES.M || Settings.canDrawOverlays(context)
    if (canOverlay) {
      FocusNativeBlockOverlay.show(context, foregroundPkg, appLabel, scheme)
      return
    }

    // 2. Fallback when Display Over Other Apps is not yet granted: bring ProcrastiStop Activity up
    lastKnownForegroundPkg = context.packageName
    val shieldUri = Uri.Builder()
      .scheme(scheme)
      .authority("focus")
      .appendPath("active")
      .appendQueryParameter("blockedPkg", foregroundPkg)
      .appendQueryParameter("blockedName", appLabel)
      .appendQueryParameter("blockedTs", nowWall.toString())
      .build()

    val shieldIntent = Intent(Intent.ACTION_VIEW, shieldUri).apply {
      setPackage(context.packageName)
      addFlags(
        Intent.FLAG_ACTIVITY_NEW_TASK or
          Intent.FLAG_ACTIVITY_CLEAR_TOP or
          Intent.FLAG_ACTIVITY_SINGLE_TOP or
          Intent.FLAG_ACTIVITY_REORDER_TO_FRONT
      )
    }

    Handler(Looper.getMainLooper()).post {
      try {
        context.startActivity(shieldIntent)
      } catch (e: Throwable) {
        Log.w("FocusAppBlocker", "Fallback shield startActivity failed: \${e.message}")
      }
    }
  }
}

/**
 * Foreground service that:
 * 1) Displays a persistent silent live-updating countdown timer notification.
 * 2) Polls UsageStatsManager every 250ms while active to enforce instant StayFree-style App Blocking.
 * 3) Auto-ends abandoned sessions as Skipped after 5 consecutive minutes away.
 * 4) Detects swipe-kill via onTaskRemoved(), marking Skipped (+1h) or Missed (past due).
 */
class FocusSessionForegroundService : Service() {
  companion object {
    @Volatile var isSessionRunning: Boolean = false
    @Volatile var isSessionPaused: Boolean = false
    @Volatile var pauseEndTimestampMs: Long = 0L

    const val CHANNEL_ID = "procrastistop-live-timer"
    const val ALERT_CHANNEL_ID = "procrastistop-reminders"
    const val NOTIFICATION_ID = 4102
    const val ALARM_REANCHOR_NOTIFICATION_ID = 4103
    const val SKIP_NOTICE_ID = 4109
    const val PREFS_NAME = "procrastistop_swipe_kill_prefs"
    const val AWAY_TIMEOUT_MS = 5L * 60L * 1000L
    const val BLOCKER_POLL_INTERVAL_MS = 250L

    const val ACTION_START = "com.procrastistop.action.START_TIMER"
    const val ACTION_PAUSE = "com.procrastistop.action.PAUSE_TIMER"
    const val ACTION_STOP = "com.procrastistop.action.STOP_TIMER"
    const val ACTION_APP_BACKGROUNDED = "com.procrastistop.action.APP_BACKGROUNDED"
    const val ACTION_APP_FOREGROUNDED = "com.procrastistop.action.APP_FOREGROUNDED"
    const val ACTION_UPDATE_BLOCKER = "com.procrastistop.action.UPDATE_BLOCKER"
    const val ACTION_START_ALARM_REANCHOR = "com.procrastistop.action.START_ALARM_REANCHOR"
    const val ACTION_STOP_ALARM_REANCHOR = "com.procrastistop.action.STOP_ALARM_REANCHOR"

    const val EXTRA_SESSION_ID = "sessionId"
    const val EXTRA_TASK_ID = "taskId"
    const val EXTRA_TASK_TITLE = "taskTitle"
    const val EXTRA_END_MS = "endTimestampMs"
    const val EXTRA_REMAINING_SECONDS = "remainingSeconds"
    const val EXTRA_PLANNED_SECONDS = "plannedSeconds"
    const val EXTRA_DEADLINE_MS = "deadlineMs"
    const val EXTRA_BLOCKED_PACKAGES = "blockedPackages"
    const val EXTRA_BLOCKER_ACTIVE = "blockerActive"
    const val EXTRA_ALLOW_EMERGENCY_EXIT = "allowEmergencyExit"
  }

  private val handler = Handler(Looper.getMainLooper())
  private var isTrackingActive = false
  private var isPaused = false
  private var sessionId: String = ""
  private var taskId: String = ""
  private var taskTitle: String = "Focus Session"
  private var endTimestampMs: Long = 0L
  private var pausedRemainingSeconds: Int = 0
  private var plannedSeconds: Int = 2700
  private var deadlineMs: Long = 0L
  @Volatile private var awaySinceMs: Long = 0L

  private val tickRunnable = object : Runnable {
    override fun run() {
      if (!isTrackingActive || isPaused) return
      val nowMs = System.currentTimeMillis()
      if (awaySinceMs > 0L && nowMs - awaySinceMs >= AWAY_TIMEOUT_MS) {
        handleAbandonedSession(nowMs = nowMs, reason = "away_timeout")
        stopServiceCleanly()
        return
      }
      val remainingSec = ((endTimestampMs - nowMs) / 1000L).toInt()
      if (remainingSec <= 0) {
        stopServiceCleanly()
        return
      }
      val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
      nm.notify(NOTIFICATION_ID, buildLiveNotification(remainingSec, false))
      handler.postDelayed(this, 1000L)
    }
  }

  private val blockerPollRunnable = object : Runnable {
    override fun run() {
      if (!isTrackingActive) return
      FocusAppBlockerEngine.pollForegroundAndIntercept(applicationContext, "${scheme}")
      handler.postDelayed(this, BLOCKER_POLL_INTERVAL_MS)
    }
  }

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onCreate() {
    super.onCreate()
    ensureLiveChannel()
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    when (intent?.action) {
      ACTION_START -> {
        sessionId = intent.getStringExtra(EXTRA_SESSION_ID) ?: ""
        taskId = intent.getStringExtra(EXTRA_TASK_ID) ?: ""
        taskTitle = intent.getStringExtra(EXTRA_TASK_TITLE) ?: "Focus Session"
        endTimestampMs = intent.getLongExtra(EXTRA_END_MS, 0L)
        plannedSeconds = intent.getIntExtra(EXTRA_PLANNED_SECONDS, 2700).coerceAtLeast(60)
        deadlineMs = intent.getLongExtra(EXTRA_DEADLINE_MS, 0L)
        val initialBlocked = intent.getStringArrayListExtra(EXTRA_BLOCKED_PACKAGES) ?: arrayListOf()
        val emergencyExitAllowed = intent.getBooleanExtra(EXTRA_ALLOW_EMERGENCY_EXIT, true)
        FocusAppBlockerEngine.currentTaskTitle = taskTitle
        FocusAppBlockerEngine.sessionEndTimestampMs = endTimestampMs
        FocusAppBlockerEngine.updateBlockedPackages(
          initialBlocked,
          initialBlocked.isNotEmpty(),
          emergencyExitAllowed
        )
        FocusExitLockController.releaseLock(applicationContext, null)

        isTrackingActive = true
        isPaused = false
        awaySinceMs = 0L
        isSessionRunning = true
        isSessionPaused = false
        pauseEndTimestampMs = 0L

        try {
          val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
          nm.cancel(9202)
        } catch (_: Exception) {
        }

        val initialRemaining = ((endTimestampMs - System.currentTimeMillis()) / 1000L)
          .toInt()
          .coerceAtLeast(1)
        startInForeground(buildLiveNotification(initialRemaining, false))
        handler.removeCallbacks(tickRunnable)
        handler.removeCallbacks(blockerPollRunnable)
        handler.postDelayed(tickRunnable, 1000L)
        handler.postDelayed(blockerPollRunnable, BLOCKER_POLL_INTERVAL_MS)
      }

      ACTION_PAUSE -> {
        if (isTrackingActive) {
          isPaused = true
          isSessionPaused = true
          pauseEndTimestampMs = System.currentTimeMillis() + 5L * 60L * 1000L
          awaySinceMs = 0L
          pausedRemainingSeconds = intent.getIntExtra(EXTRA_REMAINING_SECONDS, 0).coerceAtLeast(0)
          handler.removeCallbacks(tickRunnable)
          // Version 11 Feature 1: Keep App Blocking strictly ACTIVE during the 5-minute break
          handler.removeCallbacks(blockerPollRunnable)
          handler.postDelayed(blockerPollRunnable, BLOCKER_POLL_INTERVAL_MS)
          val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
          nm.notify(NOTIFICATION_ID, buildLiveNotification(pausedRemainingSeconds, true))
        }
      }

      ACTION_UPDATE_BLOCKER -> {
        val pkgs = intent.getStringArrayListExtra(EXTRA_BLOCKED_PACKAGES) ?: arrayListOf()
        val active = intent.getBooleanExtra(EXTRA_BLOCKER_ACTIVE, false)
        val emergencyAllowed = intent.getBooleanExtra(
          EXTRA_ALLOW_EMERGENCY_EXIT,
          FocusAppBlockerEngine.allowEmergencyExit
        )
        FocusAppBlockerEngine.updateBlockedPackages(pkgs, active, emergencyAllowed)
      }

      ACTION_APP_BACKGROUNDED -> {
        if (isTrackingActive && !isPaused && awaySinceMs == 0L) {
          awaySinceMs = System.currentTimeMillis()
        }
      }

      ACTION_APP_FOREGROUNDED -> {
        awaySinceMs = 0L
        FocusNativeBlockOverlay.dismiss()
      }

      ACTION_START_ALARM_REANCHOR -> {
        if (!isTrackingActive) {
          startInForeground(buildAlarmReanchorNotification())
        }
      }

      ACTION_STOP_ALARM_REANCHOR -> {
        if (!isTrackingActive) {
          stopServiceCleanly()
        }
      }

      ACTION_STOP -> {
        stopServiceCleanly()
      }
    }
    return START_NOT_STICKY
  }

  private fun handleAbandonedSession(nowMs: Long, reason: String) {
    try {
      val rescheduledAtMs = nowMs + 60L * 60L * 1000L
      val preWarnAtMs = rescheduledAtMs - 5L * 60L * 1000L
      val exceedsDueDate =
        deadlineMs > 0L && (nowMs >= deadlineMs || rescheduledAtMs >= deadlineMs)
      val isAwayTimeout = reason == "away_timeout"

      getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE).edit().apply {
        putBoolean("pending", true)
        putString("reason", reason)
        putString("sessionId", sessionId)
        putString("taskId", taskId)
        putString("taskTitle", taskTitle)
        putLong("terminatedAtMs", nowMs)
        putLong("rescheduledAtMs", if (exceedsDueDate) 0L else rescheduledAtMs)
        putBoolean("pastDue", exceedsDueDate)
        commit()
      }

      ensureAlertChannel()
      val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager

      if (exceedsDueDate) {
        val title = if (isAwayTimeout) "Session marked Skipped" else "Session marked Missed"
        val body = if (isAwayTimeout) {
          "\\"\$taskTitle\\" ended after 5 minutes away from ProcrastiStop."
        } else {
          "\\"\$taskTitle\\" was closed near/past its due date. Alarms cancelled."
        }
        val notice = NotificationCompat.Builder(this, ALERT_CHANNEL_ID)
          .setSmallIcon(applicationInfo.icon)
          .setContentTitle(title)
          .setContentText(body)
          .setPriority(NotificationCompat.PRIORITY_HIGH)
          .setAutoCancel(true)
          .build()
        nm.notify(SKIP_NOTICE_ID, notice)
      } else {
        scheduleNativeAlarm(
          triggerAtMs = preWarnAtMs,
          kind = SwipeKillAlarmReceiver.KIND_PRE_WARNING,
          requestCode = 9101
        )
        scheduleNativeAlarm(
          triggerAtMs = rescheduledAtMs,
          kind = SwipeKillAlarmReceiver.KIND_AUTO_START,
          requestCode = 9102
        )

        val nextLabel = SimpleDateFormat("h:mm a", Locale.getDefault()).format(Date(rescheduledAtMs))
        val shortText = if (isAwayTimeout) {
          "\\"\$taskTitle\\" ended after 5 min away — marked Skipped & rescheduled for \$nextLabel (+1 hr)."
        } else {
          "\\"\$taskTitle\\" was closed early and auto-rescheduled for \$nextLabel (+1 hr)."
        }
        val bigText = if (isAwayTimeout) {
          "You stayed away from ProcrastiStop for 5 consecutive minutes during \\"\$taskTitle\\". It has been marked Skipped (not Completed) and rescheduled for \$nextLabel."
        } else {
          "You closed ProcrastiStop during \\"\$taskTitle\\". It has been marked Skipped (not Completed) and rescheduled for \$nextLabel with a 5-min warning & alarm."
        }
        val notice = NotificationCompat.Builder(this, ALERT_CHANNEL_ID)
          .setSmallIcon(applicationInfo.icon)
          .setContentTitle("Session marked Skipped")
          .setContentText(shortText)
          .setStyle(NotificationCompat.BigTextStyle().bigText(bigText))
          .setPriority(NotificationCompat.PRIORITY_HIGH)
          .setAutoCancel(true)
          .build()
        nm.notify(SKIP_NOTICE_ID, notice)
      }
    } catch (e: Exception) {
      Log.e("FocusSessionService", "Auto-skip termination failed: \${e.message}", e)
    }
  }

  override fun onTaskRemoved(rootIntent: Intent?) {
    super.onTaskRemoved(rootIntent)
    if (!isTrackingActive) {
      stopSelf()
      return
    }

    val nowMs = System.currentTimeMillis()
    val stillIncomplete = isPaused || endTimestampMs > nowMs + 2000L

    if (stillIncomplete) {
      handleAbandonedSession(nowMs = nowMs, reason = "swipe_kill")
    }

    stopServiceCleanly()
  }

  private fun scheduleNativeAlarm(triggerAtMs: Long, kind: String, requestCode: Int) {
    val alarmManager = getSystemService(Context.ALARM_SERVICE) as? AlarmManager ?: return
    val intent = Intent(this, SwipeKillAlarmReceiver::class.java).apply {
      putExtra(SwipeKillAlarmReceiver.EXTRA_KIND, kind)
      putExtra(SwipeKillAlarmReceiver.EXTRA_TASK_ID, taskId)
      putExtra(SwipeKillAlarmReceiver.EXTRA_TASK_TITLE, taskTitle)
      putExtra(SwipeKillAlarmReceiver.EXTRA_DEADLINE_MS, deadlineMs)
      putExtra(SwipeKillAlarmReceiver.EXTRA_PLANNED_SECONDS, plannedSeconds)
      putExtra(SwipeKillAlarmReceiver.EXTRA_SCHEDULED_START_MS, triggerAtMs + if (kind == SwipeKillAlarmReceiver.KIND_PRE_WARNING) 5L * 60L * 1000L else 0L)
    }
    val flags =
      PendingIntent.FLAG_UPDATE_CURRENT or
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) PendingIntent.FLAG_IMMUTABLE else 0
    val pending = PendingIntent.getBroadcast(this, requestCode, intent, flags)

    val canExact =
      Build.VERSION.SDK_INT < Build.VERSION_CODES.S || alarmManager.canScheduleExactAlarms()
    if (canExact) {
      AlarmManagerCompat.setExactAndAllowWhileIdle(alarmManager, AlarmManager.RTC_WAKEUP, triggerAtMs, pending)
    } else {
      AlarmManagerCompat.setAndAllowWhileIdle(alarmManager, AlarmManager.RTC_WAKEUP, triggerAtMs, pending)
    }
  }

  private fun startInForeground(notification: Notification) {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
      startForeground(
        NOTIFICATION_ID,
        notification,
        ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE
      )
    } else {
      startForeground(NOTIFICATION_ID, notification)
    }
  }

  private fun stopServiceCleanly() {
    isTrackingActive = false
    isPaused = false
    awaySinceMs = 0L
    isSessionRunning = false
    isSessionPaused = false
    pauseEndTimestampMs = 0L
    FocusAppBlockerEngine.clear()
    FocusExitLockController.releaseLock(applicationContext, null)
    handler.removeCallbacks(tickRunnable)
    handler.removeCallbacks(blockerPollRunnable)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
      stopForeground(STOP_FOREGROUND_REMOVE)
    } else {
      @Suppress("DEPRECATION")
      stopForeground(true)
    }
    stopSelf()
  }

  override fun onDestroy() {
    isSessionRunning = false
    isSessionPaused = false
    pauseEndTimestampMs = 0L
    awaySinceMs = 0L
    FocusAppBlockerEngine.clear()
    handler.removeCallbacks(tickRunnable)
    handler.removeCallbacks(blockerPollRunnable)
    super.onDestroy()
  }

  private fun ensureLiveChannel() {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
    val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
    if (nm.getNotificationChannel(CHANNEL_ID) == null) {
      val channel = NotificationChannel(
        CHANNEL_ID,
        "Active Focus Timer",
        NotificationManager.IMPORTANCE_LOW
      ).apply {
        description = "Shows live countdown while a ProcrastiStop focus session is running."
        setShowBadge(false)
        setSound(null, null)
        enableVibration(false)
      }
      nm.createNotificationChannel(channel)
    }
  }

  private fun ensureAlertChannel() {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
    val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
    if (nm.getNotificationChannel(ALERT_CHANNEL_ID) == null) {
      val channel = NotificationChannel(
        ALERT_CHANNEL_ID,
        "Focus & Pre-Session Reminders",
        NotificationManager.IMPORTANCE_HIGH
      ).apply {
        description = "High-priority focus reminders and skip-reschedule alerts."
        enableVibration(true)
      }
      nm.createNotificationChannel(channel)
    }
  }

  private fun buildLiveNotification(remainingSeconds: Int, paused: Boolean): Notification {
    val mins = remainingSeconds / 60
    val secs = remainingSeconds % 60
    val formatted = String.format(Locale.US, "%02d:%02d", mins, secs)
    val elapsed = (plannedSeconds - remainingSeconds).coerceIn(0, plannedSeconds)

    val openIntent = Intent(
      Intent.ACTION_VIEW,
      Uri.parse("${scheme}://focus/active")
    ).apply {
      setPackage(packageName)
      addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
    }
    val flags =
      PendingIntent.FLAG_UPDATE_CURRENT or
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) PendingIntent.FLAG_IMMUTABLE else 0
    val contentIntent = PendingIntent.getActivity(this, NOTIFICATION_ID, openIntent, flags)

    val statusText = if (paused) {
      "Paused · \$formatted remaining"
    } else {
      "\$formatted remaining · Tap to return to focus"
    }

    val builder = NotificationCompat.Builder(this, CHANNEL_ID)
      .setSmallIcon(applicationInfo.icon)
      .setContentTitle("Focusing: \$taskTitle")
      .setContentText(statusText)
      .setOngoing(true)
      .setOnlyAlertOnce(true)
      .setSilent(true)
      .setCategory(NotificationCompat.CATEGORY_PROGRESS)
      .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
      .setContentIntent(contentIntent)
      .setProgress(plannedSeconds, elapsed, false)

    if (!paused && endTimestampMs > System.currentTimeMillis()) {
      builder
        .setWhen(endTimestampMs)
        .setShowWhen(true)
        .setUsesChronometer(true)
        .setChronometerCountDown(true)
    }

    return builder.build()
  }

  private fun buildAlarmReanchorNotification(): Notification {
    val openIntent = Intent(this, MainActivity::class.java).apply {
      addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_REORDER_TO_FRONT)
    }
    val flags =
      PendingIntent.FLAG_UPDATE_CURRENT or
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) PendingIntent.FLAG_IMMUTABLE else 0
    val contentIntent = PendingIntent.getActivity(this, ALARM_REANCHOR_NOTIFICATION_ID, openIntent, flags)

    return NotificationCompat.Builder(this, CHANNEL_ID)
      .setSmallIcon(applicationInfo.icon)
      .setContentTitle("Focus Alarm Gate Active")
      .setContentText("Verify your workspace item or tap Skip (when allowed) to release exit lock.")
      .setOngoing(true)
      .setOnlyAlertOnce(true)
      .setSilent(true)
      .setCategory(NotificationCompat.CATEGORY_ALARM)
      .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
      .setContentIntent(contentIntent)
      .build()
  }
}
`;
}

function buildKotlinSwipeKillReceiverSource(packageName, scheme) {
  return `package ${packageName}

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.util.Log
import androidx.core.app.NotificationCompat

/**
 * Fires native rescheduled +55m pre-session warning and +60m direct full-screen AI Camera Gate
 * launch (with ZERO "Time to focus" status-bar/heads-up banner notification).
 */
class SwipeKillAlarmReceiver : BroadcastReceiver() {
  companion object {
    const val EXTRA_KIND = "kind"
    const val EXTRA_TASK_ID = "taskId"
    const val EXTRA_TASK_TITLE = "taskTitle"
    const val EXTRA_DEADLINE_MS = "deadlineMs"
    const val EXTRA_PLANNED_SECONDS = "plannedSeconds"
    const val EXTRA_SCHEDULED_START_MS = "scheduledStartMs"
    const val KIND_PRE_WARNING = "pre_warning"
    const val KIND_AUTO_START = "auto_start"
  }

  private fun ensureReminderChannel(nm: NotificationManager) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
    if (nm.getNotificationChannel("procrastistop-reminders") == null) {
      nm.createNotificationChannel(
        NotificationChannel(
          "procrastistop-reminders",
          "Focus & Pre-Session Reminders",
          NotificationManager.IMPORTANCE_HIGH
        )
      )
    }
  }

  private fun buildPreSessionActionPendingIntent(
    context: Context,
    action: String,
    taskId: String,
    scheduledStartMs: Long,
    requestCode: Int
  ): PendingIntent {
    val actionUri = Uri.Builder()
      .scheme("${scheme}")
      .authority("focus")
      .appendPath("pre-session-action")
      .appendQueryParameter("action", action)
      .apply {
        if (taskId.isNotEmpty()) appendQueryParameter("taskId", taskId)
        if (scheduledStartMs > 0L) appendQueryParameter("scheduledStartMs", scheduledStartMs.toString())
      }
      .build()
    val intent = Intent(Intent.ACTION_VIEW, actionUri).apply {
      setPackage(context.packageName)
      addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
    }
    val flags =
      PendingIntent.FLAG_UPDATE_CURRENT or
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) PendingIntent.FLAG_IMMUTABLE else 0
    return PendingIntent.getActivity(context, requestCode, intent, flags)
  }

  override fun onReceive(context: Context, intent: Intent) {
    val kind = intent.getStringExtra(EXTRA_KIND) ?: return
    val taskId = intent.getStringExtra(EXTRA_TASK_ID) ?: ""
    val taskTitle = intent.getStringExtra(EXTRA_TASK_TITLE) ?: "Focus Session"
    val deadlineMs = intent.getLongExtra(EXTRA_DEADLINE_MS, 0L)
    val plannedSeconds = intent.getIntExtra(EXTRA_PLANNED_SECONDS, 2700).coerceAtLeast(60)
    val scheduledStartMs = intent.getLongExtra(EXTRA_SCHEDULED_START_MS, System.currentTimeMillis() + 5L * 60_000L)

    if (kind == KIND_PRE_WARNING) {
      val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
      ensureReminderChannel(nm)
      val pendingFlags =
        PendingIntent.FLAG_UPDATE_CURRENT or
          if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) PendingIntent.FLAG_IMMUTABLE else 0
      val openUri = Uri.parse("${scheme}://focus/setup" + if (taskId.isNotEmpty()) "?taskId=\$taskId" else "")
      val openIntent = Intent(Intent.ACTION_VIEW, openUri).apply {
        setPackage(context.packageName)
        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
      }
      val pi = PendingIntent.getActivity(context, 9201, openIntent, pendingFlags)
      val sessionDurationMs = plannedSeconds.toLong() * 1000L
      val isUnskippable =
        deadlineMs > 0L && (deadlineMs - System.currentTimeMillis()) <= (sessionDurationMs + 3_600_000L)

      val builder = NotificationCompat.Builder(context, "procrastistop-reminders")
        .setSmallIcon(context.applicationInfo.icon)
        .setContentTitle("Rescheduled focus in 5 min")
        .setContentText("\\"\$taskTitle\\" restarts in 5 minutes. Prepare your workspace item.")
        .setPriority(NotificationCompat.PRIORITY_MAX)
        .setCategory(NotificationCompat.CATEGORY_REMINDER)
        .setAutoCancel(true)
        .setContentIntent(pi)
        .addAction(
          0,
          "Ready",
          buildPreSessionActionPendingIntent(context, "ready", taskId, scheduledStartMs, 9211)
        )

      if (!isUnskippable) {
        builder.addAction(
          0,
          "Snooze",
          buildPreSessionActionPendingIntent(context, "snooze", taskId, scheduledStartMs, 9212)
        )
      }

      builder.addAction(
        0,
        "On-the-Go",
        buildPreSessionActionPendingIntent(context, "on_the_go", taskId, scheduledStartMs, 9213)
      )

      nm.notify(9201, builder.build())
      return
    }

    if (FocusSessionForegroundService.isSessionRunning) {
      return
    }
    if (taskId.isNotEmpty() && FocusExitLockController.isTaskSkippedUntilFuture(context, taskId)) {
      return
    }

    val alarmToken = "swipekill_\${taskId}_\${System.currentTimeMillis()}"

    // Direct full-screen AI Camera Gate launch WITHOUT posting a notification tray banner
    val gateUri = Uri.Builder()
      .scheme("${scheme}")
      .authority("focus")
      .appendPath("checkpoint")
      .appendQueryParameter("mode", "gate")
      .appendQueryParameter("alarm", "1")
      .appendQueryParameter("alarmToken", alarmToken)
      .apply {
        if (taskId.isNotEmpty()) appendQueryParameter("taskId", taskId)
      }
      .build()

    val launchIntent = Intent(Intent.ACTION_VIEW, gateUri).apply {
      setPackage(context.packageName)
      putExtra(FocusExitLockController.EXTRA_ALARM_TASK_ID, taskId)
      putExtra(FocusExitLockController.EXTRA_ALARM_TOKEN, alarmToken)
      addFlags(
        Intent.FLAG_ACTIVITY_NEW_TASK or
          Intent.FLAG_ACTIVITY_CLEAR_TOP or
          Intent.FLAG_ACTIVITY_SINGLE_TOP or
          Intent.FLAG_ACTIVITY_REORDER_TO_FRONT
      )
    }

    try {
      val pm = context.getSystemService(Context.POWER_SERVICE) as? PowerManager
      @Suppress("DEPRECATION")
      pm?.newWakeLock(
        PowerManager.SCREEN_BRIGHT_WAKE_LOCK or PowerManager.ACQUIRE_CAUSES_WAKEUP,
        "\${context.packageName}:SwipeKillAlarmWake"
      )?.acquire(8_000L)
    } catch (e: Exception) {
      Log.w("SwipeKillAlarmReceiver", "WakeLock skipped: \${e.message}")
    }

    Handler(Looper.getMainLooper()).post {
      try {
        context.startActivity(launchIntent)
      } catch (e: Exception) {
        Log.w("SwipeKillAlarmReceiver", "Direct alarm Activity launch skipped: \${e.message}")
      }
    }
  }
}
`;
}

function buildKotlinLiveCameraSource(packageName) {
  return `package ${packageName}

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.Matrix
import android.graphics.Rect
import android.graphics.RectF
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.Log
import android.view.ViewGroup
import android.widget.FrameLayout
import androidx.camera.core.Camera
import androidx.camera.core.CameraSelector
import androidx.camera.core.ImageAnalysis
import androidx.camera.core.ImageProxy
import androidx.camera.core.Preview
import androidx.camera.lifecycle.ProcessCameraProvider
import androidx.camera.view.PreviewView
import androidx.core.content.ContextCompat
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.LifecycleOwner
import com.facebook.react.bridge.Arguments
import com.facebook.react.modules.core.DeviceEventManagerModule
import com.facebook.react.uimanager.SimpleViewManager
import com.facebook.react.uimanager.ThemedReactContext
import com.facebook.react.uimanager.annotations.ReactProp
import com.google.android.gms.tasks.Tasks
import com.google.mediapipe.framework.image.BitmapImageBuilder
import com.google.mediapipe.framework.image.MPImage
import com.google.mediapipe.tasks.core.BaseOptions
import com.google.mediapipe.tasks.core.Delegate
import com.google.mediapipe.tasks.vision.core.RunningMode
import com.google.mediapipe.tasks.vision.objectdetector.ObjectDetector
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.label.ImageLabel
import com.google.mlkit.vision.label.ImageLabeler
import com.google.mlkit.vision.label.ImageLabeling
import com.google.mlkit.vision.label.defaults.ImageLabelerOptions
import com.google.mlkit.vision.objects.DetectedObject
import com.google.mlkit.vision.objects.ObjectDetection
import com.google.mlkit.vision.objects.defaults.ObjectDetectorOptions
import com.google.mlkit.vision.text.Text
import com.google.mlkit.vision.text.TextRecognition
import com.google.mlkit.vision.text.TextRecognizer
import com.google.mlkit.vision.text.latin.TextRecognizerOptions
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min

/**
 * Native CameraX + 4-Engine On-Device Vision Pipeline:
 * 1) Full-Frame + Guide-ROI MediaPipe EfficientDet-Lite2 3D Object Detector (statically pinned
 *    DirectByteBuffer under engineLock so GC/re-mounts never drop or crash detections)
 * 2) ML Kit Physical Object Detector + 3D Spine/Edge Geometry Analyzer
 * 3) Dual-Scope ML Kit Image Labeler (inner core + guide ROI) with automatic outer-margin
 *    bedsheet/cloth de-pollution
 * 4) Google Play Services out-of-process Text Structure Analyzer (zero native .so symbol clash)
 *
 * Zero saved files (imagePath: null); all Bitmaps, MPImages, and ImageProxies closed cleanly.
 */
class FocusLiveCameraView(
  private val reactContext: ThemedReactContext
) : FrameLayout(reactContext) {

  data class BoxDetectionInfo(
    val category: String,
    val score: Double,
    val aspectRatio: Double,
    val areaRatio: Double,
    val spineStructureScore: Double,
    val source: String,
    val rect: Rect
  )

  companion object {
    private const val MODEL_ASSET_NAME = "efficientdet_lite2.tflite"

    private val OUTER_MARGIN_CLOTH_LABELS = setOf(
      "jeans",
      "denim",
      "trousers",
      "pants",
      "tire",
      "wheel",
      "automotive tire",
      "pillow",
      "cushion",
      "textile",
      "wool",
      "bedding",
      "bed",
      "bedsheet",
      "linens",
      "linen",
      "blanket",
      "duvet",
      "quilt",
      "mattress",
      "fabric",
      "cloth",
      "clothing",
      "apparel",
      "cotton",
      "curtain",
      "carpet",
      "rug",
      "towel"
    )

    // Pinned static reference so GC never frees the direct ByteBuffer
    @Volatile private var pinnedModelDirectBuffer: ByteBuffer? = null

    // Process-wide synchronized vision engines: initialized once on background thread, never
    // destroyed mid-frame on view re-mounts (prevents C++ MediaPipe SIGSEGV use-after-free).
    private val engineLock = Any()
    @Volatile private var sharedMediaPipeDetector: ObjectDetector? = null
    @Volatile private var sharedMlkitObjDetector: com.google.mlkit.vision.objects.ObjectDetector? = null
    @Volatile private var sharedImageLabeler: ImageLabeler? = null
    @Volatile private var sharedTextRecognizer: TextRecognizer? = null
    @Volatile private var mediaPipeInitAttempted: Boolean = false

    fun getPinnedModelDirectBuffer(context: Context): ByteBuffer? {
      pinnedModelDirectBuffer?.let { return it }
      synchronized(engineLock) {
        pinnedModelDirectBuffer?.let { return it }
        return try {
          val bytes = context.applicationContext.assets.open(MODEL_ASSET_NAME).use { it.readBytes() }
          val direct = ByteBuffer.allocateDirect(bytes.size).order(ByteOrder.nativeOrder()).apply {
            put(bytes)
            rewind()
          }
          pinnedModelDirectBuffer = direct
          direct
        } catch (t: Throwable) {
          Log.e("FocusLiveCameraView", "Unable to load \$MODEL_ASSET_NAME: \${t.message}")
          null
        }
      }
    }

    fun ensureSharedEngines(context: Context) {
      val appCtx = context.applicationContext
      synchronized(engineLock) {
        if (sharedImageLabeler == null) {
          try {
            val labelOpts = ImageLabelerOptions.Builder()
              .setConfidenceThreshold(0.36f)
              .build()
            sharedImageLabeler = ImageLabeling.getClient(labelOpts)
          } catch (t: Throwable) {
            Log.e("FocusLiveCameraView", "ImageLabeler init skipped: \${t.message}")
          }
        }
        if (sharedMlkitObjDetector == null) {
          try {
            val objOpts = ObjectDetectorOptions.Builder()
              .setDetectorMode(ObjectDetectorOptions.SINGLE_IMAGE_MODE)
              .enableMultipleObjects()
              .enableClassification()
              .build()
            sharedMlkitObjDetector = ObjectDetection.getClient(objOpts)
          } catch (t: Throwable) {
            Log.e("FocusLiveCameraView", "MLKit ObjectDetector init skipped: \${t.message}")
          }
        }
        if (sharedTextRecognizer == null) {
          try {
            sharedTextRecognizer = TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS)
          } catch (t: Throwable) {
            Log.e("FocusLiveCameraView", "Play Services TextRecognizer init skipped: \${t.message}")
          }
        }
        if (sharedMediaPipeDetector == null && !mediaPipeInitAttempted) {
          mediaPipeInitAttempted = true
          try {
            val pinnedBuf = getPinnedModelDirectBuffer(appCtx)
            if (pinnedBuf != null) {
              val dupBuf = pinnedBuf.duplicate().order(ByteOrder.nativeOrder()).apply { rewind() }
              val baseOpts = BaseOptions.builder()
                .setDelegate(Delegate.CPU)
                .setModelAssetBuffer(dupBuf)
                .build()
              val mpOpts = ObjectDetector.ObjectDetectorOptions.builder()
                .setBaseOptions(baseOpts)
                .setRunningMode(RunningMode.IMAGE)
                .setMaxResults(8)
                .setScoreThreshold(0.22f)
                .build()
              sharedMediaPipeDetector = ObjectDetector.createFromOptions(appCtx, mpOpts)
            }
          } catch (t: Throwable) {
            Log.e("FocusLiveCameraView", "MediaPipe EfficientDet-Lite2 init skipped: \${t.message}")
          }
        }
      }
    }

    fun intersectionArea(a: Rect, b: Rect): Double {
      val left = max(a.left, b.left)
      val top = max(a.top, b.top)
      val right = min(a.right, b.right)
      val bottom = min(a.bottom, b.bottom)
      if (right <= left || bottom <= top) return 0.0
      return (right - left).toDouble() * (bottom - top).toDouble()
    }

    /**
     * Evaluates physical 3D spine/cover boundary continuity along the detected object's bounding
     * box edges and spine column so rigid physical books/laptops/keyboards score high while
     * amorphous pillows/wrinkled bedsheets score low.
     */
    fun compute3DSpineAndCoverScore(bitmap: Bitmap, box: Rect): Double {
      val bw = box.width()
      val bh = box.height()
      if (bw < 24 || bh < 24) return 0.2

      val samples = 24
      var edgeHits = 0
      var totalChecks = 0

      fun luma(x: Int, y: Int): Int {
        val cx = x.coerceIn(0, bitmap.width - 1)
        val cy = y.coerceIn(0, bitmap.height - 1)
        val px = bitmap.getPixel(cx, cy)
        return (Color.red(px) * 299 + Color.green(px) * 587 + Color.blue(px) * 114) / 1000
      }

      val stepX = (bw / samples).coerceAtLeast(1)
      val stepY = (bh / samples).coerceAtLeast(1)
      val delta = (minOf(bw, bh) * 0.04f).toInt().coerceIn(2, 10)

      // Top & bottom straight cover boundaries
      var x = box.left + stepX
      while (x < box.right - stepX) {
        val topDiff = abs(luma(x, box.top + delta) - luma(x, box.top - delta))
        val botDiff = abs(luma(x, box.bottom - delta) - luma(x, box.bottom + delta))
        if (topDiff >= 12) edgeHits++
        if (botDiff >= 12) edgeHits++
        totalChecks += 2
        x += stepX
      }

      // Left spine, right fore-edge & inner spine groove contrast
      val spineInnerX = (box.left + (bw * 0.08f).toInt()).coerceIn(0, bitmap.width - 1)
      val coverMidX = (box.left + (bw * 0.22f).toInt()).coerceIn(0, bitmap.width - 1)
      var spineGrooveHits = 0
      var spineChecks = 0

      var y = box.top + stepY
      while (y < box.bottom - stepY) {
        val leftDiff = abs(luma(box.left + delta, y) - luma(box.left - delta, y))
        val rightDiff = abs(luma(box.right - delta, y) - luma(box.right + delta, y))
        if (leftDiff >= 12) edgeHits++
        if (rightDiff >= 12) edgeHits++
        totalChecks += 2

        val grooveDiff = abs(luma(spineInnerX, y) - luma(coverMidX, y))
        if (grooveDiff >= 10) spineGrooveHits++
        spineChecks++
        y += stepY
      }

      val boundaryRatio = if (totalChecks > 0) edgeHits.toDouble() / totalChecks.toDouble() else 0.4
      val spineRatio = if (spineChecks > 0) spineGrooveHits.toDouble() / spineChecks.toDouble() else 0.3
      // If object fills almost the entire guide box cleanly, edges sit near crop border: grant solid floor
      val fillsBoxBonus = if (bw >= bitmap.width * 0.72 && bh >= bitmap.height * 0.72) 0.28 else 0.0
      return (boundaryRatio * 0.65 + spineRatio * 0.35 + fillsBoxBonus).coerceIn(0.15, 0.98)
    }
  }

  private val previewView: PreviewView = PreviewView(reactContext).apply {
    layoutParams = LayoutParams(
      ViewGroup.LayoutParams.MATCH_PARENT,
      ViewGroup.LayoutParams.MATCH_PARENT
    )
    implementationMode = PreviewView.ImplementationMode.COMPATIBLE
    scaleType = PreviewView.ScaleType.FILL_CENTER
  }

  private val mainHandler = Handler(Looper.getMainLooper())
  private var analysisExecutor: ExecutorService? = null
  private var cameraProvider: ProcessCameraProvider? = null
  private var boundCamera: Camera? = null
  private var boundPreview: Preview? = null
  private var boundAnalysis: ImageAnalysis? = null
  private var observedLifecycleOwner: LifecycleOwner? = null
  private var lifecycleObserver: LifecycleEventObserver? = null

  private val isProcessing = AtomicBoolean(false)
  @Volatile private var isDisposed = false
  @Volatile private var isActive = true
  @Volatile private var lensFacing: String = "back"
  @Volatile private var targetItem: String = "book"
  @Volatile private var torchEnabled = false
  @Volatile private var pendingBindOnLayout = false
  @Volatile private var lastAnalyzedAtMs: Long = 0L

  private fun layoutPreviewToBounds(w: Int, h: Int) {
    if (w <= 0 || h <= 0) return
    previewView.measure(
      MeasureSpec.makeMeasureSpec(w, MeasureSpec.EXACTLY),
      MeasureSpec.makeMeasureSpec(h, MeasureSpec.EXACTLY)
    )
    previewView.layout(0, 0, w, h)
  }

  private val measureAndLayoutRunnable = Runnable {
    if (width > 0 && height > 0) {
      measure(
        MeasureSpec.makeMeasureSpec(width, MeasureSpec.EXACTLY),
        MeasureSpec.makeMeasureSpec(height, MeasureSpec.EXACTLY)
      )
      layout(left, top, right, bottom)
      layoutPreviewToBounds(width, height)
    }
  }

  private val deferredBindRunnable = Runnable {
    if (!isDisposed && isAttachedToWindow && pendingBindOnLayout && width > 0 && height > 0) {
      pendingBindOnLayout = false
      bindCameraUseCases()
    }
  }

  init {
    addView(previewView)
  }

  override fun requestLayout() {
    super.requestLayout()
    post(measureAndLayoutRunnable)
  }

  override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
    super.onMeasure(widthMeasureSpec, heightMeasureSpec)
    val w = MeasureSpec.getSize(widthMeasureSpec)
    val h = MeasureSpec.getSize(heightMeasureSpec)
    if (w > 0 && h > 0) {
      previewView.measure(
        MeasureSpec.makeMeasureSpec(w, MeasureSpec.EXACTLY),
        MeasureSpec.makeMeasureSpec(h, MeasureSpec.EXACTLY)
      )
    }
  }

  override fun onLayout(changed: Boolean, left: Int, top: Int, right: Int, bottom: Int) {
    super.onLayout(changed, left, top, right, bottom)
    layoutPreviewToBounds(right - left, bottom - top)
  }

  override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
    super.onSizeChanged(w, h, oldw, oldh)
    if (w > 0 && h > 0) {
      layoutPreviewToBounds(w, h)
      if ((pendingBindOnLayout || oldw <= 0 || oldh <= 0) && isAttachedToWindow && !isDisposed) {
        pendingBindOnLayout = false
        mainHandler.removeCallbacks(deferredBindRunnable)
        mainHandler.post {
          if (!isAttachedToWindow || isDisposed) return@post
          if (cameraProvider != null) {
            bindCameraUseCases()
          } else {
            startCameraPipeline()
          }
        }
      }
    }
  }

  override fun onAttachedToWindow() {
    super.onAttachedToWindow()
    isDisposed = false
    attachLifecycleObserver()
    if (width > 0 && height > 0) {
      layoutPreviewToBounds(width, height)
    }
    startCameraPipeline()
  }

  override fun onDetachedFromWindow() {
    super.onDetachedFromWindow()
    dispose()
  }

  private fun attachLifecycleObserver() {
    detachLifecycleObserver()
    val owner = reactContext.currentActivity as? LifecycleOwner ?: return
    val observer = LifecycleEventObserver { _, event ->
      if (event == Lifecycle.Event.ON_RESUME && isAttachedToWindow && !isDisposed) {
        mainHandler.post {
          if (!isAttachedToWindow || isDisposed) return@post
          if (width > 0 && height > 0) {
            layoutPreviewToBounds(width, height)
          }
          if (boundCamera == null) {
            if (cameraProvider != null) {
              bindCameraUseCases()
            } else {
              startCameraPipeline()
            }
          } else {
            applyTorchState()
          }
        }
      }
    }
    try {
      owner.lifecycle.addObserver(observer)
      observedLifecycleOwner = owner
      lifecycleObserver = observer
    } catch (_: Exception) {
    }
  }

  private fun detachLifecycleObserver() {
    val owner = observedLifecycleOwner
    val observer = lifecycleObserver
    if (owner != null && observer != null) {
      try {
        owner.lifecycle.removeObserver(observer)
      } catch (_: Exception) {
      }
    }
    observedLifecycleOwner = null
    lifecycleObserver = null
  }

  fun setFacing(nextFacing: String?) {
    val clean = if (nextFacing == "front") "front" else "back"
    if (clean != lensFacing) {
      lensFacing = clean
      if (clean == "front") {
        torchEnabled = false
      }
      if (isAttachedToWindow && !isDisposed) {
        bindCameraUseCases()
      }
    }
  }

  fun setActive(active: Boolean) {
    isActive = active
  }

  fun setTargetItem(item: String?) {
    val clean = item?.trim()?.lowercase()?.takeIf { it.isNotEmpty() } ?: "book"
    targetItem = clean
  }

  fun setTorchEnabled(enabled: Boolean) {
    torchEnabled = enabled
    mainHandler.post {
      if (!isDisposed) {
        applyTorchState()
      }
    }
  }

  private fun applyTorchState() {
    val camera = boundCamera ?: return
    try {
      val shouldEnable = torchEnabled && lensFacing == "back" && camera.cameraInfo.hasFlashUnit()
      camera.cameraControl.enableTorch(shouldEnable)
    } catch (e: Exception) {
      Log.w("FocusLiveCameraView", "Torch update skipped: \${e.message}")
    }
  }

  private fun ensureExecutor() {
    if (analysisExecutor == null || analysisExecutor?.isShutdown == true) {
      analysisExecutor = Executors.newSingleThreadExecutor()
    }
  }

  private fun startCameraPipeline() {
    val hasPerm = ContextCompat.checkSelfPermission(
      reactContext,
      Manifest.permission.CAMERA
    ) == PackageManager.PERMISSION_GRANTED
    if (!hasPerm) {
      emitStatus(false, "Camera permission is required for hands-free verification.")
      return
    }

    ensureExecutor()
    val providerFuture = ProcessCameraProvider.getInstance(reactContext)
    providerFuture.addListener(
      {
        if (isDisposed || !isAttachedToWindow) return@addListener
        try {
          cameraProvider = providerFuture.get()
          bindCameraUseCases()
        } catch (t: Throwable) {
          Log.e("FocusLiveCameraView", "Failed to initialize CameraX: \${t.message}")
          emitStatus(false, t.message ?: "Unable to initialize live camera.")
        }
      },
      ContextCompat.getMainExecutor(reactContext)
    )
  }

  private fun unbindOwnUseCases() {
    val provider = cameraProvider
    val preview = boundPreview
    val analysis = boundAnalysis
    if (provider != null) {
      try {
        if (preview != null && analysis != null) {
          provider.unbind(preview, analysis)
        } else if (preview != null) {
          provider.unbind(preview)
        } else if (analysis != null) {
          provider.unbind(analysis)
        }
      } catch (_: Exception) {
      }
    }
    boundCamera = null
    boundPreview = null
    boundAnalysis = null
  }

  private fun bindCameraUseCases() {
    val provider = cameraProvider ?: return
    val lifecycleOwner = reactContext.currentActivity as? LifecycleOwner ?: return
    if (isDisposed || !isAttachedToWindow) return

    if (width <= 0 || height <= 0) {
      pendingBindOnLayout = true
      mainHandler.removeCallbacks(deferredBindRunnable)
      mainHandler.postDelayed(deferredBindRunnable, 160L)
      return
    }

    pendingBindOnLayout = false
    layoutPreviewToBounds(width, height)
    ensureExecutor()
    val executor = analysisExecutor ?: return

    try {
      provider.unbindAll()

      val preview = Preview.Builder().build().also {
        it.surfaceProvider = previewView.surfaceProvider
      }

      val analysis = ImageAnalysis.Builder()
        .setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST)
        .setOutputImageFormat(ImageAnalysis.OUTPUT_IMAGE_FORMAT_RGBA_8888)
        .build()

      analysis.setAnalyzer(executor) { imageProxy ->
        analyzeFrameSafely(imageProxy)
      }

      val selector = if (lensFacing == "front") {
        CameraSelector.DEFAULT_FRONT_CAMERA
      } else {
        CameraSelector.DEFAULT_BACK_CAMERA
      }

      val camera = provider.bindToLifecycle(lifecycleOwner, selector, preview, analysis)
      boundCamera = camera
      boundPreview = preview
      boundAnalysis = analysis
      applyTorchState()
      post(measureAndLayoutRunnable)
      emitStatus(true, null)
    } catch (t: Throwable) {
      Log.e("FocusLiveCameraView", "CameraX bindToLifecycle failed: \${t.message}")
      emitStatus(false, t.message ?: "Unable to start live camera stream.")
    }
  }

  private fun clampRect(rectF: RectF, maxW: Int, maxH: Int): Rect {
    val l = rectF.left.toInt().coerceIn(0, maxW - 1)
    val t = rectF.top.toInt().coerceIn(0, maxH - 1)
    val r = rectF.right.toInt().coerceIn(l + 1, maxW)
    val b = rectF.bottom.toInt().coerceIn(t + 1, maxH)
    return Rect(l, t, r, b)
  }

  private fun analyzeFrameSafely(imageProxy: ImageProxy) {
    val nowMs = SystemClock.elapsedRealtime()
    if (
      isDisposed ||
      !isActive ||
      nowMs - lastAnalyzedAtMs < 300L ||
      !isProcessing.compareAndSet(false, true)
    ) {
      try {
        imageProxy.close()
      } catch (_: Throwable) {
      }
      return
    }

    lastAnalyzedAtMs = nowMs
    val currentTarget = targetItem
    var uprightRef: Bitmap? = null
    var roiBitmap: Bitmap? = null
    var coreBitmap: Bitmap? = null
    var fullMpImage: MPImage? = null
    var roiMpImage: MPImage? = null

    try {
      ensureSharedEngines(reactContext)
      val labeler = sharedImageLabeler
      val objDetector = sharedMlkitObjDetector
      val ocrRecognizer = sharedTextRecognizer
      if (labeler == null || isDisposed) {
        return
      }

      val rawBitmap = imageProxy.toBitmap()
      val rotation = imageProxy.imageInfo.rotationDegrees
      val uprightBitmap = if (rotation != 0) {
        val matrix = Matrix().apply { postRotate(rotation.toFloat()) }
        val rotated = Bitmap.createBitmap(
          rawBitmap,
          0,
          0,
          rawBitmap.width,
          rawBitmap.height,
          matrix,
          true
        )
        if (rotated !== rawBitmap) rawBitmap.recycle()
        rotated
      } else {
        rawBitmap
      }
      uprightRef = uprightBitmap

      // Center guide-box region (78% width x 74% height)
      val cropW = (uprightBitmap.width * 0.78f).toInt().coerceAtLeast(64).coerceAtMost(uprightBitmap.width)
      val cropH = (uprightBitmap.height * 0.74f).toInt().coerceAtLeast(64).coerceAtMost(uprightBitmap.height)
      val cropLeft = ((uprightBitmap.width - cropW) / 2).coerceAtLeast(0)
      val cropTop = ((uprightBitmap.height - cropH) / 2).coerceAtLeast(0)
      val guideRect = Rect(cropLeft, cropTop, cropLeft + cropW, cropTop + cropH)
      val guideArea = (cropW * cropH).toDouble().coerceAtLeast(1.0)

      val collectedDetections = mutableListOf<BoxDetectionInfo>()

      // 1A. Full-frame MediaPipe EfficientDet-Lite2 synchronized under engineLock
      synchronized(engineLock) {
        val mpDetector = sharedMediaPipeDetector
        if (mpDetector != null && !isDisposed) {
          try {
            val builtFullMp = BitmapImageBuilder(uprightBitmap).build()
            fullMpImage = builtFullMp
            val fullRes = mpDetector.detect(builtFullMp)
            for (det in fullRes.detections()) {
              val cats = det.categories()
              if (cats.isNullOrEmpty()) continue
              val topCat = cats[0]
              val catName = (topCat.categoryName() ?: topCat.displayName() ?: "").trim().lowercase()
              if (catName.isEmpty()) continue
              val fullRect = clampRect(det.boundingBox(), uprightBitmap.width, uprightBitmap.height)
              val bw = fullRect.width().toDouble().coerceAtLeast(1.0)
              val bh = fullRect.height().toDouble().coerceAtLeast(1.0)
              val boxArea = bw * bh
              val overlap = intersectionArea(fullRect, guideRect)
              if (overlap / boxArea < 0.28 && overlap / guideArea < 0.18) continue

              val spineScore = compute3DSpineAndCoverScore(uprightBitmap, fullRect)
              val mappedRect = Rect(
                (fullRect.left - cropLeft).coerceIn(0, cropW - 1),
                (fullRect.top - cropTop).coerceIn(0, cropH - 1),
                (fullRect.right - cropLeft).coerceIn(1, cropW),
                (fullRect.bottom - cropTop).coerceIn(1, cropH)
              )
              collectedDetections.add(
                BoxDetectionInfo(
                  category = catName,
                  score = topCat.score().toDouble(),
                  aspectRatio = bw / bh,
                  areaRatio = (overlap / guideArea).coerceIn(0.03, 0.98),
                  spineStructureScore = spineScore,
                  source = "mediapipe_3d",
                  rect = mappedRect
                )
              )
            }
          } catch (t: Throwable) {
            Log.w("FocusLiveCameraView", "MediaPipe full-frame detect skipped: \${t.message}")
          } finally {
            try {
              fullMpImage?.close()
            } catch (_: Throwable) {
            }
            fullMpImage = null
          }
        }
      }

      // Crop guide ROI bitmap and release full frame immediately
      val cropped = Bitmap.createBitmap(uprightBitmap, cropLeft, cropTop, cropW, cropH)
      roiBitmap = cropped
      if (cropped !== uprightBitmap) {
        uprightBitmap.recycle()
      }
      uprightRef = null

      // 1B. ROI pass when full-frame had no strong detection
      val hasStrongFullDet = collectedDetections.any { it.score >= 0.40 }
      if (!hasStrongFullDet && !isDisposed) {
        synchronized(engineLock) {
          val mpDetector = sharedMediaPipeDetector
          if (mpDetector != null && !isDisposed) {
            try {
              val builtRoiMp = BitmapImageBuilder(cropped).build()
              roiMpImage = builtRoiMp
              val roiRes = mpDetector.detect(builtRoiMp)
              for (det in roiRes.detections()) {
                val cats = det.categories()
                if (cats.isNullOrEmpty()) continue
                val topCat = cats[0]
                val catName = (topCat.categoryName() ?: topCat.displayName() ?: "").trim().lowercase()
                if (catName.isEmpty()) continue
                val rect = clampRect(det.boundingBox(), cropped.width, cropped.height)
                val bw = rect.width().toDouble().coerceAtLeast(1.0)
                val bh = rect.height().toDouble().coerceAtLeast(1.0)
                val spineScore = compute3DSpineAndCoverScore(cropped, rect)
                collectedDetections.add(
                  BoxDetectionInfo(
                    category = catName,
                    score = topCat.score().toDouble(),
                    aspectRatio = bw / bh,
                    areaRatio = ((bw * bh) / guideArea).coerceIn(0.02, 0.98),
                    spineStructureScore = spineScore,
                    source = "mediapipe_3d",
                    rect = rect
                  )
                )
              }
            } catch (t: Throwable) {
              Log.w("FocusLiveCameraView", "MediaPipe ROI detect skipped: \${t.message}")
            } finally {
              try {
                roiMpImage?.close()
              } catch (_: Throwable) {
              }
              roiMpImage = null
            }
          }
        }
      }

      // 2. Build inner core crop so outer bedsheet borders never pollute object labels
      val bestPrimaryBox = collectedDetections
        .filter { it.areaRatio >= 0.10 }
        .maxByOrNull { it.score }
        ?.rect

      val innerCrop: Bitmap = if (bestPrimaryBox != null && bestPrimaryBox.width() >= 56 && bestPrimaryBox.height() >= 56) {
        Bitmap.createBitmap(
          cropped,
          bestPrimaryBox.left,
          bestPrimaryBox.top,
          bestPrimaryBox.width(),
          bestPrimaryBox.height()
        )
      } else {
        val coreW = (cropped.width * 0.68f).toInt().coerceAtLeast(48).coerceAtMost(cropped.width)
        val coreH = (cropped.height * 0.66f).toInt().coerceAtLeast(48).coerceAtMost(cropped.height)
        val coreL = ((cropped.width - coreW) / 2).coerceAtLeast(0)
        val coreT = ((cropped.height - coreH) / 2).coerceAtLeast(0)
        Bitmap.createBitmap(cropped, coreL, coreT, coreW, coreH)
      }
      coreBitmap = innerCrop

      // 3. Run ML Kit tasks SEQUENTIALLY on analysisExecutor before recycling Bitmaps
      //    (never invoke concurrent .process() calls on the same ImageLabeler or recycle early!)
      val roiInputImage = InputImage.fromBitmap(cropped, 0)
      val coreInputImage = InputImage.fromBitmap(innerCrop, 0)

      if (objDetector != null && !isDisposed) {
        try {
          val mlObjs = Tasks.await(objDetector.process(roiInputImage), 500L, TimeUnit.MILLISECONDS) ?: emptyList()
          for (obj in mlObjs) {
            val b = obj.boundingBox
            val clamped = Rect(
              b.left.coerceIn(0, cropped.width - 1),
              b.top.coerceIn(0, cropped.height - 1),
              b.right.coerceIn(1, cropped.width),
              b.bottom.coerceIn(1, cropped.height)
            )
            if (clamped.width() < 24 || clamped.height() < 24) continue
            val bw = clamped.width().toDouble()
            val bh = clamped.height().toDouble()
            val coarseLabel = obj.labels.firstOrNull()
            val spineScore = compute3DSpineAndCoverScore(cropped, clamped)
            collectedDetections.add(
              BoxDetectionInfo(
                category = coarseLabel?.text?.trim()?.lowercase() ?: "object",
                score = (coarseLabel?.confidence ?: 0.58f).toDouble(),
                aspectRatio = bw / bh,
                areaRatio = ((bw * bh) / guideArea).coerceIn(0.02, 0.98),
                spineStructureScore = spineScore,
                source = "mlkit_box",
                rect = clamped
              )
            )
          }
        } catch (_: Throwable) {
        }
      }

      val coreLabels: List<ImageLabel> = try {
        if (!isDisposed) Tasks.await(labeler.process(coreInputImage), 500L, TimeUnit.MILLISECONDS) ?: emptyList()
        else emptyList()
      } catch (_: Throwable) {
        emptyList()
      }

      val roiLabels: List<ImageLabel> = try {
        if (!isDisposed) Tasks.await(labeler.process(roiInputImage), 500L, TimeUnit.MILLISECONDS) ?: emptyList()
        else emptyList()
      } catch (_: Throwable) {
        emptyList()
      }

      val coreConfByText = HashMap<String, Float>()
      for (cl in coreLabels) {
        val key = cl.text.trim().lowercase()
        coreConfByText[key] = max(coreConfByText[key] ?: 0f, cl.confidence)
      }

      val mergedMap = LinkedHashMap<String, Pair<String, Float>>()
      for (cl in coreLabels) {
        val key = cl.text.trim().lowercase()
        if (key.isEmpty()) continue
        val prev = mergedMap[key]
        if (prev == null || cl.confidence > prev.second) {
          mergedMap[key] = Pair(cl.text, cl.confidence)
        }
      }
      for (rl in roiLabels) {
        val key = rl.text.trim().lowercase()
        if (key.isEmpty()) continue
        if (OUTER_MARGIN_CLOTH_LABELS.contains(key) && (coreConfByText[key] ?: 0f) < 0.48f) {
          continue
        }
        val prev = mergedMap[key]
        if (prev == null || rl.confidence > prev.second) {
          mergedMap[key] = Pair(rl.text, rl.confidence)
        }
      }
      val mergedLabels = mergedMap.values.sortedByDescending { it.second }

      // 4. Optional Play Services out-of-process OCR (degrades gracefully if module still warming up)
      var rawOcr = ""
      var ocrWords = 0
      var ocrChars = 0
      var ocrLines = 0
      if (ocrRecognizer != null && !isDisposed) {
        try {
          val visionText: Text? = Tasks.await(ocrRecognizer.process(roiInputImage), 550L, TimeUnit.MILLISECONDS)
          rawOcr = visionText?.text?.trim() ?: ""
          var inWord = false
          for (ch in rawOcr) {
            if (ch.isWhitespace()) {
              inWord = false
            } else if (!inWord && ch.isLetterOrDigit()) {
              ocrWords++
              inWord = true
            }
          }
          ocrChars = rawOcr.count { ch -> !ch.isWhitespace() }
          if (visionText != null) {
            for (block in visionText.textBlocks) {
              ocrLines += block.lines.size
            }
          }
        } catch (_: Throwable) {
        }
      }

      if (!isDisposed && isActive) {
        emitFrameResult(
          target = currentTarget,
          detections = collectedDetections,
          labels = mergedLabels,
          ocrText = rawOcr.take(240),
          ocrWordCount = ocrWords,
          ocrCharCount = ocrChars,
          ocrLineCount = ocrLines
        )
      }
    } catch (t: Throwable) {
      Log.w("FocusLiveCameraView", "Frame analysis error: \${t.message}")
    } finally {
      try {
        fullMpImage?.close()
      } catch (_: Throwable) {
      }
      try {
        roiMpImage?.close()
      } catch (_: Throwable) {
      }
      try {
        coreBitmap?.let { bmp ->
          if (bmp !== roiBitmap && !bmp.isRecycled) bmp.recycle()
        }
      } catch (_: Throwable) {
      }
      try {
        roiBitmap?.let { bmp ->
          if (!bmp.isRecycled) bmp.recycle()
        }
      } catch (_: Throwable) {
      }
      try {
        uprightRef?.let { bmp ->
          if (!bmp.isRecycled) bmp.recycle()
        }
      } catch (_: Throwable) {
      }
      isProcessing.set(false)
      try {
        imageProxy.close()
      } catch (_: Throwable) {
      }
    }
  }

  private fun emitFrameResult(
    target: String,
    detections: List<BoxDetectionInfo>,
    labels: List<Pair<String, Float>>,
    ocrText: String,
    ocrWordCount: Int,
    ocrCharCount: Int,
    ocrLineCount: Int
  ) {
    val payload = Arguments.createMap().apply {
      putString("targetItem", target)

      val detArr = Arguments.createArray()
      for (d in detections) {
        val dMap = Arguments.createMap()
        dMap.putString("category", d.category)
        dMap.putDouble("score", d.score)
        dMap.putDouble("aspectRatio", d.aspectRatio)
        dMap.putDouble("areaRatio", d.areaRatio)
        dMap.putDouble("spineStructureScore", d.spineStructureScore)
        dMap.putString("source", d.source)
        detArr.pushMap(dMap)
      }
      putArray("detections", detArr)

      val arr = Arguments.createArray()
      for ((txt, conf) in labels) {
        val itemMap = Arguments.createMap()
        itemMap.putString("text", txt)
        itemMap.putDouble("confidence", conf.toDouble())
        arr.pushMap(itemMap)
      }
      putArray("labels", arr)
      putString("ocrText", ocrText)
      putInt("ocrWordCount", ocrWordCount)
      putInt("ocrCharCount", ocrCharCount)
      putInt("ocrLineCount", ocrLineCount)
      putDouble("timestampMs", System.currentTimeMillis().toDouble())
    }

    mainHandler.post {
      if (isDisposed) return@post
      try {
        reactContext
          .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
          .emit("FocusLiveVisionFrame", payload)
      } catch (_: Exception) {
      }
    }
  }

  private fun emitStatus(ready: Boolean, error: String?) {
    val payload = Arguments.createMap().apply {
      putBoolean("ready", ready)
      if (error != null) putString("error", error)
    }
    mainHandler.post {
      if (isDisposed) return@post
      try {
        reactContext
          .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
          .emit("FocusLiveCameraStatus", payload)
      } catch (_: Exception) {
      }
    }
  }

  fun dispose() {
    if (isDisposed) return
    isDisposed = true
    isActive = false
    pendingBindOnLayout = false
    torchEnabled = false
    detachLifecycleObserver()
    mainHandler.removeCallbacksAndMessages(null)
    try {
      boundCamera?.cameraControl?.enableTorch(false)
    } catch (_: Throwable) {
    }
    unbindOwnUseCases()
    cameraProvider = null
    try {
      analysisExecutor?.shutdown()
    } catch (_: Throwable) {
    }
    analysisExecutor = null
    isProcessing.set(false)
  }
}

class FocusLiveCameraViewManager : SimpleViewManager<FocusLiveCameraView>() {
  override fun getName(): String = "FocusLiveCameraView"

  override fun createViewInstance(reactContext: ThemedReactContext): FocusLiveCameraView =
    FocusLiveCameraView(reactContext)

  @ReactProp(name = "facing")
  fun setFacing(view: FocusLiveCameraView, facing: String?) {
    view.setFacing(facing)
  }

  @ReactProp(name = "active", defaultBoolean = true)
  fun setActive(view: FocusLiveCameraView, active: Boolean) {
    view.setActive(active)
  }

  @ReactProp(name = "targetItem")
  fun setTargetItem(view: FocusLiveCameraView, targetItem: String?) {
    view.setTargetItem(targetItem)
  }

  @ReactProp(name = "torchEnabled", defaultBoolean = false)
  fun setTorchEnabled(view: FocusLiveCameraView, torchEnabled: Boolean) {
    view.setTorchEnabled(torchEnabled)
  }

  override fun onDropViewInstance(view: FocusLiveCameraView) {
    super.onDropViewInstance(view)
    view.dispose()
  }
}
`;
}

function buildKotlinNativeModulesSource(packageName, scheme) {
  return `package ${packageName}

import android.app.Activity
import android.app.ActivityManager
import android.app.AlarmManager
import android.app.Application
import android.app.KeyguardManager
import android.content.pm.ApplicationInfo
import android.content.pm.PackageManager
import android.graphics.Canvas
import android.util.Base64
import android.view.View
import android.view.WindowInsets
import android.view.WindowInsetsController
import android.view.WindowManager
import java.io.ByteArrayOutputStream
import java.util.Locale
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.media.AudioAttributes
import android.media.MediaPlayer
import android.media.RingtoneManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import android.provider.Settings
import android.util.Log
import androidx.core.content.ContextCompat
import com.facebook.react.ReactPackage
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.facebook.react.bridge.ReadableArray
import com.facebook.react.uimanager.ViewManager
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.label.ImageLabeling
import com.google.mlkit.vision.label.defaults.ImageLabelerOptions
import java.io.File
import java.lang.ref.WeakReference
import java.util.concurrent.atomic.AtomicLong

/**
 * Strictly scoped Alarm Gate exit-lock controller:
 * - Active ONLY while the AI Camera Gate alarm screen is mounted and awaiting verification.
 * - Registers its temporary ActivityLifecycleCallbacks ONLY during activateLock() and
 *   unregisters them immediately inside releaseLock() and onDestroy().
 * - Uses monotonic lockGeneration tokens so no delayed UI-thread runnable can ever re-pin
 *   or hide system bars after releaseLock() has been called.
 * - Resolves disableAlarmExitLock() ONLY AFTER stopLockTask() and system bar restoration
 *   finish on the UI thread, guaranteeing Home, Active Focus, and all other screens allow
 *   free bottom-swipe / Home / app-switching navigation.
 */
object FocusExitLockController {
  const val EXTRA_ALARM_TASK_ID = "EXTRA_ALARM_TASK_ID"
  const val EXTRA_ALARM_TOKEN = "EXTRA_ALARM_TOKEN"
  private const val ALARM_STATE_PREFS = "procrastistop_alarm_gate_state"
  private const val KEY_CONSUMED_TOKENS = "consumed_alarm_tokens"
  private const val KEY_SKIP_PREFIX = "skip_until_"

  private val lockGeneration = AtomicLong(0L)
  @Volatile var isAlarmGateLockActive: Boolean = false
  @Volatile var lockedTaskId: String = ""
  @Volatile var lockedTargetItem: String = "book"
  @Volatile var suppressUntilElapsedMs: Long = 0L
  @Volatile var isMainActivityResumed: Boolean = true
  private var currentActivityRef: WeakReference<Activity>? = null
  private var scopedLifecycleCallbacks: Application.ActivityLifecycleCallbacks? = null
  private var registeredAppRef: Application? = null

  private val mainHandler = Handler(Looper.getMainLooper())
  private var appContextRef: Context? = null

  private var activeReanchorRunnable: Runnable? = null

  private fun prefs(context: Context) =
    context.applicationContext.getSharedPreferences(ALARM_STATE_PREFS, Context.MODE_PRIVATE)

  fun isAlarmGateIntent(intent: Intent?): Boolean {
    if (intent == null) return false
    if (intent.hasExtra(EXTRA_ALARM_TASK_ID)) return true
    val data = intent.data ?: return false
    val path = data.path ?: ""
    val isCheckpoint = path.contains("checkpoint", ignoreCase = true) ||
      (data.host == "focus" && path.contains("checkpoint", ignoreCase = true))
    val isAlarm = data.getQueryParameter("alarm") == "1" || data.getQueryParameter("mode") == "gate"
    return isCheckpoint && isAlarm
  }

  fun extractTaskIdFromIntent(intent: Intent?): String {
    if (intent == null) return ""
    val extraId = intent.getStringExtra(EXTRA_ALARM_TASK_ID)
    if (!extraId.isNullOrEmpty()) return extraId
    return intent.data?.getQueryParameter("taskId") ?: ""
  }

  fun extractAlarmTokenFromIntent(intent: Intent?): String {
    if (intent == null) return ""
    val extraTok = intent.getStringExtra(EXTRA_ALARM_TOKEN)
    if (!extraTok.isNullOrEmpty()) return extraTok
    return intent.data?.getQueryParameter("alarmToken") ?: ""
  }

  fun isTaskSkippedUntilFuture(context: Context, taskId: String): Boolean {
    if (taskId.isEmpty()) return false
    val skipUntilMs = prefs(context).getLong("\$KEY_SKIP_PREFIX\$taskId", 0L)
    return skipUntilMs > System.currentTimeMillis()
  }

  fun shouldDropIncomingAlarmIntent(context: Context, incoming: Intent?): Boolean {
    if (!isAlarmGateIntent(incoming)) return false
    val nonNull = incoming!!

    // Guardrail (Fix 1): ALWAYS ignore stale alarm intents re-delivered from Android Recents
    if ((nonNull.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0) {
      return true
    }

    if (FocusSessionForegroundService.isSessionRunning) {
      return true
    }

    val token = extractAlarmTokenFromIntent(nonNull)
    if (token.isNotEmpty()) {
      val consumed = prefs(context).getStringSet(KEY_CONSUMED_TOKENS, emptySet()) ?: emptySet()
      if (consumed.contains(token)) {
        return true
      }
    }

    val taskId = extractTaskIdFromIntent(nonNull)
    if (taskId.isNotEmpty() && isTaskSkippedUntilFuture(context, taskId)) {
      return true
    }

    return false
  }

  fun markAlarmTokenHandled(context: Context, incoming: Intent?) {
    if (!isAlarmGateIntent(incoming)) return
    val token = extractAlarmTokenFromIntent(incoming)
    if (token.isEmpty()) return
    try {
      val p = prefs(context)
      val existing = p.getStringSet(KEY_CONSUMED_TOKENS, emptySet())?.toMutableSet() ?: mutableSetOf()
      if (existing.size > 40) {
        existing.clear()
      }
      existing.add(token)
      p.edit().putStringSet(KEY_CONSUMED_TOKENS, existing).apply()
    } catch (_: Throwable) {
    }
  }

  fun clearPendingAlarmIntent(
    context: Context,
    activity: Activity?,
    taskId: String,
    nextScheduledStartMs: Long
  ) {
    try {
      val p = prefs(context)
      val editor = p.edit()
      val act = activity ?: currentActivityRef?.get()
      val currentIntent = act?.intent
      val currentToken = extractAlarmTokenFromIntent(currentIntent)
      if (currentToken.isNotEmpty()) {
        val existing = p.getStringSet(KEY_CONSUMED_TOKENS, emptySet())?.toMutableSet() ?: mutableSetOf()
        if (existing.size > 40) existing.clear()
        existing.add(currentToken)
        editor.putStringSet(KEY_CONSUMED_TOKENS, existing)
      }
      if (taskId.isNotEmpty()) {
        if (nextScheduledStartMs > System.currentTimeMillis()) {
          editor.putLong("\$KEY_SKIP_PREFIX\$taskId", nextScheduledStartMs)
        } else {
          editor.remove("\$KEY_SKIP_PREFIX\$taskId")
        }
      }
      editor.commit()

      // Clear stale launch Intent extras on MainActivity immediately (setIntent(Intent()))
      if (act != null && !act.isFinishing) {
        act.runOnUiThread {
          try {
            act.intent = Intent()
          } catch (_: Throwable) {
          }
        }
      }

      // Cancel any lingering alarm notifications
      try {
        val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
        nm?.cancel(9201)
        nm?.cancel(9202)
      } catch (_: Throwable) {
      }
    } catch (e: Throwable) {
      Log.w("FocusExitLock", "clearPendingAlarmIntent skipped: \${e.message}")
    }
  }

  /**
   * Called on MainActivity.onResume strictly for:
   * 1) Dropping stale Recents alarm intents (Fix 1)
   * 2) Anti-trap safety: if AI Camera Gate lock is NOT active, defensively unpin any
   *    lingering Lock Task mode and restore normal system bars.
   * NEVER starts lock task or hides system bars here.
   */
  fun onMainActivityResumed(activity: Activity) {
    currentActivityRef = WeakReference(activity)
    appContextRef = activity.applicationContext
    isMainActivityResumed = true

    if (shouldDropIncomingAlarmIntent(activity.applicationContext, activity.intent)) {
      try {
        activity.intent = Intent()
      } catch (_: Throwable) {
      }
    } else if (isAlarmGateIntent(activity.intent)) {
      markAlarmTokenHandled(activity.applicationContext, activity.intent)
    }

    if (!isAlarmGateLockActive || FocusSessionForegroundService.isSessionRunning) {
      ensureUnlockedOnUiThread(activity)
    }
  }

  private fun isCurrentlyInLockTask(activity: Activity): Boolean {
    return try {
      val am = activity.getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
        (am?.lockTaskModeState ?: ActivityManager.LOCK_TASK_MODE_NONE) != ActivityManager.LOCK_TASK_MODE_NONE
      } else {
        @Suppress("DEPRECATION")
        am?.isInLockTaskMode == true
      }
    } catch (_: Throwable) {
      false
    }
  }

  private fun ensureUnlockedOnUiThread(activity: Activity) {
    if (!isCurrentlyInLockTask(activity)) return
    activity.runOnUiThread {
      if (isAlarmGateLockActive) return@runOnUiThread
      stopLockTaskUnconditionally(activity)
      restoreSystemBarsImmediate(activity)
      clearAlarmWindowFlagsImmediate(activity)
    }
  }

  private fun applyImmersiveStickyBarsImmediate(activity: Activity) {
    try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
        val controller = activity.window?.insetsController
        controller?.systemBarsBehavior =
          WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
        controller?.hide(WindowInsets.Type.systemBars())
      } else {
        @Suppress("DEPRECATION")
        activity.window?.decorView?.systemUiVisibility = (
          View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY or
            View.SYSTEM_UI_FLAG_HIDE_NAVIGATION or
            View.SYSTEM_UI_FLAG_FULLSCREEN or
            View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION or
            View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN or
            View.SYSTEM_UI_FLAG_LAYOUT_STABLE
          )
      }
    } catch (e: Throwable) {
      Log.w("FocusExitLock", "Immersive sticky bars skipped: \${e.message}")
    }
  }

  private fun restoreSystemBarsImmediate(activity: Activity) {
    try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
        val controller = activity.window?.insetsController
        controller?.systemBarsBehavior = WindowInsetsController.BEHAVIOR_DEFAULT
        controller?.show(WindowInsets.Type.systemBars())
      } else {
        @Suppress("DEPRECATION")
        activity.window?.decorView?.systemUiVisibility = View.SYSTEM_UI_FLAG_VISIBLE
      }
    } catch (_: Throwable) {
    }
  }

  private fun setAlarmWindowFlagsImmediate(activity: Activity) {
    try {
      // Version 11 Fix 3: Keep screen brightly awake during alarm scan and handoff to Active Focus
      activity.window?.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
        activity.setShowWhenLocked(true)
        activity.setTurnScreenOn(true)
      } else {
        @Suppress("DEPRECATION")
        activity.window?.addFlags(
          WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED or
            WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON
        )
      }
    } catch (_: Throwable) {
    }
  }

  private fun clearAlarmWindowFlagsImmediate(activity: Activity) {
    try {
      // Version 11 Fix 3: NEVER call setTurnScreenOn(false) or clear FLAG_KEEP_SCREEN_ON upon scan verification,
      // and avoid clearing showWhenLocked while keyguard is locked so Android never turns off / locks the screen
      // right as the user transitions from AI Camera Gate into Active Focus Timer.
      val km = activity.getSystemService(Context.KEYGUARD_SERVICE) as? KeyguardManager
      val isKeyguardLocked = km?.isKeyguardLocked == true
      if (!isKeyguardLocked) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
          activity.setShowWhenLocked(false)
        } else {
          @Suppress("DEPRECATION")
          activity.window?.clearFlags(WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED)
        }
      }
    } catch (_: Throwable) {
    }
  }

  fun setKeepScreenOn(activity: Activity?, keepAwake: Boolean) {
    val act = activity ?: currentActivityRef?.get() ?: return
    if (act.isFinishing || act.isDestroyed) return
    act.runOnUiThread {
      try {
        if (keepAwake) {
          act.window?.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        } else {
          act.window?.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        }
      } catch (_: Throwable) {
      }
    }
  }

  private fun stopLockTaskUnconditionally(activity: Activity) {
    try {
      activity.stopLockTask()
    } catch (_: Throwable) {
    }
  }

  private fun registerScopedAlarmCallbacks(app: Application, generation: Long) {
    unregisterScopedAlarmCallbacks()
    val callbacks = object : Application.ActivityLifecycleCallbacks {
      override fun onActivityCreated(activity: Activity, savedInstanceState: Bundle?) {
        if (activity.javaClass.simpleName == "MainActivity") {
          currentActivityRef = WeakReference(activity)
        }
      }

      override fun onActivityStarted(activity: Activity) {}

      override fun onActivityResumed(activity: Activity) {
        if (activity.javaClass.simpleName == "MainActivity") {
          currentActivityRef = WeakReference(activity)
          isMainActivityResumed = true
          if (isAlarmGateLockActive && lockGeneration.get() == generation && !FocusSessionForegroundService.isSessionRunning) {
            applyImmersiveStickyBarsImmediate(activity)
          }
        }
      }

      override fun onActivityPaused(activity: Activity) {
        if (activity.javaClass.simpleName == "MainActivity") {
          isMainActivityResumed = false
          if (isAlarmGateLockActive && lockGeneration.get() == generation && !FocusSessionForegroundService.isSessionRunning) {
            onScopedGateLeaveAttempt(activity.applicationContext, generation)
          }
        }
      }

      override fun onActivityStopped(activity: Activity) {
        if (activity.javaClass.simpleName == "MainActivity") {
          isMainActivityResumed = false
          if (isAlarmGateLockActive && lockGeneration.get() == generation && !FocusSessionForegroundService.isSessionRunning) {
            onScopedGateLeaveAttempt(activity.applicationContext, generation)
          }
        }
      }

      override fun onActivitySaveInstanceState(activity: Activity, outState: Bundle) {}

      override fun onActivityDestroyed(activity: Activity) {
        if (activity.javaClass.simpleName == "MainActivity") {
          releaseLock(activity.applicationContext, activity)
        }
      }
    }
    registeredAppRef = app
    scopedLifecycleCallbacks = callbacks
    app.registerActivityLifecycleCallbacks(callbacks)
  }

  private fun unregisterScopedAlarmCallbacks() {
    val cb = scopedLifecycleCallbacks
    val app = registeredAppRef
    scopedLifecycleCallbacks = null
    registeredAppRef = null
    if (cb != null && app != null) {
      try {
        app.unregisterActivityLifecycleCallbacks(cb)
      } catch (_: Throwable) {
      }
    }
  }

  private fun onScopedGateLeaveAttempt(context: Context, generation: Long) {
    if (!isAlarmGateLockActive || lockGeneration.get() != generation) return
    if (FocusSessionForegroundService.isSessionRunning) return
    if (SystemClock.elapsedRealtime() < suppressUntilElapsedMs) return
    bringAlarmGateToFront(context, generation)
  }

  private fun bringAlarmGateToFront(context: Context, generation: Long) {
    if (!isAlarmGateLockActive || lockGeneration.get() != generation) return
    if (FocusSessionForegroundService.isSessionRunning) return

    mainHandler.post {
      if (!isAlarmGateLockActive || lockGeneration.get() != generation) return@post
      if (FocusSessionForegroundService.isSessionRunning) return@post

      // 1. Bring existing MainActivity task directly to front without injecting a stale alarm URI
      try {
        val act = currentActivityRef?.get()
        if (act != null && !act.isFinishing) {
          val am = context.getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager
          am?.moveTaskToFront(act.taskId, ActivityManager.MOVE_TASK_WITH_HOME)
        }
      } catch (_: Throwable) {
      }

      // 2. Foreground-service-backed Activity re-anchor (no alarm=1 URI extra so Recents stays clean)
      try {
        val reanchorIntent = Intent(context, MainActivity::class.java).apply {
          addFlags(
            Intent.FLAG_ACTIVITY_NEW_TASK or
              Intent.FLAG_ACTIVITY_SINGLE_TOP or
              Intent.FLAG_ACTIVITY_REORDER_TO_FRONT or
              Intent.FLAG_ACTIVITY_NO_ANIMATION
          )
        }
        context.startActivity(reanchorIntent)
      } catch (e: Exception) {
        Log.w("FocusExitLock", "Re-anchor startActivity skipped: \${e.message}")
      }
    }
  }

  fun activateLock(context: Context, activity: Activity?, taskId: String, targetItem: String) {
    // Never activate alarm exit lock while a focus session countdown is already running
    if (FocusSessionForegroundService.isSessionRunning) return

    appContextRef = context.applicationContext
    val resolvedActivity = activity ?: currentActivityRef?.get()
    if (resolvedActivity != null) {
      currentActivityRef = WeakReference(resolvedActivity)
    }

    val myGen = lockGeneration.incrementAndGet()
    lockedTaskId = taskId
    lockedTargetItem = targetItem.ifEmpty { "book" }
    isAlarmGateLockActive = true

    val app = context.applicationContext as? Application
    if (app != null) {
      registerScopedAlarmCallbacks(app, myGen)
    }

    if (resolvedActivity != null && !resolvedActivity.isFinishing && !resolvedActivity.isDestroyed) {
      resolvedActivity.runOnUiThread {
        if (!isAlarmGateLockActive || lockGeneration.get() != myGen) return@runOnUiThread
        if (resolvedActivity.isFinishing || resolvedActivity.isDestroyed) return@runOnUiThread
        setAlarmWindowFlagsImmediate(resolvedActivity)
        applyImmersiveStickyBarsImmediate(resolvedActivity)
        try {
          if (!isCurrentlyInLockTask(resolvedActivity)) {
            resolvedActivity.startLockTask()
          }
        } catch (e: Throwable) {
          Log.w("FocusExitLock", "startLockTask skipped: \${e.message}")
        }
      }
    }

    // Start foreground re-anchor service strictly for the Alarm Gate window
    try {
      if (!FocusSessionForegroundService.isSessionRunning) {
        val svcIntent = Intent(context.applicationContext, FocusSessionForegroundService::class.java).apply {
          action = FocusSessionForegroundService.ACTION_START_ALARM_REANCHOR
        }
        ContextCompat.startForegroundService(context.applicationContext, svcIntent)
      }
    } catch (_: Throwable) {
    }

    activeReanchorRunnable?.let { mainHandler.removeCallbacks(it) }
    val runnable = object : Runnable {
      override fun run() {
        val ctx = appContextRef ?: return
        if (!isAlarmGateLockActive || lockGeneration.get() != myGen || FocusSessionForegroundService.isSessionRunning) {
          return
        }
        val nowElapsed = SystemClock.elapsedRealtime()
        if (!isMainActivityResumed && nowElapsed >= suppressUntilElapsedMs) {
          bringAlarmGateToFront(ctx, myGen)
        }
        if (isAlarmGateLockActive && lockGeneration.get() == myGen) {
          mainHandler.postDelayed(this, 240L)
        }
      }
    }
    activeReanchorRunnable = runnable
    mainHandler.postDelayed(runnable, 240L)
  }

  fun releaseLock(
    context: Context?,
    activity: Activity? = null,
    onComplete: (() -> Unit)? = null
  ) {
    // 1. Immediately invalidate generation & flip flag so ZERO queued callbacks can re-activate
    val releaseGen = lockGeneration.incrementAndGet()
    val wasActive = isAlarmGateLockActive
    isAlarmGateLockActive = false
    suppressUntilElapsedMs = 0L
    lockedTaskId = ""

    // 2. Cancel all pending re-anchor runnables and unregister scoped lifecycle callbacks
    activeReanchorRunnable?.let { mainHandler.removeCallbacks(it) }
    activeReanchorRunnable = null
    unregisterScopedAlarmCallbacks()

    // 3. Stop foreground alarm re-anchor service if not running a focus session countdown
    val ctx = context?.applicationContext ?: appContextRef
    if (ctx != null && !FocusSessionForegroundService.isSessionRunning && wasActive) {
      try {
        val stopSvc = Intent(ctx, FocusSessionForegroundService::class.java).apply {
          action = FocusSessionForegroundService.ACTION_STOP_ALARM_REANCHOR
        }
        ctx.startService(stopSvc)
      } catch (_: Throwable) {
      }
    }

    val act = activity ?: currentActivityRef?.get()
    if (act != null && !act.isFinishing && !act.isDestroyed) {
      val needsUiTeardown = wasActive || isCurrentlyInLockTask(act)
      if (!needsUiTeardown) {
        onComplete?.invoke()
        return
      }
      act.runOnUiThread {
        // Only tear down if a brand-new alarm gate didn't legitimately activate since releaseGen
        if (lockGeneration.get() == releaseGen && !isAlarmGateLockActive) {
          stopLockTaskUnconditionally(act)
          restoreSystemBarsImmediate(act)
          clearAlarmWindowFlagsImmediate(act)
        }
        onComplete?.invoke()
      }

      // Anti-trap safety: defensive second pass in case Android finished a screen-pinning
      // transition slightly after releaseLock() was invoked.
      mainHandler.postDelayed({
        if (lockGeneration.get() == releaseGen && !isAlarmGateLockActive && !act.isFinishing && !act.isDestroyed) {
          act.runOnUiThread {
            if (lockGeneration.get() == releaseGen && !isAlarmGateLockActive) {
              if (isCurrentlyInLockTask(act)) {
                stopLockTaskUnconditionally(act)
              }
              restoreSystemBarsImmediate(act)
              clearAlarmWindowFlagsImmediate(act)
            }
          }
        }
      }, 250L)
    } else {
      onComplete?.invoke()
    }
  }
}

class FocusExitLockModule(
  private val reactContext: ReactApplicationContext
) : ReactContextBaseJavaModule(reactContext) {

  override fun getName(): String = "FocusExitLock"

  @ReactMethod
  fun enableAlarmExitLock(taskId: String, targetItem: String, promise: Promise) {
    try {
      FocusExitLockController.activateLock(
        reactContext,
        reactContext.currentActivity,
        taskId,
        targetItem
      )
      promise.resolve(true)
    } catch (e: Exception) {
      promise.resolve(false)
    }
  }

  @ReactMethod
  fun disableAlarmExitLock(promise: Promise) {
    try {
      FocusExitLockController.releaseLock(reactContext, reactContext.currentActivity) {
        promise.resolve(true)
      }
    } catch (e: Exception) {
      promise.resolve(false)
    }
  }

  @ReactMethod
  fun clearPendingAlarmIntent(taskId: String, nextScheduledStartMs: Double, promise: Promise) {
    try {
      FocusExitLockController.clearPendingAlarmIntent(
        reactContext,
        reactContext.currentActivity,
        taskId,
        nextScheduledStartMs.toLong()
      )
      promise.resolve(true)
    } catch (e: Exception) {
      promise.resolve(false)
    }
  }

  @ReactMethod
  fun suppressExitLockTemporarily(durationMs: Double, promise: Promise) {
    FocusExitLockController.suppressUntilElapsedMs =
      SystemClock.elapsedRealtime() + durationMs.toLong().coerceAtLeast(1_000L)
    promise.resolve(true)
  }

  @ReactMethod
  fun setKeepScreenOn(keepAwake: Boolean, promise: Promise) {
    try {
      FocusExitLockController.setKeepScreenOn(reactContext.currentActivity, keepAwake)
      promise.resolve(true)
    } catch (_: Exception) {
      promise.resolve(false)
    }
  }
}

/**
 * Real StayFree-inspired Android App Blocker native module:
 * - Queries all launchable installed apps & real icons via <queries> LAUNCHER intent
 * - Unlocks Android 13–15 "Controlled by Restricted Setting" via direct App Info bridge
 * - Syncs UsageStatsManager + TYPE_APPLICATION_OVERLAY Focus Shield state
 */
class FocusAppBlockerModule(
  private val reactContext: ReactApplicationContext
) : ReactContextBaseJavaModule(reactContext) {

  companion object {
    private val appScanExecutor = Executors.newSingleThreadExecutor()
    private val iconBase64Cache = ConcurrentHashMap<String, String>()
  }

  init {
    FocusAppBlockerEngine.reactContextRef = reactContext
  }

  override fun getName(): String = "FocusAppBlocker"

  @ReactMethod
  fun hasUsageStatsPermission(promise: Promise) {
    promise.resolve(FocusAppBlockerEngine.hasUsageStatsPermission(reactContext))
  }

  @ReactMethod
  fun isUsageAccessRestricted(promise: Promise) {
    promise.resolve(FocusAppBlockerEngine.isUsageAccessRestrictedByOS(reactContext))
  }

  @ReactMethod
  fun canDrawOverlays(promise: Promise) {
    val allowed = Build.VERSION.SDK_INT < Build.VERSION_CODES.M || Settings.canDrawOverlays(reactContext)
    promise.resolve(allowed)
  }

  @ReactMethod
  fun openUsageAccessSettings(promise: Promise) {
    try {
      val intent = Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS).apply {
        data = Uri.parse("package:\${reactContext.packageName}")
        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      }
      try {
        reactContext.startActivity(intent)
      } catch (_: Throwable) {
        val fallback = Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS).apply {
          addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        reactContext.startActivity(fallback)
      }
      promise.resolve(true)
    } catch (_: Throwable) {
      promise.resolve(false)
    }
  }

  @ReactMethod
  fun openAppInfoSettings(promise: Promise) {
    try {
      val intent = Intent(
        Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
        Uri.parse("package:\${reactContext.packageName}")
      ).apply {
        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      }
      reactContext.startActivity(intent)
      promise.resolve(true)
    } catch (_: Throwable) {
      promise.resolve(false)
    }
  }

  @ReactMethod
  fun openOverlaySettings(promise: Promise) {
    try {
      val intent = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
        Intent(
          Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
          Uri.parse("package:\${reactContext.packageName}")
        )
      } else {
        Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).apply {
          data = Uri.parse("package:\${reactContext.packageName}")
        }
      }
      intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      reactContext.startActivity(intent)
      promise.resolve(true)
    } catch (_: Throwable) {
      promise.resolve(false)
    }
  }

  private fun classifyAppCategory(pkg: String, appInfo: ApplicationInfo?): String {
    val lower = pkg.lowercase(Locale.US)
    if (
      lower.contains("chrome") ||
      lower.contains("brave") ||
      lower.contains("firefox") ||
      lower.contains("opera") ||
      lower.contains("browser") ||
      lower.contains("sbrowser") ||
      lower.contains("duckduckgo") ||
      lower.contains("emmx")
    ) {
      return "browsers"
    }
    if (
      lower.contains("shopee") ||
      lower.contains("lazada") ||
      lower.contains("pinduoduo") ||
      lower.contains("xunmeng") ||
      lower.contains("temu") ||
      lower.contains("amazon") ||
      lower.contains("aliexpress") ||
      lower.contains("shein") ||
      lower.contains("zalora") ||
      lower.contains("ebay")
    ) {
      return "shopping"
    }
    if (
      lower.contains("orca") ||
      lower.contains("whatsapp") ||
      lower.contains("telegram") ||
      lower.contains("discord") ||
      lower.contains("viber") ||
      lower.contains("wechat") ||
      lower.contains("tencent.mm") ||
      lower.contains("signal") ||
      lower.contains("line.android")
    ) {
      return "messaging"
    }
    if (
      lower.contains("instagram") ||
      lower.contains("facebook") ||
      lower.contains("twitter") ||
      lower.contains("reddit") ||
      lower.contains("threads") ||
      lower.contains("snapchat") ||
      lower.contains("pinterest") ||
      lower.contains("tumblr") ||
      lower.contains("linkedin")
    ) {
      return "social"
    }
    if (
      lower.contains("youtube") ||
      lower.contains("musically") ||
      lower.contains("ugc.trill") ||
      lower.contains("netflix") ||
      lower.contains("twitch") ||
      lower.contains("spotify") ||
      lower.contains("bilibili") ||
      lower.contains("iqiyi") ||
      lower.contains("disney")
    ) {
      return "video"
    }

    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && appInfo != null) {
      when (appInfo.category) {
        ApplicationInfo.CATEGORY_GAME -> return "games"
        ApplicationInfo.CATEGORY_SOCIAL -> return "social"
        ApplicationInfo.CATEGORY_VIDEO, ApplicationInfo.CATEGORY_AUDIO -> return "video"
        ApplicationInfo.CATEGORY_PRODUCTIVITY -> return "productivity"
      }
    }
    return "other"
  }

  private fun encodeDrawableIconUri(pm: PackageManager, pkg: String): String? {
    iconBase64Cache[pkg]?.let { return it }
    return try {
      val drawable = pm.getApplicationIcon(pkg)
      val size = 48
      val bmp = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
      val canvas = Canvas(bmp)
      drawable.setBounds(0, 0, size, size)
      drawable.draw(canvas)
      val out = ByteArrayOutputStream()
      bmp.compress(Bitmap.CompressFormat.PNG, 85, out)
      bmp.recycle()
      val uri = "data:image/png;base64," + Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP)
      iconBase64Cache[pkg] = uri
      uri
    } catch (_: Throwable) {
      null
    }
  }

  @ReactMethod
  fun getInstalledApps(promise: Promise) {
    appScanExecutor.execute {
      try {
        val pm = reactContext.packageManager
        val mainIntent = Intent(Intent.ACTION_MAIN, null).apply {
          addCategory(Intent.CATEGORY_LAUNCHER)
        }
        val resolveList = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
          pm.queryIntentActivities(mainIntent, PackageManager.ResolveInfoFlags.of(0L))
        } else {
          @Suppress("DEPRECATION")
          pm.queryIntentActivities(mainIntent, 0)
        }

        val seenPackages = HashSet<String>()
        val items = ArrayList<Triple<String, String, String>>()
        for (ri in resolveList) {
          val pkg = ri.activityInfo?.packageName?.trim() ?: continue
          if (pkg.isEmpty() || seenPackages.contains(pkg)) continue
          if (FocusAppBlockerEngine.isProtectedPackage(reactContext, pkg)) continue
          seenPackages.add(pkg)

          val label = try {
            ri.loadLabel(pm)?.toString()?.trim()?.takeIf { it.isNotEmpty() } ?: pkg
          } catch (_: Throwable) {
            pkg
          }
          val cat = classifyAppCategory(pkg, ri.activityInfo?.applicationInfo)
          items.add(Triple(pkg, label, cat))
        }

        items.sortWith(compareBy(String.CASE_INSENSITIVE_ORDER) { it.second })

        val resultArr = Arguments.createArray()
        for ((pkg, label, cat) in items) {
          val map = Arguments.createMap().apply {
            putString("packageName", pkg)
            putString("displayName", label)
            putString("category", cat)
            encodeDrawableIconUri(pm, pkg)?.let { iconUri ->
              putString("iconUri", iconUri)
            }
          }
          resultArr.pushMap(map)
        }
        promise.resolve(resultArr)
      } catch (t: Throwable) {
        Log.e("FocusAppBlocker", "getInstalledApps failed: \${t.message}")
        promise.resolve(Arguments.createArray())
      }
    }
  }

  @ReactMethod
  fun setBlockedApps(
    packages: ReadableArray,
    active: Boolean,
    allowEmergencyExit: Boolean,
    promise: Promise
  ) {
    try {
      val list = ArrayList<String>()
      for (i in 0 until packages.size()) {
        val pkg = packages.getString(i)?.trim()
        if (!pkg.isNullOrEmpty()) {
          list.add(pkg)
        }
      }
      FocusAppBlockerEngine.reactContextRef = reactContext
      FocusAppBlockerEngine.updateBlockedPackages(list, active, allowEmergencyExit)

      if (FocusSessionForegroundService.isSessionRunning) {
        val intent = Intent(reactContext, FocusSessionForegroundService::class.java).apply {
          action = FocusSessionForegroundService.ACTION_UPDATE_BLOCKER
          putStringArrayListExtra(FocusSessionForegroundService.EXTRA_BLOCKED_PACKAGES, list)
          putExtra(FocusSessionForegroundService.EXTRA_BLOCKER_ACTIVE, active)
          putExtra(FocusSessionForegroundService.EXTRA_ALLOW_EMERGENCY_EXIT, allowEmergencyExit)
        }
        reactContext.startService(intent)
      }
      promise.resolve(true)
    } catch (_: Throwable) {
      promise.resolve(false)
    }
  }

  @ReactMethod
  fun clearBlockedApps(promise: Promise) {
    FocusAppBlockerEngine.clear()
    promise.resolve(true)
  }

  @ReactMethod
  fun consumePendingBlockedEvent(promise: Promise) {
    val pkg = FocusAppBlockerEngine.pendingBlockedPackage
    if (pkg.isNullOrEmpty()) {
      promise.resolve(null)
      return
    }
    val map = Arguments.createMap().apply {
      putString("packageName", pkg)
      putString("appName", FocusAppBlockerEngine.pendingBlockedAppName ?: pkg)
      putDouble("timestampMs", FocusAppBlockerEngine.pendingBlockedTimestampMs.toDouble())
    }
    FocusAppBlockerEngine.pendingBlockedPackage = null
    FocusAppBlockerEngine.pendingBlockedAppName = null
    promise.resolve(map)
  }
}

/**
 * Native Android OS permission bridge (Display Over Apps, Exact Alarms, Full-Screen Intents).
 */
class FocusOverlayPermissionModule(
  private val reactContext: ReactApplicationContext
) : ReactContextBaseJavaModule(reactContext) {

  override fun getName(): String = "FocusOverlayPermission"

  @ReactMethod
  fun canDrawOverlays(promise: Promise) {
    try {
      val allowed =
        Build.VERSION.SDK_INT < Build.VERSION_CODES.M || Settings.canDrawOverlays(reactContext)
      promise.resolve(allowed)
    } catch (e: Exception) {
      promise.resolve(false)
    }
  }

  @ReactMethod
  fun canScheduleExactAlarms(promise: Promise) {
    try {
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) {
        promise.resolve(true)
        return
      }
      val alarmManager = reactContext.getSystemService(Context.ALARM_SERVICE) as? AlarmManager
      promise.resolve(alarmManager?.canScheduleExactAlarms() == true)
    } catch (e: Exception) {
      promise.resolve(false)
    }
  }

  @ReactMethod
  fun canUseFullScreenIntent(promise: Promise) {
    try {
      if (Build.VERSION.SDK_INT < Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
        promise.resolve(true)
        return
      }
      val nm = reactContext.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
      promise.resolve(nm?.canUseFullScreenIntent() == true)
    } catch (e: Exception) {
      promise.resolve(false)
    }
  }

  @ReactMethod
  fun openOverlaySettings(promise: Promise) {
    try {
      val intent = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
        Intent(
          Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
          Uri.parse("package:\${reactContext.packageName}")
        )
      } else {
        Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).apply {
          data = Uri.parse("package:\${reactContext.packageName}")
        }
      }
      intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      reactContext.startActivity(intent)
      promise.resolve(true)
    } catch (e: Exception) {
      promise.reject("OPEN_OVERLAY_SETTINGS_FAILED", e.message, e)
    }
  }

  @ReactMethod
  fun openExactAlarmSettings(promise: Promise) {
    try {
      val intent = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
        Intent(
          Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM,
          Uri.parse("package:\${reactContext.packageName}")
        )
      } else {
        Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).apply {
          data = Uri.parse("package:\${reactContext.packageName}")
        }
      }
      intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      reactContext.startActivity(intent)
      promise.resolve(true)
    } catch (e: Exception) {
      promise.reject("OPEN_EXACT_ALARM_SETTINGS_FAILED", e.message, e)
    }
  }

  @ReactMethod
  fun openFullScreenIntentSettings(promise: Promise) {
    try {
      val intent = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
        Intent(
          Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT,
          Uri.parse("package:\${reactContext.packageName}")
        )
      } else {
        Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS).apply {
          data = Uri.parse("package:\${reactContext.packageName}")
        }
      }
      intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      reactContext.startActivity(intent)
      promise.resolve(true)
    } catch (e: Exception) {
      promise.reject("OPEN_FULL_SCREEN_SETTINGS_FAILED", e.message, e)
    }
  }
}

/**
 * Fallback single-shot offline vision bridge with center ROI crop.
 * Immediately deletes temp photo after inference for privacy (imagePath: null).
 */
class FocusVisionModule(
  private val reactContext: ReactApplicationContext
) : ReactContextBaseJavaModule(reactContext) {

  override fun getName(): String = "FocusVision"

  @ReactMethod
  fun labelImage(imageUri: String, promise: Promise) {
    val parsedUri = Uri.parse(imageUri)
    val tempFile = if (parsedUri.scheme == "file") {
      parsedUri.path?.let { File(it) }
    } else if (imageUri.startsWith("/")) {
      File(imageUri)
    } else {
      null
    }

    fun cleanup() {
      try {
        if (tempFile != null && tempFile.exists()) {
          tempFile.delete()
        }
      } catch (_: Exception) {
      }
    }

    var roiBitmap: Bitmap? = null
    try {
      val filePath = tempFile?.absolutePath ?: imageUri
      val decoded = BitmapFactory.decodeFile(filePath)
      val inputImage = if (decoded != null) {
        val cropW = (decoded.width * 0.68f).toInt().coerceAtLeast(64).coerceAtMost(decoded.width)
        val cropH = (decoded.height * 0.64f).toInt().coerceAtLeast(64).coerceAtMost(decoded.height)
        val left = ((decoded.width - cropW) / 2).coerceAtLeast(0)
        val top = ((decoded.height - cropH) / 2).coerceAtLeast(0)
        val cropped = Bitmap.createBitmap(decoded, left, top, cropW, cropH)
        roiBitmap = cropped
        if (cropped !== decoded) decoded.recycle()
        InputImage.fromBitmap(cropped, 0)
      } else {
        InputImage.fromFilePath(
          reactContext,
          if (parsedUri.scheme != null) parsedUri else Uri.fromFile(File(imageUri))
        )
      }

      val options = ImageLabelerOptions.Builder()
        .setConfidenceThreshold(0.45f)
        .build()
      val labeler = ImageLabeling.getClient(options)

      labeler.process(inputImage)
        .addOnSuccessListener { labels ->
          val arr = Arguments.createArray()
          for (label in labels) {
            val map = Arguments.createMap()
            map.putString("text", label.text)
            map.putDouble("confidence", label.confidence.toDouble())
            arr.pushMap(map)
          }
          try { roiBitmap?.recycle() } catch (_: Exception) {}
          cleanup()
          labeler.close()
          promise.resolve(arr)
        }
        .addOnFailureListener { e ->
          try { roiBitmap?.recycle() } catch (_: Exception) {}
          cleanup()
          labeler.close()
          promise.reject("MLKIT_LABEL_FAILED", e.message, e)
        }
    } catch (e: Exception) {
      try { roiBitmap?.recycle() } catch (_: Exception) {}
      cleanup()
      promise.reject("MLKIT_INPUT_FAILED", e.message, e)
    }
  }
}

/**
 * Native Android Alarm Audio + Vibration loop played on USAGE_ALARM while the AI Camera Gate
 * prompts the user to scan their required work item.
 */
class FocusAlarmAudioModule(
  private val reactContext: ReactApplicationContext
) : ReactContextBaseJavaModule(reactContext) {

  companion object {
    private var mediaPlayer: MediaPlayer? = null
  }

  override fun getName(): String = "FocusAlarmAudio"

  @ReactMethod
  fun startAlarm(promise: Promise) {
    try {
      stopInternal()
      val alarmUri =
        RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM)
          ?: RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE)
          ?: RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION)

      if (alarmUri != null) {
        val mp = MediaPlayer()
        mp.setAudioAttributes(
          AudioAttributes.Builder()
            .setUsage(AudioAttributes.USAGE_ALARM)
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
            .build()
        )
        mp.setDataSource(reactContext, alarmUri)
        mp.isLooping = true
        mp.prepare()
        mp.start()
        mediaPlayer = mp
      }

      val pattern = longArrayOf(0L, 450L, 350L, 450L, 600L)
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
        val vm = reactContext.getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as? VibratorManager
        vm?.defaultVibrator?.vibrate(VibrationEffect.createWaveform(pattern, 0))
      } else {
        @Suppress("DEPRECATION")
        val vib = reactContext.getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
          vib?.vibrate(VibrationEffect.createWaveform(pattern, 0))
        } else {
          @Suppress("DEPRECATION")
          vib?.vibrate(pattern, 0)
        }
      }

      promise.resolve(true)
    } catch (e: Exception) {
      promise.resolve(false)
    }
  }

  @ReactMethod
  fun stopAlarm(promise: Promise) {
    stopInternal()
    promise.resolve(true)
  }

  private fun stopInternal() {
    try {
      mediaPlayer?.apply {
        if (isPlaying) stop()
        release()
      }
    } catch (_: Exception) {
    } finally {
      mediaPlayer = null
    }

    try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
        val vm = reactContext.getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as? VibratorManager
        vm?.defaultVibrator?.cancel()
      } else {
        @Suppress("DEPRECATION")
        val vib = reactContext.getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator
        vib?.cancel()
      }
    } catch (_: Exception) {
    }
  }
}

/**
 * Native bridge controlling FocusSessionForegroundService (live background countdown +
 * 500ms App Blocker + 5-min away timeout + onTaskRemoved swipe-kill recovery).
 */
class FocusSessionServiceModule(
  private val reactContext: ReactApplicationContext
) : ReactContextBaseJavaModule(reactContext) {

  override fun getName(): String = "FocusSessionService"

  @ReactMethod
  fun startTracking(
    sessionId: String,
    taskId: String,
    taskTitle: String,
    endTimestampMs: Double,
    plannedSeconds: Int,
    deadlineMs: Double,
    blockedPackages: ReadableArray?,
    allowEmergencyExit: Boolean,
    promise: Promise
  ) {
    try {
      val pkgList = ArrayList<String>()
      if (blockedPackages != null) {
        for (i in 0 until blockedPackages.size()) {
          val p = blockedPackages.getString(i)?.trim()
          if (!p.isNullOrEmpty()) pkgList.add(p)
        }
      }
      FocusAppBlockerEngine.reactContextRef = reactContext
      val intent = Intent(reactContext, FocusSessionForegroundService::class.java).apply {
        action = FocusSessionForegroundService.ACTION_START
        putExtra(FocusSessionForegroundService.EXTRA_SESSION_ID, sessionId)
        putExtra(FocusSessionForegroundService.EXTRA_TASK_ID, taskId)
        putExtra(FocusSessionForegroundService.EXTRA_TASK_TITLE, taskTitle)
        putExtra(FocusSessionForegroundService.EXTRA_END_MS, endTimestampMs.toLong())
        putExtra(FocusSessionForegroundService.EXTRA_PLANNED_SECONDS, plannedSeconds)
        putExtra(FocusSessionForegroundService.EXTRA_DEADLINE_MS, deadlineMs.toLong())
        putStringArrayListExtra(FocusSessionForegroundService.EXTRA_BLOCKED_PACKAGES, pkgList)
        putExtra(FocusSessionForegroundService.EXTRA_ALLOW_EMERGENCY_EXIT, allowEmergencyExit)
      }
      ContextCompat.startForegroundService(reactContext, intent)
      promise.resolve(true)
    } catch (e: Exception) {
      promise.resolve(false)
    }
  }

  @ReactMethod
  fun pauseTracking(remainingSeconds: Int, promise: Promise) {
    try {
      val intent = Intent(reactContext, FocusSessionForegroundService::class.java).apply {
        action = FocusSessionForegroundService.ACTION_PAUSE
        putExtra(FocusSessionForegroundService.EXTRA_REMAINING_SECONDS, remainingSeconds)
      }
      reactContext.startService(intent)
      promise.resolve(true)
    } catch (e: Exception) {
      promise.resolve(false)
    }
  }

  @ReactMethod
  fun stopTracking(promise: Promise) {
    try {
      val intent = Intent(reactContext, FocusSessionForegroundService::class.java).apply {
        action = FocusSessionForegroundService.ACTION_STOP
      }
      reactContext.startService(intent)
      promise.resolve(true)
    } catch (e: Exception) {
      promise.resolve(false)
    }
  }

  @ReactMethod
  fun notifyAppBackgrounded(promise: Promise) {
    try {
      if (!FocusSessionForegroundService.isSessionRunning) {
        promise.resolve(false)
        return
      }
      val intent = Intent(reactContext, FocusSessionForegroundService::class.java).apply {
        action = FocusSessionForegroundService.ACTION_APP_BACKGROUNDED
      }
      reactContext.startService(intent)
      promise.resolve(true)
    } catch (e: Exception) {
      promise.resolve(false)
    }
  }

  @ReactMethod
  fun notifyAppForegrounded(promise: Promise) {
    try {
      if (!FocusSessionForegroundService.isSessionRunning) {
        promise.resolve(false)
        return
      }
      val intent = Intent(reactContext, FocusSessionForegroundService::class.java).apply {
        action = FocusSessionForegroundService.ACTION_APP_FOREGROUNDED
      }
      reactContext.startService(intent)
      promise.resolve(true)
    } catch (e: Exception) {
      promise.resolve(false)
    }
  }

  @ReactMethod
  fun consumePendingSwipeKillEvent(promise: Promise) {
    try {
      val prefs = reactContext.getSharedPreferences(
        FocusSessionForegroundService.PREFS_NAME,
        Context.MODE_PRIVATE
      )
      if (!prefs.getBoolean("pending", false)) {
        promise.resolve(null)
        return
      }
      val map = Arguments.createMap().apply {
        putString("sessionId", prefs.getString("sessionId", "") ?: "")
        putString("taskId", prefs.getString("taskId", "") ?: "")
        putString("taskTitle", prefs.getString("taskTitle", "") ?: "")
        putString("reason", prefs.getString("reason", "swipe_kill") ?: "swipe_kill")
        putDouble("terminatedAtMs", prefs.getLong("terminatedAtMs", 0L).toDouble())
        putDouble("rescheduledAtMs", prefs.getLong("rescheduledAtMs", 0L).toDouble())
        putBoolean("pastDue", prefs.getBoolean("pastDue", false))
      }
      prefs.edit().clear().apply()
      try {
        val alarmManager = reactContext.getSystemService(Context.ALARM_SERVICE) as? AlarmManager
        val flags =
          PendingIntent.FLAG_NO_CREATE or
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) PendingIntent.FLAG_IMMUTABLE else 0
        for (reqCode in intArrayOf(9101, 9102)) {
          val i = Intent(reactContext, SwipeKillAlarmReceiver::class.java)
          val pi = PendingIntent.getBroadcast(reactContext, reqCode, i, flags)
          if (pi != null) {
            alarmManager?.cancel(pi)
            pi.cancel()
          }
        }
      } catch (_: Exception) {
      }
      promise.resolve(map)
    } catch (e: Exception) {
      promise.resolve(null)
    }
  }
}

class FocusOverlayPermissionPackage : ReactPackage {
  override fun createNativeModules(reactContext: ReactApplicationContext): List<NativeModule> =
    listOf(
      FocusOverlayPermissionModule(reactContext),
      FocusExitLockModule(reactContext),
      FocusAppBlockerModule(reactContext),
      FocusVisionModule(reactContext),
      FocusAlarmAudioModule(reactContext),
      FocusSessionServiceModule(reactContext)
    )

  override fun createViewManagers(reactContext: ReactApplicationContext): List<ViewManager<*, *>> =
    listOf(FocusLiveCameraViewManager())
}
`;
}

function ensurePermission(manifest, permissionName) {
  if (!Array.isArray(manifest['uses-permission'])) {
    manifest['uses-permission'] = [];
  }
  const exists = manifest['uses-permission'].some(
    (entry) => entry?.$?.['android:name'] === permissionName,
  );
  if (!exists) {
    const entry = {
      $: { 'android:name': permissionName },
    };
    if (permissionName === 'android.permission.PACKAGE_USAGE_STATS') {
      entry.$['tools:ignore'] = 'ProtectedPermissions';
    }
    manifest['uses-permission'].push(entry);
  }
}

module.exports = function withFocusAlarm(config) {
  // 1. Add bundled offline MediaPipe Tasks Vision (EfficientDet-Lite2 3D Object Detector) +
  //    ML Kit Object Detection & Fine Labeling + CameraX 1.6.0
  //    Note: Do NOT force com.google.guava:listenablefuture:1.0 in :app.
  config = withAppBuildGradle(config, (modConfig) => {
    let contents = modConfig.modResults.contents;

    const withNoCompress = mergeContents({
      src: contents,
      tag: 'procrastistop-tflite-nocompress',
      comment: '    //',
      anchor: /android\s*\{/,
      offset: 1,
      newSrc: [
        '    aaptOptions {',
        '        noCompress "tflite"',
        '    }',
        '    androidResources {',
        '        noCompress += "tflite"',
        '    }',
      ].join('\n'),
    });
    contents = withNoCompress.contents;

    const withDeps = mergeContents({
      src: contents,
      tag: 'procrastistop-mlkit-vision',
      comment: '    //',
      anchor: /dependencies\s*\{/,
      offset: 1,
      newSrc: [
        '    implementation("com.google.mediapipe:tasks-vision:0.10.29")',
        '    implementation("com.google.mlkit:object-detection:17.0.2")',
        '    implementation("com.google.mlkit:image-labeling:17.0.9")',
        '    implementation("com.google.android.gms:play-services-mlkit-text-recognition:19.0.1")',
        '    implementation("androidx.camera:camera-core:1.6.0")',
        '    implementation("androidx.camera:camera-camera2:1.6.0")',
        '    implementation("androidx.camera:camera-lifecycle:1.6.0")',
        '    implementation("androidx.camera:camera-view:1.6.0")',
      ].join('\n'),
    });

    modConfig.modResults.contents = withDeps.contents;
    return modConfig;
  });

  // 2. AndroidManifest permissions, MainActivity flags, foreground service & receivers
  config = withAndroidManifest(config, (modConfig) => {
    const manifest = modConfig.modResults.manifest;
    if (manifest.$ && !manifest.$['xmlns:tools']) {
      manifest.$['xmlns:tools'] = 'http://schemas.android.com/tools';
    }

    for (const permission of REQUIRED_ANDROID_PERMISSIONS) {
      ensurePermission(manifest, permission);
    }

    // Play-Protect-safe <queries> intent allowing PackageManager to list all launchable user apps
    // & real icons (StayFree-style app picker) via standard launcher intent filtering.
    if (!Array.isArray(manifest.queries)) {
      manifest.queries = [];
    }
    const hasLauncherQuery = manifest.queries.some((q) =>
      Array.isArray(q?.intent) &&
      q.intent.some((it) =>
        Array.isArray(it?.category) &&
        it.category.some((c) => c?.$?.['android:name'] === 'android.intent.category.LAUNCHER'),
      ),
    );
    if (!hasLauncherQuery) {
      manifest.queries.push({
        intent: [
          {
            action: [{ $: { 'android:name': 'android.intent.action.MAIN' } }],
            category: [{ $: { 'android:name': 'android.intent.category.LAUNCHER' } }],
          },
        ],
      });
    }

    const application = manifest.application?.[0];
    if (application) {
      const activities = application.activity || [];
      const mainActivity = activities.find(
        (act) =>
          act?.$?.['android:name'] === '.MainActivity' ||
          act?.$?.['android:name']?.endsWith('.MainActivity'),
      );
      if (mainActivity && mainActivity.$) {
        mainActivity.$['android:showWhenLocked'] = 'true';
        mainActivity.$['android:turnScreenOn'] = 'true';
      }

      if (!Array.isArray(application.receiver)) {
        application.receiver = [];
      }

      if (!application.receiver.some((rec) => rec?.$?.['android:name'] === RECEIVER_NAME)) {
        application.receiver.push({
          $: {
            'android:name': RECEIVER_NAME,
            'android:enabled': 'true',
            'android:exported': 'false',
          },
          'intent-filter': [
            {
              $: { 'android:priority': '100' },
              action: [
                { $: { 'android:name': 'expo.modules.notifications.NOTIFICATION_EVENT' } },
                { $: { 'android:name': 'android.intent.action.BOOT_COMPLETED' } },
                { $: { 'android:name': 'android.intent.action.REBOOT' } },
                { $: { 'android:name': 'android.intent.action.QUICKBOOT_POWERON' } },
                { $: { 'android:name': 'com.htc.intent.action.QUICKBOOT_POWERON' } },
                { $: { 'android:name': 'android.intent.action.MY_PACKAGE_REPLACED' } },
              ],
            },
          ],
        });
      }

      if (
        !application.receiver.some((rec) => rec?.$?.['android:name'] === SWIPE_KILL_RECEIVER_NAME)
      ) {
        application.receiver.push({
          $: {
            'android:name': SWIPE_KILL_RECEIVER_NAME,
            'android:enabled': 'true',
            'android:exported': 'false',
          },
        });
      }

      if (!Array.isArray(application.service)) {
        application.service = [];
      }

      if (
        !application.service.some((svc) => svc?.$?.['android:name'] === FOREGROUND_SERVICE_NAME)
      ) {
        application.service.push({
          $: {
            'android:name': FOREGROUND_SERVICE_NAME,
            'android:enabled': 'true',
            'android:exported': 'false',
            'android:foregroundServiceType': 'specialUse',
            'android:stopWithTask': 'false',
          },
          property: [
            {
              $: {
                'android:name': 'android.app.PROPERTY_SPECIAL_USE_FGS_SUBTYPE',
                'android:value': 'focus_session_countdown',
              },
            },
          ],
        });
      }
    }

    return modConfig;
  });

  // 3. MainActivity stale Recents intent sanitization & onDestroy anti-trap lock cleanup.
  //    NO global onUserLeaveHint relaunch loops, NO app-wide gesture locks, NO global screen pinning.
  config = withMainActivity(config, (modConfig) => {
    const { language } = modConfig.modResults;
    if (language === 'kt') {
      const withImports = addImports(
        modConfig.modResults.contents,
        [
          'android.app.KeyguardManager',
          'android.content.Context',
          'android.content.Intent',
          'android.os.Build',
          'android.view.WindowManager',
        ],
        false,
      );

      // Sanitize stale Recents alarm intents BEFORE super.onCreate(null) so React/Expo Router never sees them
      let updated = mergeContents({
        src: withImports,
        tag: 'procrastistop-sanitize-launch-intent',
        comment: '    //',
        anchor: /super\.onCreate\(null\)/,
        offset: 0,
        newSrc: [
          '    if (FocusExitLockController.shouldDropIncomingAlarmIntent(applicationContext, intent)) {',
          '      setIntent(Intent())',
          '    } else {',
          '      FocusExitLockController.markAlarmTokenHandled(applicationContext, intent)',
          '    }',
        ].join('\n'),
      }).contents;

      // Only apply lockscreen wake flags when launched by an active alarm intent
      updated = mergeContents({
        src: updated,
        tag: 'procrastistop-lockscreen-flags',
        comment: '    //',
        anchor: /super\.onCreate\(null\)/,
        offset: 1,
        newSrc: [
          '    val isIncomingAlarm = intent?.data?.getQueryParameter("alarm") == "1" || intent?.data?.getQueryParameter("autoStart") == "1"',
          '    if (isIncomingAlarm) {',
          '      window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)',
          '      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {',
          '        setShowWhenLocked(true)',
          '        setTurnScreenOn(true)',
          '        val km = getSystemService(Context.KEYGUARD_SERVICE) as? KeyguardManager',
          '        km?.requestDismissKeyguard(this, null)',
          '      } else {',
          '        @Suppress("DEPRECATION")',
          '        window.addFlags(',
          '          WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED or',
          '            WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON',
          '        )',
          '      }',
          '    }',
        ].join('\n'),
      }).contents;

      if (!updated.includes('override fun onNewIntent')) {
        const lastBrace = updated.lastIndexOf('}');
        if (lastBrace !== -1) {
          const hookBlock = [
            '',
            '  override fun onNewIntent(intent: Intent) {',
            '    if (FocusExitLockController.shouldDropIncomingAlarmIntent(applicationContext, intent)) {',
            '      setIntent(Intent())',
            '      return',
            '    }',
            '    if (FocusExitLockController.isAlarmGateIntent(intent)) {',
            '      window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)',
            '    }',
            '    FocusExitLockController.markAlarmTokenHandled(applicationContext, intent)',
            '    setIntent(intent)',
            '    super.onNewIntent(intent)',
            '  }',
            '',
            '  override fun onResume() {',
            '    super.onResume()',
            '    FocusExitLockController.onMainActivityResumed(this)',
            '  }',
            '',
            '  override fun onDestroy() {',
            '    FocusExitLockController.releaseLock(applicationContext, this)',
            '    super.onDestroy()',
            '  }',
            '',
          ].join('\n');
          updated = updated.slice(0, lastBrace) + hookBlock + updated.slice(lastBrace);
        }
      }

      modConfig.modResults.contents = updated;
    }
    return modConfig;
  });

  // 4. Register FocusOverlayPermissionPackage in MainApplication.kt
  config = withMainApplication(config, (modConfig) => {
    if (modConfig.modResults.language === 'kt') {
      const merged = mergeContents({
        src: modConfig.modResults.contents,
        tag: 'procrastistop-overlay-package',
        comment: '          //',
        anchor: /PackageList\(this\)\.packages\.apply\s*\{/,
        offset: 1,
        newSrc: '          add(FocusOverlayPermissionPackage())',
      });
      modConfig.modResults.contents = merged.contents;
    }
    return modConfig;
  });

  // 5. Write native Kotlin files and bundled EfficientDet-Lite2 3D vision model
  config = withDangerousMod(config, [
    'android',
    async (modConfig) => {
      const packageName = modConfig.android?.package || 'com.procrastistop.app';
      const rawScheme = modConfig.scheme;
      const scheme = Array.isArray(rawScheme) ? rawScheme[0] : rawScheme || 'procrastistop';
      const androidRoot = modConfig.modRequest.platformProjectRoot;
      const projectRoot = modConfig.modRequest.projectRoot;

      const packagePath = path.join(
        androidRoot,
        'app',
        'src',
        'main',
        'java',
        ...packageName.split('.'),
      );
      fs.mkdirSync(packagePath, { recursive: true });

      fs.writeFileSync(
        path.join(packagePath, 'FocusAlarmNotificationsService.kt'),
        buildKotlinServiceSource(packageName, scheme),
        'utf8',
      );

      fs.writeFileSync(
        path.join(packagePath, 'FocusSessionForegroundService.kt'),
        buildKotlinForegroundServiceSource(packageName, scheme),
        'utf8',
      );

      fs.writeFileSync(
        path.join(packagePath, 'SwipeKillAlarmReceiver.kt'),
        buildKotlinSwipeKillReceiverSource(packageName, scheme),
        'utf8',
      );

      fs.writeFileSync(
        path.join(packagePath, 'FocusLiveCameraView.kt'),
        buildKotlinLiveCameraSource(packageName),
        'utf8',
      );

      fs.writeFileSync(
        path.join(packagePath, 'FocusOverlayPermissionModule.kt'),
        buildKotlinNativeModulesSource(packageName, scheme),
        'utf8',
      );

      // Ensure R8 / ProGuard in preview & release APKs never strips MediaPipe or ML Kit JNI classes
      const proguardPath = path.join(androidRoot, 'app', 'proguard-rules.pro');
      const keepRules = [
        '',
        '# ProcrastiStop MediaPipe & ML Kit Vision keep rules',
        '-keep class com.google.mediapipe.** { *; }',
        '-dontwarn com.google.mediapipe.**',
        '-keep class com.google.mlkit.** { *; }',
        '',
      ].join('\n');
      if (fs.existsSync(proguardPath)) {
        const existingRules = fs.readFileSync(proguardPath, 'utf8');
        if (!existingRules.includes('com.google.mediapipe.**')) {
          fs.writeFileSync(proguardPath, existingRules + keepRules, 'utf8');
        }
      } else {
        fs.writeFileSync(proguardPath, keepRules, 'utf8');
      }

      // Copy bundled offline MediaPipe EfficientDet-Lite2 3D Object Detector model into Android assets
      const srcModelPath = path.join(projectRoot, 'assets', 'models', 'efficientdet_lite2.tflite');
      const destAssetsDir = path.join(androidRoot, 'app', 'src', 'main', 'assets');
      fs.mkdirSync(destAssetsDir, { recursive: true });
      if (fs.existsSync(srcModelPath)) {
        fs.copyFileSync(srcModelPath, path.join(destAssetsDir, 'efficientdet_lite2.tflite'));
      } else {
        throw new Error(
          'Missing bundled 3D object detection model at assets/models/efficientdet_lite2.tflite',
        );
      }

      return modConfig;
    },
  ]);

  return config;
};
