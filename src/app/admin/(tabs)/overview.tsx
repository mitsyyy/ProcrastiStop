import { router } from 'expo-router';
import { useMemo } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppIcon } from '@/components/ui/AppIcon';
import { Card } from '@/components/ui/Card';
import { IconButton } from '@/components/ui/IconButton';
import { ScreenBackground } from '@/components/ui/ScreenBackground';
import { Layout, Radii, Spacing, Typography } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';
import { useAdminStore } from '@/store/adminStore';
import { useFocusStore } from '@/store/focusStore';
import { useSettingsStore } from '@/store/settingsStore';

export default function AdminOverviewScreen() {
  const palette = useAppTheme();
  const insets = useSafeAreaInsets();

  const currentUser = useSettingsStore((s) => s.user);
  const globalPolicy = useSettingsStore((s) => s.globalPolicy);
  const activeSession = useFocusStore((s) => s.activeSession);

  const users = useAdminStore((s) => s.users);
  const sessions = useAdminStore((s) => s.sessions);
  const auditLogs = useAdminStore((s) => s.auditLogs);
  const streamError = useAdminStore((s) => s.streamError);

  const metrics = useMemo(() => {
    const terminal = sessions.filter((s) =>
      ['completed', 'skipped', 'missed', 'paused_timeout', 'cancelled'].includes(s.status),
    );
    const totalTerminal = terminal.length;
    const completed = terminal.filter((s) => s.status === 'completed').length;

    const totalSeconds = sessions.reduce((acc, s) => acc + (s.actualFocusSeconds || 0), 0);
    const totalFocusHours = (totalSeconds / 3600).toFixed(1);
    const totalBlockedAttempts = sessions.reduce(
      (acc, s) => acc + (s.interruptionCount || 0),
      0,
    );

    const pct = (count: number, total: number) =>
      total > 0 ? Math.round((count / total) * 100) : 0;

    const standardUsersCount = users.filter((u) => u.role !== 'admin').length;
    const adminUsersCount = users.filter((u) => u.role === 'admin').length;
    const activeAccountsCount = users.filter((u) => u.accountStatus !== 'disabled').length;
    const verifiedAccountsCount = users.filter((u) => u.emailVerified).length;

    return {
      totalUsers: users.length,
      activeAccountsCount,
      verifiedAccountsCount,
      standardUsersCount,
      adminUsersCount,
      totalFocusHours,
      totalSessions: sessions.length,
      totalTerminal,
      completed,
      completionRate: pct(completed, totalTerminal),
      totalBlockedAttempts,
    };
  }, [users, sessions]);

  const stuckFirestoreSessions = sessions.filter(
    (s) => s.status === 'active' || s.status === 'paused' || s.status === 'checkpoint',
  );
  const stuckSessionsCount =
    stuckFirestoreSessions.length +
    (activeSession && !stuckFirestoreSessions.some((s) => s.id === activeSession.id) ? 1 : 0);

  const fineThresholdPct = Math.round((globalPolicy.aiCheckpointConfidenceThreshold ?? 0.45) * 100);
  const blockedAppsCount = globalPolicy.defaultBlockedAppPackages.length;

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
          <View style={styles.topBar}>
            <View style={styles.flexOne}>
              <Text style={[Typography.eyebrow, { color: palette.accentMint }]}>
                ProcrastiStop Admin
              </Text>
              <Text style={[Typography.h1, { color: palette.text }]}>Overview</Text>
              <Text style={[Typography.small, { color: palette.textMuted }]} numberOfLines={1}>
                {currentUser?.displayName ?? 'Admin'} · Live system health
              </Text>
            </View>
            <IconButton
              icon="shield"
              accessibilityLabel="Open Global Policies"
              onPress={() => router.navigate('/admin/(tabs)/policies' as never)}
            />
          </View>

          {/* RA 10173 Privacy Guardrail */}
          <View
            style={[
              styles.privacyBanner,
              { backgroundColor: palette.sageTint, borderColor: palette.border },
            ]}
          >
            <AppIcon name="lock" size={14} color={palette.accentMint} />
            <Text style={[Typography.small, { color: palette.textSecondary, flex: 1 }]}>
              <Text style={{ fontWeight: '700', color: palette.accentMint }}>RA 10173 Privacy:</Text>{' '}
              Only aggregated system &amp; effectiveness metrics are collected here. Personal user
              content stays strictly private.
            </Text>
          </View>

          {streamError ? (
            <Card style={{ ...styles.detailCard, borderColor: palette.danger }}>
              <Text style={[Typography.caption, { color: palette.dangerText }]}>
                Firestore sync notice: {streamError}
              </Text>
            </Card>
          ) : null}

          {/* Executive KPI Grid */}
          <View style={styles.metricGrid}>
            <Card style={styles.metricCard}>
              <Text style={[Typography.small, { color: palette.textMuted }]}>Active accounts</Text>
              <Text style={[Typography.h1, { color: palette.text }]}>
                {metrics.activeAccountsCount}
              </Text>
              <Text style={[Typography.small, { color: palette.accentMint }]}>
                {metrics.totalUsers > 0
                  ? `${metrics.standardUsersCount} user · ${metrics.adminUsersCount} admin`
                  : 'No data yet'}
              </Text>
            </Card>

            <Card style={styles.metricCard}>
              <Text style={[Typography.small, { color: palette.textMuted }]}>
                Total focus hours
              </Text>
              <Text style={[Typography.h1, { color: palette.text }]}>
                {metrics.totalFocusHours}h
              </Text>
              <Text style={[Typography.small, { color: palette.accentMint }]}>
                {metrics.totalSessions > 0 ? `${metrics.totalSessions} focus blocks` : 'No data yet'}
              </Text>
            </Card>

            <Card style={styles.metricCard}>
              <Text style={[Typography.small, { color: palette.textMuted }]}>Completion rate</Text>
              <Text style={[Typography.h1, { color: palette.successText }]}>
                {metrics.completionRate}%
              </Text>
              <Text style={[Typography.small, { color: palette.textMuted }]}>
                {metrics.totalTerminal > 0
                  ? `${metrics.completed} / ${metrics.totalTerminal} finished`
                  : 'No data yet'}
              </Text>
            </Card>

            <Card style={styles.metricCard}>
              <Text style={[Typography.small, { color: palette.textMuted }]}>
                Distractions blocked
              </Text>
              <Text style={[Typography.h1, { color: palette.text }]}>
                {metrics.totalBlockedAttempts}
              </Text>
              <Text style={[Typography.small, { color: palette.textMuted }]}>
                {metrics.verifiedAccountsCount} verified account(s)
              </Text>
            </Card>
          </View>

          {/* Quick link to Effectiveness Analytics */}
          <Pressable
            onPress={() => router.navigate('/admin/(tabs)/analytics' as never)}
            accessibilityRole="button"
            accessibilityLabel="Open Effectiveness Analytics"
          >
            <Card style={styles.navCard}>
              <View style={[styles.navIconWrap, { backgroundColor: palette.sageTint }]}>
                <AppIcon name="chart" size={20} color={palette.accentMint} />
              </View>
              <View style={styles.flexOne}>
                <Text style={[Typography.bodySemiBold, { color: palette.text }]}>
                  App Effectiveness Analytics
                </Text>
                <Text style={[Typography.small, { color: palette.textMuted }]}>
                  View Effectiveness Index, duration brackets, blocker impact &amp; AI gate rates
                </Text>
              </View>
              <AppIcon name="chevron" size={18} color={palette.textMuted} />
            </Card>
          </Pressable>

          {/* Runtime Health */}
          <Card style={styles.detailCard}>
            <View style={styles.rowBetween}>
              <Text style={[Typography.h3, { color: palette.text }]}>Runtime Health</Text>
              <View
                style={[
                  styles.pill,
                  {
                    backgroundColor:
                      stuckSessionsCount > 0 ? palette.warningSoft : palette.successSoft,
                  },
                ]}
              >
                <Text
                  style={[
                    Typography.small,
                    {
                      color: stuckSessionsCount > 0 ? palette.warningText : palette.successText,
                      fontWeight: '700',
                    },
                  ]}
                >
                  {stuckSessionsCount > 0
                    ? `${stuckSessionsCount} live/stuck`
                    : 'Healthy · Idle'}
                </Text>
              </View>
            </View>

            <View style={styles.healthRow}>
              <Text style={[Typography.caption, { color: palette.textSecondary }]}>
                Default Blocker: {globalPolicy.defaultBlockerEnabled ? 'Enabled' : 'Disabled'} (
                {blockedAppsCount} default apps) · AI Vision Threshold: {fineThresholdPct}%
              </Text>
              <Text style={[Typography.small, { color: palette.textMuted }]}>
                Admin audit entries recorded: {auditLogs.length}
              </Text>
            </View>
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
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.md,
  },
  privacyBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.sm + 2,
    borderRadius: Radii.md,
    borderWidth: 1,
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
  navCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
  },
  navIconWrap: {
    width: 42,
    height: 42,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  detailCard: {
    gap: Spacing.md,
  },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.sm,
  },
  pill: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: Radii.full,
  },
  healthRow: {
    gap: 4,
  },
});
