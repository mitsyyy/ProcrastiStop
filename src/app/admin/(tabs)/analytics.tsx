import { useMemo } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppIcon } from '@/components/ui/AppIcon';
import { Card } from '@/components/ui/Card';
import { ScreenBackground } from '@/components/ui/ScreenBackground';
import { Layout, Radii, Spacing, Typography } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';
import { useAdminStore } from '@/store/adminStore';

function formatPackageShortName(pkg: string): string {
  const parts = pkg.split('.');
  const candidate =
    parts[parts.length - 1] === 'android' && parts.length >= 2
      ? parts[parts.length - 2]
      : parts[parts.length - 1] || pkg;
  return candidate.charAt(0).toUpperCase() + candidate.slice(1);
}

export default function AdminAnalyticsScreen() {
  const palette = useAppTheme();
  const insets = useSafeAreaInsets();

  const users = useAdminStore((s) => s.users);
  const sessions = useAdminStore((s) => s.sessions);

  const stats = useMemo(() => {
    const pct = (num: number, den: number) => (den > 0 ? Math.round((num / den) * 100) : 0);

    const terminal = sessions.filter((s) =>
      ['completed', 'skipped', 'missed', 'paused_timeout', 'cancelled'].includes(s.status),
    );
    const totalTerminal = terminal.length;
    const completed = terminal.filter((s) => s.status === 'completed').length;
    const pausedTimeout = terminal.filter((s) => s.status === 'paused_timeout').length;
    const skipped = terminal.filter((s) => s.status === 'skipped').length;
    const missed = terminal.filter((s) => s.status === 'missed').length;
    const cancelled = terminal.filter((s) => s.status === 'cancelled').length;

    const completionRate = pct(completed, totalTerminal);

    // Time adherence: how much of planned focus time users actually stayed focused
    const totalActualSec = sessions.reduce((acc, s) => acc + (s.actualFocusSeconds || 0), 0);
    const totalPlannedSec = terminal.reduce(
      (acc, s) => acc + Math.max(60, (s.plannedDurationMinutes || 0) * 60),
      0,
    );
    const terminalActualSec = terminal.reduce((acc, s) => acc + (s.actualFocusSeconds || 0), 0);
    const timeAdherenceRate =
      totalPlannedSec > 0 ? Math.min(100, Math.round((terminalActualSec / totalPlannedSec) * 100)) : 0;

    const avgActualMinutes =
      sessions.length > 0 ? Math.round(totalActualSec / 60 / sessions.length) : 0;
    const avgPausesPerSession =
      sessions.length > 0
        ? (sessions.reduce((acc, s) => acc + (s.pauseCount || 0), 0) / sessions.length).toFixed(1)
        : '0.0';

    // App Blocker telemetry
    const totalBlockedAttempts = sessions.reduce(
      (acc, s) => acc + (s.interruptionCount || 0),
      0,
    );
    const standardUsers = users.filter((u) => u.role !== 'admin');
    const usersWithBlockerList = standardUsers.filter(
      (u) => (u.blockedAppPackages?.length ?? 0) > 0,
    ).length;
    const blockerAdoptionRate = pct(usersWithBlockerList, standardUsers.length);

    const packageUsage = new Map<string, number>();
    for (const u of users) {
      for (const pkg of u.blockedAppPackages ?? []) {
        packageUsage.set(pkg, (packageUsage.get(pkg) ?? 0) + 1);
      }
    }
    const topBlockedApps = Array.from(packageUsage.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([pkg, count]) => ({ pkg, label: formatPackageShortName(pkg), count }));

    // AI Camera Checkpoint effectiveness
    const totalAiChecks = sessions.reduce((acc, s) => acc + (s.checkpointCount || 0), 0);
    const passedAiChecks = sessions.reduce(
      (acc, s) => acc + (s.completedCheckpointCount || 0),
      0,
    );
    const aiPassRate = pct(passedAiChecks, totalAiChecks);
    const midChecksPassed = sessions.filter((s) => s.midCheckpointPassed === true).length;
    const midChecksExpired = sessions.filter((s) => s.midCheckpointPassed === false).length;
    const midCheckTotal = midChecksPassed + midChecksExpired;
    const midCheckRate = pct(midChecksPassed, midCheckTotal);

    // Duration-Bracket Effectiveness
    const brackets = [
      {
        label: 'Short Blocks (<= 45m)',
        items: terminal.filter((s) => s.plannedDurationMinutes <= 45),
      },
      {
        label: 'Standard Blocks (46-89m)',
        items: terminal.filter(
          (s) => s.plannedDurationMinutes >= 46 && s.plannedDurationMinutes <= 89,
        ),
      },
      {
        label: 'Deep Work (90m+)',
        items: terminal.filter((s) => s.plannedDurationMinutes >= 90),
      },
    ].map((b) => {
      const done = b.items.filter((s) => s.status === 'completed').length;
      return {
        label: b.label,
        total: b.items.length,
        completed: done,
        rate: pct(done, b.items.length),
      };
    });

    // Composite App Effectiveness Index (0-100)
    let effectivenessScore = 0;
    if (totalTerminal > 0) {
      if (totalAiChecks > 0) {
        effectivenessScore = Math.round(
          completionRate * 0.5 + timeAdherenceRate * 0.25 + aiPassRate * 0.25,
        );
      } else {
        effectivenessScore = Math.round(completionRate * 0.65 + timeAdherenceRate * 0.35);
      }
    }

    const effectivenessLabel =
      totalTerminal === 0
        ? 'Awaiting Data'
        : effectivenessScore >= 80
          ? 'High Impact'
          : effectivenessScore >= 55
            ? 'Steady Impact'
            : 'Building Habit';

    return {
      totalSessions: sessions.length,
      totalTerminal,
      completed,
      pausedTimeout,
      skipped,
      missed,
      cancelled,
      completionRate,
      pausedTimeoutRate: pct(pausedTimeout, totalTerminal),
      skipRate: pct(skipped, totalTerminal),
      missRate: pct(missed, totalTerminal),
      cancelRate: pct(cancelled, totalTerminal),
      timeAdherenceRate,
      totalFocusHours: (totalActualSec / 3600).toFixed(1),
      avgActualMinutes,
      avgPausesPerSession,
      totalBlockedAttempts,
      standardUsersCount: standardUsers.length,
      usersWithBlockerList,
      blockerAdoptionRate,
      topBlockedApps,
      totalAiChecks,
      passedAiChecks,
      aiPassRate,
      midChecksPassed,
      midChecksExpired,
      midCheckTotal,
      midCheckRate,
      brackets,
      effectivenessScore,
      effectivenessLabel,
    };
  }, [users, sessions]);

  return (
    <ScreenBackground variant="surface">
      <ScrollView
        contentContainerStyle={[
          styles.scrollContent,
          {
            paddingTop: insets.top + Spacing.md,
            paddingBottom: insets.bottom + Layout.floatingNavHeight + Spacing.xxxl,
          },
        ]}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.inner}>
          {/* Compact Top Bar */}
          <View>
            <Text style={[Typography.eyebrow, { color: palette.accentMint }]}>
              App Effectiveness &amp; Impact
            </Text>
            <Text style={[Typography.h1, { color: palette.text }]}>Analytics</Text>
            <Text style={[Typography.small, { color: palette.textMuted }]}>
              Aggregated anti-procrastination impact &amp; focus effectiveness
            </Text>
          </View>

          {/* App Effectiveness Score Hero */}
          <Card style={styles.heroCard}>
            <View style={styles.rowBetween}>
              <View style={styles.flexOne}>
                <Text style={[Typography.small, { color: palette.textMuted }]}>
                  Overall Effectiveness Index
                </Text>
                <View style={styles.scoreRow}>
                  <Text style={[Typography.h1, { color: palette.accentMint, fontSize: 36 }]}>
                    {stats.totalTerminal > 0 ? stats.effectivenessScore : '—'}
                  </Text>
                  <Text style={[Typography.caption, { color: palette.textMuted }]}>/ 100</Text>
                </View>
              </View>
              <View style={[styles.badgePill, { backgroundColor: palette.sageTint }]}>
                <AppIcon name="target" size={14} color={palette.accentMint} />
                <Text
                  style={[
                    Typography.small,
                    { color: palette.accentMint, fontWeight: '700' },
                  ]}
                >
                  {stats.effectivenessLabel}
                </Text>
              </View>
            </View>

            <View style={[styles.barTrackLg, { backgroundColor: palette.surfaceMuted }]}>
              <View
                style={[
                  styles.barFill,
                  {
                    width: `${stats.totalTerminal > 0 ? Math.max(6, stats.effectivenessScore) : 0}%`,
                    backgroundColor: palette.primary,
                  },
                ]}
              />
            </View>

            <Text style={[Typography.small, { color: palette.textSecondary }]}>
              Weighted across focus completion ({stats.completionRate}%), planned-time adherence (
              {stats.timeAdherenceRate}%), and on-device AI workspace verification (
              {stats.totalAiChecks > 0 ? `${stats.aiPassRate}%` : 'n/a'}).
            </Text>
          </Card>

          {/* Key Effectiveness KPIs */}
          <View style={styles.metricGrid}>
            <Card style={styles.metricCard}>
              <Text style={[Typography.small, { color: palette.textMuted }]}>Time adherence</Text>
              <Text style={[Typography.h1, { color: palette.text }]}>
                {stats.timeAdherenceRate}%
              </Text>
              <Text style={[Typography.small, { color: palette.accentMint }]}>
                Avg {stats.avgActualMinutes}m / session
              </Text>
            </Card>

            <Card style={styles.metricCard}>
              <Text style={[Typography.small, { color: palette.textMuted }]}>
                Distractions blocked
              </Text>
              <Text style={[Typography.h1, { color: palette.text }]}>
                {stats.totalBlockedAttempts}
              </Text>
              <Text style={[Typography.small, { color: palette.accentMint }]}>
                {stats.blockerAdoptionRate}% blocker adoption
              </Text>
            </Card>

            <Card style={styles.metricCard}>
              <Text style={[Typography.small, { color: palette.textMuted }]}>AI gate pass rate</Text>
              <Text style={[Typography.h1, { color: palette.successText }]}>
                {stats.totalAiChecks > 0 ? `${stats.aiPassRate}%` : '—'}
              </Text>
              <Text style={[Typography.small, { color: palette.textMuted }]}>
                {stats.passedAiChecks} / {stats.totalAiChecks} verified
              </Text>
            </Card>

            <Card style={styles.metricCard}>
              <Text style={[Typography.small, { color: palette.textMuted }]}>Avg pauses</Text>
              <Text style={[Typography.h1, { color: palette.text }]}>
                {stats.avgPausesPerSession}
              </Text>
              <Text style={[Typography.small, { color: palette.textMuted }]}>
                {stats.totalFocusHours}h total focused
              </Text>
            </Card>
          </View>

          {/* Session Outcome Rates */}
          <Card style={styles.sectionCard}>
            <View style={styles.rowBetween}>
              <Text style={[Typography.h3, { color: palette.text }]}>Focus Session Outcomes</Text>
              <Text style={[Typography.small, { color: palette.textMuted }]}>
                {stats.totalTerminal} finished
              </Text>
            </View>
            {stats.totalTerminal > 0 ? (
              [
                {
                  label: 'Completed',
                  count: stats.completed,
                  rate: stats.completionRate,
                  color: palette.primary,
                },
                {
                  label: 'Paused Timeout',
                  count: stats.pausedTimeout,
                  rate: stats.pausedTimeoutRate,
                  color: palette.energyOrange,
                },
                {
                  label: 'Skipped',
                  count: stats.skipped,
                  rate: stats.skipRate,
                  color: palette.warning,
                },
                {
                  label: 'Missed',
                  count: stats.missed,
                  rate: stats.missRate,
                  color: palette.danger,
                },
                {
                  label: 'Cancelled',
                  count: stats.cancelled,
                  rate: stats.cancelRate,
                  color: palette.textMuted,
                },
              ].map((row) => (
                <View key={row.label} style={styles.barRow}>
                  <View style={styles.barLabelRow}>
                    <Text style={[Typography.caption, { color: palette.text }]}>{row.label}</Text>
                    <Text style={[Typography.small, { color: palette.textMuted }]}>
                      {row.count} ({row.rate}%)
                    </Text>
                  </View>
                  <View style={[styles.barTrack, { backgroundColor: palette.surfaceMuted }]}>
                    <View
                      style={[
                        styles.barFill,
                        {
                          width: `${Math.max(row.count > 0 ? 6 : 0, row.rate)}%`,
                          backgroundColor: row.color,
                        },
                      ]}
                    />
                  </View>
                </View>
              ))
            ) : (
              <Text style={[Typography.caption, { color: palette.textMuted }]}>
                No completed session telemetry yet. Metrics stream live from Firestore.
              </Text>
            )}
          </Card>

          {/* Duration-Bracket Effectiveness */}
          <Card style={styles.sectionCard}>
            <Text style={[Typography.h3, { color: palette.text }]}>
              Effectiveness by Session Length
            </Text>
            {stats.totalTerminal > 0 ? (
              stats.brackets.map((b) => (
                <View key={b.label} style={styles.barRow}>
                  <View style={styles.barLabelRow}>
                    <Text style={[Typography.caption, { color: palette.text }]}>{b.label}</Text>
                    <Text style={[Typography.small, { color: palette.textMuted }]}>
                      {b.total > 0 ? `${b.rate}% (${b.completed}/${b.total})` : 'No blocks'}
                    </Text>
                  </View>
                  <View style={[styles.barTrack, { backgroundColor: palette.surfaceMuted }]}>
                    <View
                      style={[
                        styles.barFill,
                        {
                          width: `${b.total > 0 ? Math.max(6, b.rate) : 0}%`,
                          backgroundColor: palette.accentMint,
                        },
                      ]}
                    />
                  </View>
                </View>
              ))
            ) : (
              <Text style={[Typography.caption, { color: palette.textMuted }]}>
                Compares completion rates across short, standard, and 90m+ deep work blocks.
              </Text>
            )}
          </Card>

          {/* App Blocker & Mid-Session AI Telemetry */}
          <Card style={styles.sectionCard}>
            <Text style={[Typography.h3, { color: palette.text }]}>
              Shield &amp; AI Checkpoint Performance
            </Text>

            <View style={styles.infoList}>
              <Text style={[Typography.small, { color: palette.textSecondary }]}>
                Active Blocker Lists: {stats.usersWithBlockerList} of {stats.standardUsersCount}{' '}
                standard user(s) ({stats.blockerAdoptionRate}%)
              </Text>
              <Text style={[Typography.small, { color: palette.textSecondary }]}>
                90m+ Mid-Session AI Checks:{' '}
                {stats.midCheckTotal > 0
                  ? `${stats.midCheckRate}% verified (${stats.midChecksPassed} passed, ${stats.midChecksExpired} unverified)`
                  : 'No 90m+ mid-session checks recorded yet'}
              </Text>
            </View>

            {stats.topBlockedApps.length > 0 ? (
              <View style={styles.chipSection}>
                <Text style={[Typography.small, { color: palette.textMuted }]}>
                  Most commonly restricted apps (anonymized aggregate):
                </Text>
                <View style={styles.chipsWrap}>
                  {stats.topBlockedApps.map((app) => (
                    <View
                      key={app.pkg}
                      style={[
                        styles.chip,
                        { backgroundColor: palette.surfaceMuted, borderColor: palette.border },
                      ]}
                    >
                      <Text style={[Typography.small, { color: palette.text }]}>
                        {app.label} · {app.count}
                      </Text>
                    </View>
                  ))}
                </View>
              </View>
            ) : null}
          </Card>
        </View>
      </ScrollView>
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
    gap: Spacing.lg,
  },
  flexOne: {
    flex: 1,
  },
  heroCard: {
    gap: Spacing.md,
  },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.sm,
  },
  scoreRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 6,
    marginTop: 2,
  },
  badgePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: Radii.full,
  },
  barTrackLg: {
    height: 10,
    borderRadius: 5,
    overflow: 'hidden',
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
  sectionCard: {
    gap: Spacing.md,
  },
  barRow: {
    gap: 6,
  },
  barLabelRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: Spacing.sm,
  },
  barTrack: {
    height: 8,
    borderRadius: 4,
    overflow: 'hidden',
  },
  barFill: {
    height: '100%',
    borderRadius: 4,
  },
  infoList: {
    gap: 6,
  },
  chipSection: {
    gap: Spacing.xs + 2,
  },
  chipsWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.xs,
  },
  chip: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: Radii.full,
    borderWidth: 1,
  },
});
