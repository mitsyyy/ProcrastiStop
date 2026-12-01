import { LinearGradient } from 'expo-linear-gradient';
import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { BlockerStatusCard } from '@/components/blocker/BlockerStatusCard';
import { TermsAndConditionsModal } from '@/components/legal/TermsAndConditionsModal';
import { AppHeader } from '@/components/ui/AppHeader';
import { AppIcon } from '@/components/ui/AppIcon';
import { Card } from '@/components/ui/Card';
import { Divider } from '@/components/ui/Divider';
import { EmptyState } from '@/components/ui/EmptyState';
import { ScreenBackground } from '@/components/ui/ScreenBackground';
import { SecondaryButton } from '@/components/ui/SecondaryButton';
import { SectionHeader } from '@/components/ui/SectionHeader';
import { SelectField } from '@/components/ui/SelectField';
import { TimeOfDayPicker } from '@/components/ui/TimeOfDayPicker';
import { ToggleSwitch } from '@/components/ui/ToggleSwitch';
import {
  FOCUS_DURATION_PRESETS,
  LONG_BREAK_OPTIONS,
  REMINDER_LEAD_OPTIONS,
  SHORT_BREAK_OPTIONS,
} from '@/constants/categories';
import { Layout, Radii, Spacing, Typography, type ThemeMode } from '@/constants/theme';
import { useAnalytics } from '@/features/analytics/useAnalytics';
import { BLOCKER_PERMISSION_DETAILS } from '@/features/app-blocker/blockerMeta';
import { useAppTheme } from '@/hooks/useAppTheme';
import {
  openAppSystemSettings,
  requestNotificationPermission,
  sendTestLocalNotification,
} from '@/services/notifications/notificationService';
import { useBlockerStore } from '@/store/blockerStore';
import { useFocusStore } from '@/store/focusStore';
import { useSettingsStore } from '@/store/settingsStore';
import { formatMinutesAsDuration, formatShortDate } from '@/utils/date';

const THEME_OPTIONS: { value: ThemeMode; label: string }[] = [
  { value: 'dark', label: 'Dark' },
  { value: 'light', label: 'Light' },
  { value: 'system', label: 'System' },
];

const DAILY_NUDGE_OPTIONS = [3, 4, 5, 6] as const;

export default function ProfileScreen() {
  const palette = useAppTheme();
  const insets = useSafeAreaInsets();
  const [termsModalVisible, setTermsModalVisible] = useState(false);

  const user = useSettingsStore((s) => s.user);
  const preferences = useSettingsStore((s) => s.preferences);
  const updatePreferences = useSettingsStore((s) => s.updatePreferences);
  const signOut = useSettingsStore((s) => s.signOut);
  const showToast = useSettingsStore((s) => s.showToast);

  const sessions = useFocusStore((s) => s.sessions);
  const permissions = useBlockerStore((s) => s.permissions);
  const requestPermission = useBlockerStore((s) => s.requestPermission);
  const openAppInfoSettings = useBlockerStore((s) => s.openAppInfoSettings);

  const { summary } = useAnalytics();

  const maxDailyMins = Math.max(
    45,
    ...(summary?.dailyBreakdown.map((d) => d.minutes) ?? [45]),
  );
  const todayIndex = (new Date().getDay() + 6) % 7;
  const maxCategoryMins = Math.max(
    30,
    ...(summary?.categoryBreakdown.map((c) => c.minutes) ?? [45]),
  );

  const handleSignOut = async () => {
    await signOut();
    showToast('Signed out.', 'info');
    router.replace('/(auth)/login');
  };

  return (
    <ScreenBackground variant="surface">
      <ScrollView
        contentContainerStyle={[
          styles.scrollContent,
          {
            paddingTop: insets.top + Spacing.xs,
            paddingBottom: insets.bottom + Layout.floatingNavHeight + Spacing.xxxl,
          },
        ]}
        showsVerticalScrollIndicator={false}
        showsHorizontalScrollIndicator={false}
      >
        <View style={styles.inner}>
          <AppHeader
            title="Profile & Progress"
            subtitle="Your focus history, analytics, and preferences."
          />

          {/* Profile Identity Card */}
          <LinearGradient
            colors={
              palette.mode === 'dark'
                ? ['rgba(41, 148, 97, 0.56)', 'rgba(255, 255, 255, 0.08)']
                : ['#315b46', '#244536']
            }
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={[styles.profileCard, { borderColor: palette.border }]}
          >
            <View style={styles.avatar}>
              <Text style={[Typography.h3, { color: '#ffffff' }]}>
                {user?.initials ?? 'PS'}
              </Text>
            </View>
            <View style={styles.profileCopy}>
              <Text style={[Typography.h3, { color: '#ffffff' }]}>
                {user?.displayName ?? 'User'}
              </Text>
              <Text style={[Typography.small, { color: 'rgba(255,255,255,0.72)' }]}>
                {user?.email ?? 'Not signed in'}
              </Text>
              <View style={styles.accountTag}>
                <Text style={[Typography.small, { color: '#ffffff', fontSize: 10 }]}>
                  {user?.emailVerified ? 'Verified Account · Firebase Sync' : 'Firebase Account'}
                </Text>
              </View>
            </View>
          </LinearGradient>

          {/* Streak Summary Banner */}
          <Card style={styles.streakCard}>
            <View style={styles.streakRow}>
              <View style={[styles.streakIcon, { backgroundColor: palette.sageTint }]}>
                <AppIcon name="target" size={18} color={palette.accentMint} />
              </View>
              <View style={styles.streakCopy}>
                <Text style={[Typography.bodySemiBold, { color: palette.text }]}>
                  {summary?.currentStreakDays ?? 0} day focus streak
                </Text>
                <Text style={[Typography.small, { color: palette.textMuted }]}>
                  Longest recorded streak: {summary?.longestStreakDays ?? 0} days
                </Text>
              </View>
            </View>
          </Card>

          {/* Analytics & History */}
          <View style={styles.section}>
            <SectionHeader
              title="Analytics"
              eyebrow="Productivity Summary"
              rightMeta={`+${summary?.weeklyTrendPercent ?? 0}% this week`}
            />

            <View style={styles.metricGrid}>
              <Card style={styles.metricCard}>
                <Text style={[Typography.small, { color: palette.textMuted }]}>Total focused</Text>
                <Text style={[Typography.h2, { color: palette.text }]}>
                  {formatMinutesAsDuration(summary?.totalFocusedMinutes ?? 0)}
                </Text>
              </Card>
              <Card style={styles.metricCard}>
                <Text style={[Typography.small, { color: palette.textMuted }]}>
                  Completed sessions
                </Text>
                <Text style={[Typography.h2, { color: palette.text }]}>
                  {summary?.completedSessionsCount ?? 0}
                </Text>
              </Card>
              <Card style={styles.metricCard}>
                <Text style={[Typography.small, { color: palette.textMuted }]}>Avg. session</Text>
                <Text style={[Typography.h2, { color: palette.text }]}>
                  {summary?.averageSessionMinutes ?? 0}m
                </Text>
              </Card>
              <Card style={styles.metricCard}>
                <Text style={[Typography.small, { color: palette.textMuted }]}>Tasks done</Text>
                <Text style={[Typography.h2, { color: palette.text }]}>
                  {summary?.tasksCompletedCount ?? 0}/{summary?.tasksTotalCount ?? 0}
                </Text>
              </Card>
            </View>

            {/* 7-day bar breakdown */}
            <Card style={styles.chartCard}>
              <View style={styles.chartHeader}>
                <Text style={[Typography.bodySemiBold, { color: palette.text }]}>
                  Weekly focus distribution
                </Text>
                <Text style={[Typography.small, { color: palette.accentMint }]}>
                  {formatMinutesAsDuration(summary?.weekFocusedMinutes ?? 0)}
                </Text>
              </View>
              <View style={styles.barChart}>
                {(summary?.dailyBreakdown ?? []).map((point, idx) => {
                  const isToday = idx === todayIndex;
                  const pct =
                    point.minutes > 0
                      ? Math.max(16, Math.round((point.minutes / maxDailyMins) * 100))
                      : 10;
                  return (
                    <View key={`${point.dateKey}-${idx}`} style={styles.barCol}>
                      <Text
                        numberOfLines={1}
                        adjustsFontSizeToFit
                        minimumFontScale={0.75}
                        style={[
                          Typography.small,
                          styles.barValueLabel,
                          {
                            color: isToday ? palette.energyOrange : palette.textMuted,
                            fontWeight: isToday ? '700' : '500',
                          },
                        ]}
                      >
                        {point.minutes > 0 ? `${point.minutes}m` : isToday ? '0m' : ' '}
                      </Text>
                      <View style={styles.barTrack}>
                        {isToday ? (
                          <LinearGradient
                            colors={palette.energyGradient}
                            style={[styles.barItem, { height: `${pct}%` }]}
                          />
                        ) : (
                          <View
                            style={[
                              styles.barItem,
                              {
                                height: `${pct}%`,
                                backgroundColor:
                                  point.minutes > 0
                                    ? palette.mode === 'dark'
                                      ? 'rgba(85, 221, 160, 0.36)'
                                      : palette.primary
                                    : palette.mode === 'dark'
                                      ? 'rgba(255,255,255,0.16)'
                                      : palette.sageTint,
                              },
                            ]}
                          />
                        )}
                      </View>
                      <Text
                        numberOfLines={1}
                        style={[
                          Typography.small,
                          styles.dayAxisLabel,
                          {
                            color: isToday ? palette.energyOrange : palette.textMuted,
                            fontWeight: isToday ? '800' : '600',
                          },
                        ]}
                      >
                        {point.dayLabel}
                      </Text>
                    </View>
                  );
                })}
              </View>
            </Card>

            {/* Category breakdown */}
            {(summary?.categoryBreakdown.length ?? 0) > 0 ? (
              <Card style={styles.categoryCard}>
                <Text style={[Typography.bodySemiBold, { color: palette.text, marginBottom: 8 }]}>
                  Focus by category
                </Text>
                <View style={styles.catList}>
                  {summary!.categoryBreakdown.slice(0, 5).map((cat) => {
                    const widthPct = Math.max(
                      8,
                      Math.round((cat.minutes / maxCategoryMins) * 100),
                    );
                    return (
                      <View key={cat.category} style={styles.catRow}>
                        <View style={styles.catLabelRow}>
                          <Text style={[Typography.caption, { color: palette.text }]}>
                            {cat.category} ({cat.taskCount} tasks)
                          </Text>
                          <Text style={[Typography.small, { color: palette.textMuted }]}>
                            {formatMinutesAsDuration(cat.minutes)}
                          </Text>
                        </View>
                        <View style={[styles.track, { backgroundColor: palette.surfaceMuted }]}>
                          <View
                            style={[
                              styles.fill,
                              {
                                width: `${widthPct}%`,
                                backgroundColor: palette.primary,
                              },
                            ]}
                          />
                        </View>
                      </View>
                    );
                  })}
                </View>
              </Card>
            ) : null}
          </View>

          {/* Past Focus Sessions History */}
          <View style={styles.section}>
            <SectionHeader
              title="Session History"
              rightMeta={`${sessions.length} recorded`}
            />
            <Card noPadding>
              {sessions.length > 0 ? (
                <View style={styles.historyPad}>
                  {sessions.slice(0, 8).map((item, idx, arr) => {
                    const isCompleted = item.status === 'completed';
                    const isSkipped = item.status === 'skipped';
                    return (
                      <View
                        key={item.id}
                        style={[
                          styles.historyRow,
                          idx < arr.length - 1 && {
                            borderBottomWidth: StyleSheet.hairlineWidth,
                            borderBottomColor: palette.borderSubtle,
                          },
                        ]}
                      >
                        <View
                          style={[
                            styles.historyIcon,
                            {
                              backgroundColor: isCompleted
                                ? palette.successSoft
                                : isSkipped
                                  ? palette.warningSoft
                                  : palette.dangerSoft,
                            },
                          ]}
                        >
                          <AppIcon
                            name={isCompleted ? 'check' : isSkipped ? 'clock' : 'close'}
                            size={15}
                            color={
                              isCompleted
                                ? palette.successText
                                : isSkipped
                                  ? palette.warningText
                                  : palette.dangerText
                            }
                          />
                        </View>
                        <View style={styles.historyCopy}>
                          <Text style={[Typography.bodySemiBold, { color: palette.text }]} numberOfLines={1}>
                            {item.taskTitleSnapshot}
                          </Text>
                          <Text style={[Typography.small, { color: palette.textMuted }]}>
                            {Math.round(item.actualFocusSeconds / 60)}m focused ·{' '}
                            {item.pauseCount} pause{item.pauseCount === 1 ? '' : 's'} ·{' '}
                            {item.completedCheckpointCount}/{item.checkpointCount} checkpoints
                          </Text>
                        </View>
                        <View style={styles.historyRight}>
                          <Text
                            style={[
                              Typography.small,
                              {
                                color: isCompleted
                                  ? palette.successText
                                  : isSkipped
                                    ? palette.warningText
                                    : palette.dangerText,
                                fontWeight: '700',
                              },
                            ]}
                          >
                            {item.status}
                          </Text>
                          {item.startedAt ? (
                            <Text style={[Typography.small, { color: palette.textMuted }]}>
                              {formatShortDate(item.startedAt)}
                            </Text>
                          ) : null}
                        </View>
                      </View>
                    );
                  })}
                </View>
              ) : (
                <EmptyState
                  icon="clock"
                  title="No sessions recorded yet"
                  description="Complete a focus session to see your focused minutes and checkpoint history here."
                />
              )}
            </Card>
          </View>

          {/* Preferences & Permissions */}
          <View style={styles.section}>
            <SectionHeader title="Preferences" />
            <Card style={styles.prefsCard}>
              <View style={styles.prefGrid}>
                <SelectField
                  label="Default focus duration"
                  value={String(preferences.focusDefaultMinutes)}
                  options={FOCUS_DURATION_PRESETS.map((m) => ({
                    label: `${m} minutes`,
                    value: String(m),
                  }))}
                  onChange={(v) => void updatePreferences({ focusDefaultMinutes: Number(v) })}
                  icon="clock"
                />

                <View style={styles.twoCol}>
                  <SelectField
                    label="Short break"
                    value={String(preferences.shortBreakMinutes)}
                    options={SHORT_BREAK_OPTIONS.map((m) => ({
                      label: `${m} min`,
                      value: String(m),
                    }))}
                    onChange={(v) => void updatePreferences({ shortBreakMinutes: Number(v) })}
                    containerStyle={styles.flexOne}
                  />
                  <SelectField
                    label="Long break"
                    value={String(preferences.longBreakMinutes)}
                    options={LONG_BREAK_OPTIONS.map((m) => ({
                      label: `${m} min`,
                      value: String(m),
                    }))}
                    onChange={(v) => void updatePreferences({ longBreakMinutes: Number(v) })}
                    containerStyle={styles.flexOne}
                  />
                </View>

                <SelectField
                  label="Reminder lead time"
                  value={String(preferences.remindBeforeSessionMinutes)}
                  options={REMINDER_LEAD_OPTIONS.map((m) => ({
                    label: `${m} minutes before session`,
                    value: String(m),
                  }))}
                  onChange={(v) =>
                    void updatePreferences({ remindBeforeSessionMinutes: Number(v) })
                  }
                  icon="bell"
                />

                <TimeOfDayPicker
                  label="Default daily focus session start"
                  value={preferences.defaultDailySessionStartTime ?? '19:00'}
                  onChange={(nextHHmm) =>
                    void updatePreferences({ defaultDailySessionStartTime: nextHHmm })
                  }
                  helperText="Default start time used for new tasks and daily auto-escalation."
                />

                <View style={styles.themeBlock}>
                  <Text
                    style={[Typography.caption, { color: palette.textSecondary, fontWeight: '600' }]}
                  >
                    Default free-will reminders per day (min 3)
                  </Text>
                  <View
                    style={[
                      styles.segmented,
                      { backgroundColor: palette.surfaceMuted, borderColor: palette.border },
                    ]}
                  >
                    {DAILY_NUDGE_OPTIONS.map((count) => {
                      const active = (preferences.defaultDailyReminderCount ?? 3) === count;
                      return (
                        <Pressable
                          key={count}
                          onPress={() =>
                            void updatePreferences({ defaultDailyReminderCount: count })
                          }
                          style={[
                            styles.segBtn,
                            active && { backgroundColor: palette.surfaceGlassStrong },
                          ]}
                        >
                          <Text
                            style={[
                              Typography.caption,
                              {
                                color: active ? palette.accentMint : palette.textMuted,
                                fontWeight: active ? '700' : '600',
                              },
                            ]}
                          >
                            {count}× / day
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                </View>
              </View>

              <Divider />

              <View style={styles.switchRow}>
                <View style={styles.switchCopy}>
                  <Text style={[Typography.bodySemiBold, { color: palette.text }]}>
                    Notifications & reminders
                  </Text>
                  <Text style={[Typography.small, { color: palette.textMuted }]}>
                    Local session completion & deadline alerts
                  </Text>
                </View>
                <ToggleSwitch
                  value={preferences.notificationsEnabled}
                  onValueChange={(v) => {
                    void updatePreferences({ notificationsEnabled: v });
                    if (v) {
                      void requestNotificationPermission().then((perm) => {
                        if (perm.status !== 'granted' && perm.status !== 'unavailable') {
                          showToast(
                            perm.canAskAgain
                              ? 'Allow notifications to receive focus completion alerts.'
                              : 'Enable notifications in Android Settings.',
                            'warning',
                          );
                        }
                      });
                    }
                  }}
                />
              </View>

              <SecondaryButton
                title="Send Test Notification (3s)"
                icon="bell"
                fullWidth
                onPress={() => {
                  void sendTestLocalNotification(3).then((res) => {
                    if (res.scheduled) {
                      showToast('Test notification will arrive in 3 seconds.', 'success');
                    } else if (res.permissionStatus === 'denied' && !res.canAskAgain) {
                      showToast('Notifications blocked in Settings — opening Settings.', 'warning');
                      void openAppSystemSettings();
                    } else {
                      showToast(res.reason ?? 'Unable to schedule notification.', 'warning');
                    }
                  });
                }}
              />

              <Divider />

              <View style={styles.switchRow}>
                <View style={styles.switchCopy}>
                  <Text style={[Typography.bodySemiBold, { color: palette.text }]}>
                    Camera checkpoints by default
                  </Text>
                  <Text style={[Typography.small, { color: palette.textMuted }]}>
                    Images stay private & unsaved
                  </Text>
                </View>
                <ToggleSwitch
                  value={preferences.checkpointEnabled}
                  onValueChange={(v) => void updatePreferences({ checkpointEnabled: v })}
                />
              </View>

              <Divider />

              <View style={styles.themeBlock}>
                <Text style={[Typography.caption, { color: palette.textSecondary, fontWeight: '600' }]}>
                  Appearance
                </Text>
                <View
                  style={[
                    styles.segmented,
                    { backgroundColor: palette.surfaceMuted, borderColor: palette.border },
                  ]}
                >
                  {THEME_OPTIONS.map((opt) => {
                    const active = preferences.theme === opt.value;
                    return (
                      <Pressable
                        key={opt.value}
                        onPress={() => void updatePreferences({ theme: opt.value })}
                        style={[
                          styles.segBtn,
                          active && { backgroundColor: palette.surfaceGlassStrong },
                        ]}
                      >
                        <Text
                          style={[
                            Typography.caption,
                            {
                              color: active ? palette.accentMint : palette.textMuted,
                              fontWeight: active ? '700' : '600',
                            },
                          ]}
                        >
                          {opt.label}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              </View>
            </Card>
          </View>

          {/* Blocker Permissions Quick Status */}
          <View style={styles.section}>
            <SectionHeader title="Blocker Permissions" eyebrow="Android App Blocker" />
            <View style={styles.permList}>
              {BLOCKER_PERMISSION_DETAILS.map((meta) => (
                <BlockerStatusCard
                  key={meta.kind}
                  kind={meta.kind}
                  title={meta.title}
                  description={meta.description}
                  settingPath={meta.androidSettingLabel}
                  status={permissions[meta.kind]}
                  usageAccessRestricted={
                    meta.kind === 'usageAccess' && Boolean(permissions.usageAccessRestricted)
                  }
                  onRequest={() => void requestPermission(meta.kind)}
                  onOpenAppInfo={() => void openAppInfoSettings()}
                />
              ))}
            </View>
          </View>

          {/* Legal, Onboarding & Account Actions */}
          <View style={styles.actionsSection}>
            <Card noPadding>
              <Pressable
                onPress={() => setTermsModalVisible(true)}
                accessibilityRole="button"
                accessibilityLabel="View Terms and Conditions"
                style={styles.menuItemRow}
              >
                <View style={[styles.menuItemIcon, { backgroundColor: palette.sageTint }]}>
                  <AppIcon name="shield" size={18} color={palette.accentMint} />
                </View>
                <View style={styles.menuItemCopy}>
                  <Text style={[Typography.bodySemiBold, { color: palette.text }]}>
                    Terms &amp; Conditions
                  </Text>
                  <Text style={[Typography.small, { color: palette.textMuted }]}>
                    App purpose, camera privacy guarantee &amp; Firebase storage
                  </Text>
                </View>
                <AppIcon name="chevron" size={18} color={palette.textMuted} />
              </Pressable>
            </Card>

            <SecondaryButton
              title="Preview Welcome Onboarding"
              icon="spark"
              onPress={() => router.push('/?preview=1')}
              fullWidth
            />
            <SecondaryButton
              title="Sign Out"
              icon="logout"
              variant="dangerOutline"
              onPress={handleSignOut}
              fullWidth
            />
            <Text style={[Typography.small, styles.versionText, { color: palette.textMuted }]}>
              ProcrastiStop · Live Firebase Cloud Sync
            </Text>
          </View>
        </View>
      </ScrollView>

      <TermsAndConditionsModal
        visible={termsModalVisible}
        onClose={() => setTermsModalVisible(false)}
      />
    </ScreenBackground>
  );
}

const styles = StyleSheet.create({
  scrollContent: {
    paddingHorizontal: Spacing.xl,
    alignItems: 'center',
  },
  inner: {
    width: '100%',
    maxWidth: Layout.maxContentWidth,
  },
  profileCard: {
    borderRadius: Radii.lg,
    borderWidth: 1,
    padding: Spacing.lg,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
  },
  avatar: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: 'rgba(255,255,255,0.18)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  profileCopy: {
    flex: 1,
    gap: 2,
  },
  accountTag: {
    marginTop: 4,
    alignSelf: 'flex-start',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: Radii.full,
    backgroundColor: 'rgba(255,255,255,0.14)',
  },
  streakCard: {
    marginTop: Spacing.md,
  },
  streakRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
  },
  streakIcon: {
    width: 38,
    height: 38,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  streakCopy: {
    flex: 1,
    gap: 2,
  },
  section: {
    marginTop: Spacing.xxl,
  },
  metricGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.md,
  },
  metricCard: {
    width: '47%',
    flexGrow: 1,
    gap: 4,
  },
  chartCard: {
    marginTop: Spacing.md,
  },
  chartHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: Spacing.md,
  },
  barChart: {
    height: 146,
    flexDirection: 'row',
    alignItems: 'stretch',
    width: '100%',
  },
  barCol: {
    flex: 1,
    minWidth: 0,
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 6,
  },
  barValueLabel: {
    fontSize: 9,
    width: '100%',
    textAlign: 'center',
  },
  barTrack: {
    flex: 1,
    width: '100%',
    alignItems: 'center',
    justifyContent: 'flex-end',
  },
  barItem: {
    width: 14,
    borderRadius: 6,
    minHeight: 8,
  },
  dayAxisLabel: {
    width: '100%',
    textAlign: 'center',
    fontWeight: '600',
  },
  categoryCard: {
    marginTop: Spacing.md,
  },
  catList: {
    gap: Spacing.md,
  },
  catRow: {
    gap: 5,
  },
  catLabelRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  track: {
    height: 7,
    borderRadius: 4,
    overflow: 'hidden',
  },
  fill: {
    height: '100%',
    borderRadius: 4,
  },
  historyPad: {
    paddingHorizontal: Spacing.lg,
  },
  historyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
    paddingVertical: Spacing.md,
  },
  historyIcon: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  historyCopy: {
    flex: 1,
    gap: 2,
  },
  historyRight: {
    alignItems: 'flex-end',
    gap: 2,
  },
  prefsCard: {
    gap: Spacing.md,
  },
  prefGrid: {
    gap: Spacing.md,
  },
  twoCol: {
    flexDirection: 'row',
    gap: Spacing.md,
  },
  flexOne: {
    flex: 1,
  },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.md,
  },
  switchCopy: {
    flex: 1,
    gap: 2,
  },
  themeBlock: {
    gap: 8,
  },
  segmented: {
    flexDirection: 'row',
    padding: 4,
    borderRadius: Radii.md,
    borderWidth: 1,
    gap: 6,
  },
  segBtn: {
    flex: 1,
    minHeight: 38,
    borderRadius: Radii.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  permList: {
    gap: Spacing.md,
  },
  actionsSection: {
    marginTop: Spacing.xxl,
    gap: Spacing.md,
  },
  menuItemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
    paddingHorizontal: Spacing.lg,
    paddingVertical: Spacing.md + 2,
  },
  menuItemIcon: {
    width: 38,
    height: 38,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  menuItemCopy: {
    flex: 1,
    gap: 2,
  },
  versionText: {
    textAlign: 'center',
    marginTop: Spacing.sm,
  },
});
