import { LinearGradient } from 'expo-linear-gradient';
import { Redirect, router } from 'expo-router';
import { useMemo, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { StayFreeAppPickerModal } from '@/components/blocker/AppPickerModal';
import { AppIcon, type AppIconName } from '@/components/ui/AppIcon';
import { Card } from '@/components/ui/Card';
import { ConfirmationModal } from '@/components/ui/ConfirmationModal';
import { Divider } from '@/components/ui/Divider';
import { PrimaryButton } from '@/components/ui/PrimaryButton';
import { ScreenBackground } from '@/components/ui/ScreenBackground';
import { SecondaryButton } from '@/components/ui/SecondaryButton';
import { SelectField } from '@/components/ui/SelectField';
import { TimeOfDayPicker } from '@/components/ui/TimeOfDayPicker';
import { ToggleSwitch } from '@/components/ui/ToggleSwitch';
import {
  FOCUS_DURATION_PRESETS,
  REMINDER_LEAD_OPTIONS,
} from '@/constants/categories';
import { Layout, Radii, Spacing, Typography } from '@/constants/theme';
import { formatTimeShort } from '@/features/tasks/antiProcrastinationScheduler';
import { useAppTheme } from '@/hooks/useAppTheme';
import { useBlockerStore } from '@/store/blockerStore';
import { useFocusStore } from '@/store/focusStore';
import { useSettingsStore } from '@/store/settingsStore';
import { useTaskStore } from '@/store/taskStore';
import type { SessionStatus } from '@/types/focus';
import type { Task } from '@/types/task';
import { formatDeadlineLabel, formatFullDateTime, formatShortDate } from '@/utils/date';

type AdminTab = 'overview' | 'users_tasks' | 'logs' | 'policies';
type LogFilter = 'all' | 'completed' | 'skipped' | 'missed' | 'cancelled';

const ADMIN_TABS: { key: AdminTab; label: string; icon: AppIconName }[] = [
  { key: 'overview', label: 'Overview', icon: 'chart' },
  { key: 'users_tasks', label: 'Users & Tasks', icon: 'user' },
  { key: 'logs', label: 'Logs', icon: 'clock' },
  { key: 'policies', label: 'Policies', icon: 'shield' },
];

const LOG_FILTERS: { key: LogFilter; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'completed', label: 'Completed' },
  { key: 'skipped', label: 'Skipped' },
  { key: 'missed', label: 'Missed' },
  { key: 'cancelled', label: 'Cancelled' },
];

const DAILY_NUDGE_OPTIONS = [3, 4, 5, 6, 8] as const;

export default function AdminPortalScreen() {
  const palette = useAppTheme();
  const insets = useSafeAreaInsets();

  const user = useSettingsStore((s) => s.user);
  const registeredUsers = useSettingsStore((s) => s.registeredUsers);
  const adminAuditLogs = useSettingsStore((s) => s.adminAuditLogs);
  const preferences = useSettingsStore((s) => s.preferences);
  const updatePreferences = useSettingsStore((s) => s.updatePreferences);
  const appendAdminAuditLog = useSettingsStore((s) => s.appendAdminAuditLog);
  const signOut = useSettingsStore((s) => s.signOut);
  const showToast = useSettingsStore((s) => s.showToast);

  const tasks = useTaskStore((s) => s.tasks);
  const updateTask = useTaskStore((s) => s.updateTask);
  const deleteTask = useTaskStore((s) => s.deleteTask);

  const sessions = useFocusStore((s) => s.sessions);
  const activeSession = useFocusStore((s) => s.activeSession);
  const forceResetStuckSessions = useFocusStore((s) => s.forceResetStuckSessions);

  const blockerSettings = useBlockerStore((s) => s.settings);
  const installedApps = useBlockerStore((s) => s.installedApps);
  const loadingApps = useBlockerStore((s) => s.loadingApps);
  const loadInstalledApps = useBlockerStore((s) => s.loadInstalledApps);
  const toggleBlockerEnabled = useBlockerStore((s) => s.toggleBlockerEnabled);
  const toggleBlockDuringFocus = useBlockerStore((s) => s.toggleBlockDuringFocus);
  const toggleEmergencyExit = useBlockerStore((s) => s.toggleEmergencyExit);
  const saveSelectedPackages = useBlockerStore((s) => s.saveSelectedPackages);

  const [activeTab, setActiveTab] = useState<AdminTab>('overview');
  const [searchQuery, setSearchQuery] = useState('');
  const [logFilter, setLogFilter] = useState<LogFilter>('all');
  const [logSearch, setLogSearch] = useState('');
  const [inspectedTask, setInspectedTask] = useState<Task | null>(null);
  const [taskToDelete, setTaskToDelete] = useState<Task | null>(null);
  const [forceResetConfirmOpen, setForceResetConfirmOpen] = useState(false);
  const [logoutConfirmOpen, setLogoutConfirmOpen] = useState(false);
  const [appPickerOpen, setAppPickerOpen] = useState(false);

  // Strict metrics computed from live persisted state
  const metrics = useMemo(() => {
    const terminal = sessions.filter((s) =>
      ['completed', 'skipped', 'missed', 'cancelled'].includes(s.status),
    );
    const totalTerminal = terminal.length;
    const completed = terminal.filter((s) => s.status === 'completed').length;
    const skipped = terminal.filter((s) => s.status === 'skipped').length;
    const missed = terminal.filter((s) => s.status === 'missed').length;
    const cancelled = terminal.filter((s) => s.status === 'cancelled').length;

    const totalSeconds = sessions.reduce((acc, s) => acc + (s.actualFocusSeconds || 0), 0);
    const totalFocusHours = (totalSeconds / 3600).toFixed(1);

    const pct = (count: number) =>
      totalTerminal > 0 ? Math.round((count / totalTerminal) * 100) : 0;

    return {
      activeUsersCount: registeredUsers.length,
      totalFocusHours,
      totalSessions: sessions.length,
      totalTerminal,
      completed,
      skipped,
      missed,
      cancelled,
      completionRate: pct(completed),
      skipRate: pct(skipped),
      missRate: pct(missed),
      cancelRate: pct(cancelled),
      pendingTasks: tasks.filter((t) => t.status === 'pending' || t.status === 'in_progress').length,
      completedTasks: tasks.filter((t) => t.status === 'completed').length,
      skippedTasks: tasks.filter((t) => t.status === 'skipped').length,
      missedTasks: tasks.filter((t) => t.status === 'missed').length,
    };
  }, [sessions, tasks, registeredUsers]);

  const filteredUsers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return registeredUsers;
    return registeredUsers.filter(
      (u) =>
        u.fullName.toLowerCase().includes(q) ||
        u.email.toLowerCase().includes(q) ||
        u.id.toLowerCase().includes(q),
    );
  }, [registeredUsers, searchQuery]);

  const filteredTasks = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return tasks;
    return tasks.filter(
      (t) =>
        t.title.toLowerCase().includes(q) ||
        t.category.toLowerCase().includes(q) ||
        t.status.toLowerCase().includes(q) ||
        t.priority.toLowerCase().includes(q),
    );
  }, [tasks, searchQuery]);

  const filteredSessions = useMemo(() => {
    const q = logSearch.trim().toLowerCase();
    return sessions.filter((s) => {
      if (logFilter !== 'all' && s.status !== logFilter) return false;
      if (q && !s.taskTitleSnapshot.toLowerCase().includes(q) && !s.status.includes(q)) {
        return false;
      }
      return true;
    });
  }, [sessions, logFilter, logSearch]);

  // Strict isolation guardrail: regular users can NEVER see or render Admin Portal
  if (!user || user.role !== 'admin') {
    return <Redirect href="/(auth)/login" />;
  }

  const fineThresholdPct = Math.round((preferences.aiCheckpointConfidenceThreshold ?? 0.45) * 100);
  const mediaPipeThresholdPct = Math.round((preferences.aiMediaPipeThreshold ?? 0.28) * 100);
  const blockedAppsCount = blockerSettings.selectedApps.filter((a) => a.selected).length;
  const stuckSessionsCount =
    (activeSession ? 1 : 0) +
    sessions.filter(
      (s) =>
        s.id !== activeSession?.id &&
        (s.status === 'active' || s.status === 'paused' || s.status === 'checkpoint'),
    ).length;

  const handlePolicyUpdate = async (
    changes: Parameters<typeof updatePreferences>[0],
    auditAction: string,
    auditDetails: string,
  ) => {
    await updatePreferences(changes);
    await appendAdminAuditLog(auditAction, auditDetails);
    showToast('System policy updated.', 'success');
  };

  const handleForceReset = async () => {
    setForceResetConfirmOpen(false);
    const { resetSessionId } = await forceResetStuckSessions();
    await appendAdminAuditLog(
      'FORCE_RESET_SESSION',
      resetSessionId
        ? `Force-reset stuck session ${resetSessionId} and cleared native foreground locks.`
        : 'Executed system-wide session lock & foreground service reset.',
    );
    showToast('Stuck sessions and active locks cleared cleanly.', 'success');
  };

  const handleAdminLogout = async () => {
    setLogoutConfirmOpen(false);
    await signOut();
    showToast('Logged out of Admin Portal.', 'info');
    router.replace('/(auth)/login');
  };

  const handleResetTaskStatus = async (task: Task) => {
    await updateTask(task.id, {
      status: 'pending',
      rescheduledStartAt: null,
      lastSkippedAt: null,
    });
    await appendAdminAuditLog(
      'TASK_STATUS_RESET',
      `Reset task "${task.title}" (${task.id}) from ${task.status} to pending.`,
    );
    setInspectedTask(null);
    showToast(`Reset "${task.title}" to pending.`, 'success');
  };

  const handleConfirmDeleteTask = async () => {
    if (!taskToDelete) return;
    const target = taskToDelete;
    setTaskToDelete(null);
    setInspectedTask(null);
    await deleteTask(target.id);
    await appendAdminAuditLog('TASK_DELETED', `Deleted task "${target.title}" (${target.id}).`);
    showToast(`Deleted task "${target.title}".`, 'info');
  };

  const getStatusBadgeStyle = (status: SessionStatus | Task['status']) => {
    switch (status) {
      case 'completed':
        return { bg: palette.successSoft, text: palette.successText };
      case 'skipped':
      case 'paused':
      case 'checkpoint':
        return { bg: palette.warningSoft, text: palette.warningText };
      case 'missed':
      case 'cancelled':
        return { bg: palette.dangerSoft, text: palette.dangerText };
      default:
        return { bg: palette.sageTint, text: palette.accentMint };
    }
  };

  return (
    <ScreenBackground variant="surface">
      <ScrollView
        contentContainerStyle={[
          styles.scrollContent,
          {
            paddingTop: insets.top + Spacing.md,
            paddingBottom: insets.bottom + Spacing.xxxl,
          },
        ]}
        showsVerticalScrollIndicator={false}
        showsHorizontalScrollIndicator={false}
      >
        <View style={styles.inner}>
          {/* Top Admin Identity Banner */}
          <LinearGradient
            colors={
              palette.mode === 'dark'
                ? ['rgba(46, 172, 115, 0.34)', 'rgba(13, 41, 33, 0.92)']
                : ['#1f4a38', '#143326']
            }
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={[styles.adminHeaderCard, { borderColor: palette.border }]}
          >
            <View style={styles.headerTopRow}>
              <View style={styles.adminBrandRow}>
                <View style={styles.adminShieldIcon}>
                  <AppIcon name="shield" size={22} color="#55dda0" />
                </View>
                <View style={styles.flexOne}>
                  <Text style={[Typography.eyebrow, { color: '#8ee6b9' }]}>
                    ProcrastiStop Admin Portal
                  </Text>
                  <Text style={[Typography.h2, { color: '#ffffff' }]}>System Console</Text>
                </View>
              </View>
              <Pressable
                onPress={() => setLogoutConfirmOpen(true)}
                accessibilityRole="button"
                accessibilityLabel="Secure Admin Logout"
                style={styles.headerLogoutBtn}
              >
                <AppIcon name="logout" size={16} color="#ff9d8d" />
                <Text style={[Typography.small, { color: '#ff9d8d', fontWeight: '700' }]}>
                  Logout
                </Text>
              </Pressable>
            </View>
            <Text style={[Typography.small, { color: 'rgba(255,255,255,0.72)' }]}>
              Signed in as administrator (admin) · Full telemetry, task oversight, audit logs &
              policy controls.
            </Text>
          </LinearGradient>

          {/* Module Navigation Bar */}
          <View
            style={[
              styles.tabBar,
              { backgroundColor: palette.surfaceMuted, borderColor: palette.border },
            ]}
          >
            {ADMIN_TABS.map((tab) => {
              const active = activeTab === tab.key;
              return (
                <Pressable
                  key={tab.key}
                  onPress={() => setActiveTab(tab.key)}
                  style={[
                    styles.tabBtn,
                    active && { backgroundColor: palette.surfaceGlassStrong },
                  ]}
                >
                  <AppIcon
                    name={tab.icon}
                    size={15}
                    color={active ? palette.accentMint : palette.textMuted}
                  />
                  <Text
                    numberOfLines={1}
                    style={[
                      Typography.small,
                      {
                        color: active ? palette.accentMint : palette.textMuted,
                        fontWeight: active ? '700' : '600',
                      },
                    ]}
                  >
                    {tab.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          {/* 1. DASHBOARD OVERVIEW */}
          {activeTab === 'overview' ? (
            <View style={styles.sectionStack}>
              <View style={styles.metricGrid}>
                <Card style={styles.metricCard}>
                  <Text style={[Typography.small, { color: palette.textMuted }]}>Active users</Text>
                  <Text style={[Typography.h1, { color: palette.text }]}>
                    {metrics.activeUsersCount}
                  </Text>
                  <Text style={[Typography.small, { color: palette.accentMint }]}>
                    Device directory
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
                    {metrics.totalSessions} total blocks
                  </Text>
                </Card>

                <Card style={styles.metricCard}>
                  <Text style={[Typography.small, { color: palette.textMuted }]}>
                    Completion rate
                  </Text>
                  <Text style={[Typography.h1, { color: palette.successText }]}>
                    {metrics.completionRate}%
                  </Text>
                  <Text style={[Typography.small, { color: palette.textMuted }]}>
                    {metrics.completed} completed
                  </Text>
                </Card>

                <Card style={styles.metricCard}>
                  <Text style={[Typography.small, { color: palette.textMuted }]}>
                    Skip / Miss rate
                  </Text>
                  <Text style={[Typography.h1, { color: palette.warningText }]}>
                    {metrics.skipRate + metrics.missRate}%
                  </Text>
                  <Text style={[Typography.small, { color: palette.textMuted }]}>
                    {metrics.skipped} skipped · {metrics.missed} missed
                  </Text>
                </Card>
              </View>

              {/* Completion vs Skip / Miss / Cancel Breakdown */}
              <Card style={styles.detailCard}>
                <Text style={[Typography.h3, { color: palette.text }]}>
                  Session Outcomes Breakdown
                </Text>
                {[
                  {
                    label: 'Completed',
                    count: metrics.completed,
                    rate: metrics.completionRate,
                    color: palette.primary,
                  },
                  {
                    label: 'Skipped',
                    count: metrics.skipped,
                    rate: metrics.skipRate,
                    color: palette.warning,
                  },
                  {
                    label: 'Missed',
                    count: metrics.missed,
                    rate: metrics.missRate,
                    color: palette.danger,
                  },
                  {
                    label: 'Cancelled',
                    count: metrics.cancelled,
                    rate: metrics.cancelRate,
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
                ))}
              </Card>

              {/* System Runtime Health & Active Session Monitor */}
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
                          color:
                            stuckSessionsCount > 0 ? palette.warningText : palette.successText,
                          fontWeight: '700',
                        },
                      ]}
                    >
                      {stuckSessionsCount > 0
                        ? `${stuckSessionsCount} live/stuck session`
                        : 'Healthy · Idle'}
                    </Text>
                  </View>
                </View>

                <View style={styles.healthRow}>
                  <Text style={[Typography.caption, { color: palette.textSecondary }]}>
                    Open tasks: {metrics.pendingTasks} · Done: {metrics.completedTasks} · Skipped:{' '}
                    {metrics.skippedTasks} · Missed: {metrics.missedTasks}
                  </Text>
                  <Text style={[Typography.small, { color: palette.textMuted }]}>
                    App Blocker: {blockerSettings.enabled ? 'Enabled' : 'Disabled'} (
                    {blockedAppsCount} apps) · AI Vision Threshold: {fineThresholdPct}%
                  </Text>
                </View>
              </Card>
            </View>
          ) : null}

          {/* 2. USER & TASK MANAGEMENT */}
          {activeTab === 'users_tasks' ? (
            <View style={styles.sectionStack}>
              <View
                style={[
                  styles.searchBox,
                  { backgroundColor: palette.surfaceGlass, borderColor: palette.border },
                ]}
              >
                <AppIcon name="search" size={16} color={palette.textMuted} />
                <TextInput
                  value={searchQuery}
                  onChangeText={setSearchQuery}
                  placeholder="Search users by name/email or tasks by title/status..."
                  placeholderTextColor={palette.placeholder}
                  style={[Typography.body, styles.searchInput, { color: palette.text }]}
                />
                {searchQuery.length > 0 ? (
                  <Pressable onPress={() => setSearchQuery('')} hitSlop={8}>
                    <AppIcon name="close" size={16} color={palette.textMuted} />
                  </Pressable>
                ) : null}
              </View>

              {/* Registered Users */}
              <Card style={styles.detailCard}>
                <View style={styles.rowBetween}>
                  <Text style={[Typography.h3, { color: palette.text }]}>
                    Users ({filteredUsers.length})
                  </Text>
                  <Text style={[Typography.small, { color: palette.accentMint }]}>
                    Active accounts
                  </Text>
                </View>

                {filteredUsers.length > 0 ? (
                  filteredUsers.map((u, idx, arr) => (
                    <View
                      key={u.id}
                      style={[
                        styles.listItemRow,
                        idx < arr.length - 1 && {
                          borderBottomWidth: StyleSheet.hairlineWidth,
                          borderBottomColor: palette.borderSubtle,
                        },
                      ]}
                    >
                      <View style={[styles.avatarCircle, { backgroundColor: palette.sageTint }]}>
                        <Text
                          style={[
                            Typography.caption,
                            { color: palette.accentMint, fontWeight: '800' },
                          ]}
                        >
                          {u.initials}
                        </Text>
                      </View>
                      <View style={styles.flexOne}>
                        <Text style={[Typography.bodySemiBold, { color: palette.text }]}>
                          {u.fullName}
                        </Text>
                        <Text style={[Typography.small, { color: palette.textMuted }]}>
                          {u.email}
                        </Text>
                        <Text style={[Typography.small, { color: palette.textMuted }]}>
                          Last sign-in: {formatShortDate(u.signedInAt)} · {tasks.length} tasks ·{' '}
                          {metrics.totalFocusHours}h focused
                        </Text>
                      </View>
                      <View style={[styles.pill, { backgroundColor: palette.sageTint }]}>
                        <Text
                          style={[
                            Typography.small,
                            { color: palette.accentMint, fontWeight: '700' },
                          ]}
                        >
                          {u.isDemoAccount ? 'Demo' : 'Local'}
                        </Text>
                      </View>
                    </View>
                  ))
                ) : (
                  <Text style={[Typography.caption, { color: palette.textMuted }]}>
                    No users match &ldquo;{searchQuery}&rdquo;.
                  </Text>
                )}
              </Card>

              {/* Task Inspector & Schedules */}
              <Card style={styles.detailCard}>
                <View style={styles.rowBetween}>
                  <Text style={[Typography.h3, { color: palette.text }]}>
                    Tasks &amp; Schedules ({filteredTasks.length})
                  </Text>
                  <Text style={[Typography.small, { color: palette.textMuted }]}>
                    Tap to inspect
                  </Text>
                </View>

                {filteredTasks.length > 0 ? (
                  filteredTasks.map((task, idx, arr) => {
                    const badge = getStatusBadgeStyle(task.status);
                    return (
                      <Pressable
                        key={task.id}
                        onPress={() => setInspectedTask(task)}
                        style={[
                          styles.listItemRow,
                          idx < arr.length - 1 && {
                            borderBottomWidth: StyleSheet.hairlineWidth,
                            borderBottomColor: palette.borderSubtle,
                          },
                        ]}
                      >
                        <View style={styles.flexOne}>
                          <Text
                            style={[Typography.bodySemiBold, { color: palette.text }]}
                            numberOfLines={1}
                          >
                            {task.title}
                          </Text>
                          <Text style={[Typography.small, { color: palette.textMuted }]}>
                            {task.category} · {task.priority.toUpperCase()} ·{' '}
                            {task.estimatedMinutes ?? preferences.focusDefaultMinutes}m block ·
                            Daily {task.dailySessionStartTime ?? preferences.defaultDailySessionStartTime}
                          </Text>
                          <Text style={[Typography.small, { color: palette.textMuted }]}>
                            Due: {formatDeadlineLabel(task.deadline)}
                            {task.rescheduledStartAt
                              ? ` · Resched: ${formatTimeShort(new Date(task.rescheduledStartAt))}`
                              : ''}
                          </Text>
                        </View>
                        <View style={[styles.pill, { backgroundColor: badge.bg }]}>
                          <Text
                            style={[
                              Typography.small,
                              { color: badge.text, fontWeight: '700' },
                            ]}
                          >
                            {task.status}
                          </Text>
                        </View>
                      </Pressable>
                    );
                  })
                ) : (
                  <Text style={[Typography.caption, { color: palette.textMuted }]}>
                    No tasks match your search.
                  </Text>
                )}
              </Card>
            </View>
          ) : null}

          {/* 3. SESSION & AUDIT LOGS */}
          {activeTab === 'logs' ? (
            <View style={styles.sectionStack}>
              <View
                style={[
                  styles.searchBox,
                  { backgroundColor: palette.surfaceGlass, borderColor: palette.border },
                ]}
              >
                <AppIcon name="search" size={16} color={palette.textMuted} />
                <TextInput
                  value={logSearch}
                  onChangeText={setLogSearch}
                  placeholder="Filter session logs by task title..."
                  placeholderTextColor={palette.placeholder}
                  style={[Typography.body, styles.searchInput, { color: palette.text }]}
                />
              </View>

              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.filterRow}
              >
                {LOG_FILTERS.map((f) => {
                  const active = logFilter === f.key;
                  return (
                    <Pressable
                      key={f.key}
                      onPress={() => setLogFilter(f.key)}
                      style={[
                        styles.filterChip,
                        {
                          backgroundColor: active ? palette.sageTint : palette.surfaceGlass,
                          borderColor: active ? palette.accentMint : palette.border,
                        },
                      ]}
                    >
                      <Text
                        style={[
                          Typography.small,
                          {
                            color: active ? palette.accentMint : palette.textSecondary,
                            fontWeight: active ? '700' : '600',
                          },
                        ]}
                      >
                        {f.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </ScrollView>

              <Card style={styles.detailCard}>
                <View style={styles.rowBetween}>
                  <Text style={[Typography.h3, { color: palette.text }]}>
                    Focus Session Logs ({filteredSessions.length})
                  </Text>
                </View>
                {filteredSessions.length > 0 ? (
                  filteredSessions.slice(0, 30).map((s, idx, arr) => {
                    const badge = getStatusBadgeStyle(s.status);
                    return (
                      <View
                        key={s.id}
                        style={[
                          styles.listItemRow,
                          idx < arr.length - 1 && {
                            borderBottomWidth: StyleSheet.hairlineWidth,
                            borderBottomColor: palette.borderSubtle,
                          },
                        ]}
                      >
                        <View style={styles.flexOne}>
                          <Text
                            style={[Typography.bodySemiBold, { color: palette.text }]}
                            numberOfLines={1}
                          >
                            {s.taskTitleSnapshot}
                          </Text>
                          <Text style={[Typography.small, { color: palette.textMuted }]}>
                            {Math.round(s.actualFocusSeconds / 60)}m / {s.plannedDurationMinutes}m ·{' '}
                            {s.pauseCount} pauses · {s.interruptionCount} blocks ·{' '}
                            {s.completedCheckpointCount}/{s.checkpointCount} AI scans
                          </Text>
                          <Text style={[Typography.small, { color: palette.textMuted }]}>
                            {s.startedAt
                              ? formatFullDateTime(s.startedAt)
                              : s.endedAt
                                ? formatFullDateTime(s.endedAt)
                                : 'No timestamp'}
                          </Text>
                        </View>
                        <View style={[styles.pill, { backgroundColor: badge.bg }]}>
                          <Text
                            style={[
                              Typography.small,
                              { color: badge.text, fontWeight: '700' },
                            ]}
                          >
                            {s.status}
                          </Text>
                        </View>
                      </View>
                    );
                  })
                ) : (
                  <Text style={[Typography.caption, { color: palette.textMuted }]}>
                    No focus sessions match this filter.
                  </Text>
                )}
              </Card>

              {/* Admin Audit Trail */}
              <Card style={styles.detailCard}>
                <Text style={[Typography.h3, { color: palette.text }]}>
                  Admin Audit Trail ({adminAuditLogs.length})
                </Text>
                {adminAuditLogs.length > 0 ? (
                  adminAuditLogs.slice(0, 20).map((entry, idx, arr) => (
                    <View
                      key={entry.id}
                      style={[
                        styles.auditRow,
                        idx < arr.length - 1 && {
                          borderBottomWidth: StyleSheet.hairlineWidth,
                          borderBottomColor: palette.borderSubtle,
                        },
                      ]}
                    >
                      <View style={styles.rowBetween}>
                        <Text
                          style={[
                            Typography.small,
                            { color: palette.accentMint, fontWeight: '700' },
                          ]}
                        >
                          {entry.action}
                        </Text>
                        <Text style={[Typography.small, { color: palette.textMuted }]}>
                          {formatFullDateTime(entry.timestamp)}
                        </Text>
                      </View>
                      <Text style={[Typography.small, { color: palette.textSecondary }]}>
                        {entry.details}
                      </Text>
                    </View>
                  ))
                ) : (
                  <Text style={[Typography.caption, { color: palette.textMuted }]}>
                    No admin audit events recorded yet.
                  </Text>
                )}
              </Card>
            </View>
          ) : null}

          {/* 4. SYSTEM & POLICY CONTROLS */}
          {activeTab === 'policies' ? (
            <View style={styles.sectionStack}>
              {/* Default Reminder Rules */}
              <Card style={styles.detailCard}>
                <Text style={[Typography.h3, { color: palette.text }]}>
                  Default Reminder Rules
                </Text>

                <SelectField
                  label="Default focus duration"
                  value={String(preferences.focusDefaultMinutes)}
                  options={FOCUS_DURATION_PRESETS.map((m) => ({
                    label: `${m} minutes`,
                    value: String(m),
                  }))}
                  onChange={(v) =>
                    void handlePolicyUpdate(
                      { focusDefaultMinutes: Number(v) },
                      'POLICY_FOCUS_DURATION',
                      `Set default focus duration to ${v} minutes.`,
                    )
                  }
                  icon="clock"
                />

                <SelectField
                  label="Pre-session warning lead time"
                  value={String(preferences.remindBeforeSessionMinutes)}
                  options={REMINDER_LEAD_OPTIONS.map((m) => ({
                    label: `${m} minutes before session`,
                    value: String(m),
                  }))}
                  onChange={(v) =>
                    void handlePolicyUpdate(
                      { remindBeforeSessionMinutes: Number(v) },
                      'POLICY_REMINDER_LEAD',
                      `Set default pre-session warning lead time to ${v} min.`,
                    )
                  }
                  icon="bell"
                />

                <TimeOfDayPicker
                  label="Default daily focus session start"
                  value={preferences.defaultDailySessionStartTime ?? '19:00'}
                  onChange={(hhmm) =>
                    void handlePolicyUpdate(
                      { defaultDailySessionStartTime: hhmm },
                      'POLICY_DEFAULT_START_TIME',
                      `Set default daily focus start time to ${hhmm}.`,
                    )
                  }
                />

                <View style={styles.policyGroup}>
                  <Text style={[Typography.caption, { color: palette.textSecondary }]}>
                    Default daily reminders (min 3)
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
                            void handlePolicyUpdate(
                              { defaultDailyReminderCount: count },
                              'POLICY_DAILY_REMINDERS',
                              `Set default daily reminder count to ${count}/day.`,
                            )
                          }
                          style={[
                            styles.segBtn,
                            active && { backgroundColor: palette.surfaceGlassStrong },
                          ]}
                        >
                          <Text
                            style={[
                              Typography.small,
                              {
                                color: active ? palette.accentMint : palette.textMuted,
                                fontWeight: active ? '700' : '600',
                              },
                            ]}
                          >
                            {count}×
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                </View>

                <Divider />

                <View style={styles.switchRow}>
                  <View style={styles.flexOne}>
                    <Text style={[Typography.bodySemiBold, { color: palette.text }]}>
                      Notifications enabled by default
                    </Text>
                    <Text style={[Typography.small, { color: palette.textMuted }]}>
                      Controls pre-session alerts and auto-start alarms
                    </Text>
                  </View>
                  <ToggleSwitch
                    value={preferences.notificationsEnabled}
                    onValueChange={(v) =>
                      void handlePolicyUpdate(
                        { notificationsEnabled: v },
                        'POLICY_NOTIFICATIONS',
                        `${v ? 'Enabled' : 'Disabled'} default system notifications.`,
                      )
                    }
                  />
                </View>
              </Card>

              {/* App-Blocker Defaults */}
              <Card style={styles.detailCard}>
                <Text style={[Typography.h3, { color: palette.text }]}>App-Blocker Defaults</Text>

                <View style={styles.switchRow}>
                  <View style={styles.flexOne}>
                    <Text style={[Typography.bodySemiBold, { color: palette.text }]}>
                      Enable distraction guard
                    </Text>
                    <Text style={[Typography.small, { color: palette.textMuted }]}>
                      {blockedAppsCount} app{blockedAppsCount === 1 ? '' : 's'} currently in default
                      block list
                    </Text>
                  </View>
                  <ToggleSwitch
                    value={blockerSettings.enabled}
                    onValueChange={(v) => {
                      void toggleBlockerEnabled(v);
                      void appendAdminAuditLog(
                        'POLICY_BLOCKER_ENABLED',
                        `${v ? 'Enabled' : 'Disabled'} default app blocker guard.`,
                      );
                    }}
                  />
                </View>

                <Divider />

                <View style={styles.switchRow}>
                  <View style={styles.flexOne}>
                    <Text style={[Typography.bodySemiBold, { color: palette.text }]}>
                      Restrict automatically during focus
                    </Text>
                  </View>
                  <ToggleSwitch
                    value={blockerSettings.blockDuringFocus}
                    disabled={!blockerSettings.enabled}
                    onValueChange={(v) => {
                      void toggleBlockDuringFocus(v);
                      void appendAdminAuditLog(
                        'POLICY_BLOCKER_AUTO',
                        `${v ? 'Enabled' : 'Disabled'} auto-block during focus.`,
                      );
                    }}
                  />
                </View>

                <Divider />

                <View style={styles.switchRow}>
                  <View style={styles.flexOne}>
                    <Text style={[Typography.bodySemiBold, { color: palette.text }]}>
                      Allow emergency exit override
                    </Text>
                  </View>
                  <ToggleSwitch
                    value={blockerSettings.allowEmergencyExit}
                    disabled={!blockerSettings.enabled}
                    onValueChange={(v) => {
                      void toggleEmergencyExit(v);
                      void appendAdminAuditLog(
                        'POLICY_EMERGENCY_EXIT',
                        `${v ? 'Enabled' : 'Disabled'} Focus Shield emergency exit.`,
                      );
                    }}
                  />
                </View>

                <SecondaryButton
                  title={`Configure Default Blocked Apps (${blockedAppsCount})`}
                  icon="shield"
                  fullWidth
                  onPress={() => {
                    void loadInstalledApps();
                    setAppPickerOpen(true);
                  }}
                />
              </Card>

              {/* AI Checkpoint Thresholds */}
              <Card style={styles.detailCard}>
                <Text style={[Typography.h3, { color: palette.text }]}>
                  AI Checkpoint Thresholds
                </Text>

                <View style={styles.switchRow}>
                  <View style={styles.flexOne}>
                    <Text style={[Typography.bodySemiBold, { color: palette.text }]}>
                      Require AI Camera Checkpoint by default
                    </Text>
                  </View>
                  <ToggleSwitch
                    value={preferences.checkpointEnabled}
                    onValueChange={(v) =>
                      void handlePolicyUpdate(
                        { checkpointEnabled: v },
                        'POLICY_CHECKPOINT_DEFAULT',
                        `${v ? 'Enabled' : 'Disabled'} AI Camera Checkpoint default.`,
                      )
                    }
                  />
                </View>

                <Divider />

                <View style={styles.stepperRow}>
                  <View style={styles.flexOne}>
                    <Text style={[Typography.bodySemiBold, { color: palette.text }]}>
                      ML Kit Confidence Threshold
                    </Text>
                    <Text style={[Typography.small, { color: palette.textMuted }]}>
                      Minimum fine-label match confidence (30%–75%)
                    </Text>
                  </View>
                  <View style={styles.stepperControls}>
                    <Pressable
                      onPress={() => {
                        const next = Math.max(
                          0.3,
                          Math.round(((preferences.aiCheckpointConfidenceThreshold ?? 0.45) - 0.05) * 100) /
                            100,
                        );
                        void handlePolicyUpdate(
                          { aiCheckpointConfidenceThreshold: next },
                          'POLICY_AI_MLKIT_THRESHOLD',
                          `Updated ML Kit confidence threshold to ${Math.round(next * 100)}%.`,
                        );
                      }}
                      style={[styles.stepBtn, { backgroundColor: palette.surfaceMuted }]}
                    >
                      <Text style={[Typography.h3, { color: palette.text }]}>−</Text>
                    </Pressable>
                    <Text style={[Typography.bodySemiBold, { color: palette.accentMint, minWidth: 44, textAlign: 'center' }]}>
                      {fineThresholdPct}%
                    </Text>
                    <Pressable
                      onPress={() => {
                        const next = Math.min(
                          0.75,
                          Math.round(((preferences.aiCheckpointConfidenceThreshold ?? 0.45) + 0.05) * 100) /
                            100,
                        );
                        void handlePolicyUpdate(
                          { aiCheckpointConfidenceThreshold: next },
                          'POLICY_AI_MLKIT_THRESHOLD',
                          `Updated ML Kit confidence threshold to ${Math.round(next * 100)}%.`,
                        );
                      }}
                      style={[styles.stepBtn, { backgroundColor: palette.surfaceMuted }]}
                    >
                      <Text style={[Typography.h3, { color: palette.text }]}>+</Text>
                    </Pressable>
                  </View>
                </View>

                <Divider />

                <View style={styles.stepperRow}>
                  <View style={styles.flexOne}>
                    <Text style={[Typography.bodySemiBold, { color: palette.text }]}>
                      MediaPipe 3D Object Threshold
                    </Text>
                    <Text style={[Typography.small, { color: palette.textMuted }]}>
                      Minimum 3D object detector score (18%–60%)
                    </Text>
                  </View>
                  <View style={styles.stepperControls}>
                    <Pressable
                      onPress={() => {
                        const next = Math.max(
                          0.18,
                          Math.round(((preferences.aiMediaPipeThreshold ?? 0.28) - 0.02) * 100) /
                            100,
                        );
                        void handlePolicyUpdate(
                          { aiMediaPipeThreshold: next },
                          'POLICY_AI_MEDIAPIPE_THRESHOLD',
                          `Updated MediaPipe 3D score threshold to ${Math.round(next * 100)}%.`,
                        );
                      }}
                      style={[styles.stepBtn, { backgroundColor: palette.surfaceMuted }]}
                    >
                      <Text style={[Typography.h3, { color: palette.text }]}>−</Text>
                    </Pressable>
                    <Text style={[Typography.bodySemiBold, { color: palette.accentMint, minWidth: 44, textAlign: 'center' }]}>
                      {mediaPipeThresholdPct}%
                    </Text>
                    <Pressable
                      onPress={() => {
                        const next = Math.min(
                          0.6,
                          Math.round(((preferences.aiMediaPipeThreshold ?? 0.28) + 0.02) * 100) /
                            100,
                        );
                        void handlePolicyUpdate(
                          { aiMediaPipeThreshold: next },
                          'POLICY_AI_MEDIAPIPE_THRESHOLD',
                          `Updated MediaPipe 3D score threshold to ${Math.round(next * 100)}%.`,
                        );
                      }}
                      style={[styles.stepBtn, { backgroundColor: palette.surfaceMuted }]}
                    >
                      <Text style={[Typography.h3, { color: palette.text }]}>+</Text>
                    </Pressable>
                  </View>
                </View>
              </Card>

              {/* Force-Reset Stuck Sessions */}
              <Card style={styles.detailCard}>
                <Text style={[Typography.h3, { color: palette.text }]}>
                  Emergency Recovery · Stuck Sessions
                </Text>
                <Text style={[Typography.small, { color: palette.textMuted }]}>
                  {activeSession
                    ? `Active session detected: "${activeSession.taskTitleSnapshot}" (${activeSession.status}).`
                    : 'No active in-memory session detected. You can still clear orphaned persisted sessions and native exit/blocker locks.'}
                </Text>
                <SecondaryButton
                  title="Force-Reset Stuck Sessions & Locks"
                  icon="refresh"
                  variant="dangerOutline"
                  fullWidth
                  onPress={() => setForceResetConfirmOpen(true)}
                />
              </Card>
            </View>
          ) : null}

          {/* 5. SECURE ADMIN LOGOUT FOOTER */}
          <View style={styles.footerActions}>
            <SecondaryButton
              title="Secure Admin Logout"
              icon="logout"
              variant="dangerOutline"
              fullWidth
              onPress={() => setLogoutConfirmOpen(true)}
            />
          </View>
        </View>
      </ScrollView>

      {/* Task Inspection Modal */}
      <Modal
        visible={Boolean(inspectedTask)}
        transparent
        animationType="fade"
        onRequestClose={() => setInspectedTask(null)}
      >
        <Pressable
          style={[styles.backdrop, { backgroundColor: palette.overlayBackdrop }]}
          onPress={() => setInspectedTask(null)}
        >
          <Pressable
            onPress={(e) => e.stopPropagation()}
            style={[
              styles.modalCard,
              { backgroundColor: palette.surfaceElevated, borderColor: palette.border },
            ]}
          >
            {inspectedTask ? (
              <>
                <View style={styles.rowBetween}>
                  <Text style={[Typography.h3, { color: palette.text, flex: 1 }]} numberOfLines={2}>
                    {inspectedTask.title}
                  </Text>
                  <Pressable onPress={() => setInspectedTask(null)} hitSlop={8}>
                    <AppIcon name="close" size={20} color={palette.textMuted} />
                  </Pressable>
                </View>
                <Text style={[Typography.small, { color: palette.textMuted }]}>
                  ID: {inspectedTask.id}
                </Text>
                <Divider />
                <Text style={[Typography.caption, { color: palette.textSecondary }]}>
                  Status: {inspectedTask.status} · Priority: {inspectedTask.priority} · Category:{' '}
                  {inspectedTask.category}
                </Text>
                <Text style={[Typography.caption, { color: palette.textSecondary }]}>
                  Schedule: Daily {inspectedTask.dailySessionStartTime ?? '19:00'} (
                  {inspectedTask.estimatedMinutes ?? preferences.focusDefaultMinutes} min) ·
                  Required AI Item: {inspectedTask.requiredCheckpointItem ?? 'book'}
                </Text>
                <Text style={[Typography.caption, { color: palette.textSecondary }]}>
                  Deadline: {formatDeadlineLabel(inspectedTask.deadline)}
                  {inspectedTask.rescheduledStartAt
                    ? `\nRescheduled Start: ${formatFullDateTime(inspectedTask.rescheduledStartAt)}`
                    : ''}
                </Text>
                <View style={styles.modalActions}>
                  <PrimaryButton
                    title="Reset Status to Pending"
                    icon="refresh"
                    onPress={() => void handleResetTaskStatus(inspectedTask)}
                  />
                  <SecondaryButton
                    title="Delete Task"
                    icon="trash"
                    variant="dangerOutline"
                    fullWidth
                    onPress={() => setTaskToDelete(inspectedTask)}
                  />
                </View>
              </>
            ) : null}
          </Pressable>
        </Pressable>
      </Modal>

      <StayFreeAppPickerModal
        visible={appPickerOpen}
        installedApps={installedApps}
        loadingApps={loadingApps}
        initialSelectedPackages={blockerSettings.selectedApps
          .filter((a) => a.selected)
          .map((a) => a.packageName)}
        onClose={() => setAppPickerOpen(false)}
        onSaveSelection={(pkgs) => {
          void saveSelectedPackages(pkgs).then(() => {
            void appendAdminAuditLog(
              'POLICY_BLOCKED_APPS',
              `Updated default blocked apps list (${pkgs.length} apps selected).`,
            );
            showToast(`Saved ${pkgs.length} default blocked apps.`, 'success');
          });
        }}
        onRefreshApps={() => void loadInstalledApps(true)}
      />

      <ConfirmationModal
        visible={forceResetConfirmOpen}
        title="Force-reset stuck sessions?"
        description="This immediately cancels any active, paused, or checkpoint sessions, stops foreground countdown/blocker services, and releases any Alarm Gate exit locks."
        confirmLabel="Force Reset"
        destructive
        icon="refresh"
        onCancel={() => setForceResetConfirmOpen(false)}
        onConfirm={() => void handleForceReset()}
      />

      <ConfirmationModal
        visible={Boolean(taskToDelete)}
        title="Delete this task?"
        description={`Permanently delete "${taskToDelete?.title ?? ''}" and cancel its scheduled reminders and alarms?`}
        confirmLabel="Delete Task"
        destructive
        icon="trash"
        onCancel={() => setTaskToDelete(null)}
        onConfirm={() => void handleConfirmDeleteTask()}
      />

      <ConfirmationModal
        visible={logoutConfirmOpen}
        title="Sign out of Admin Portal?"
        description="You will be signed out cleanly and returned to the standard ProcrastiStop login screen."
        confirmLabel="Logout"
        destructive
        icon="logout"
        onCancel={() => setLogoutConfirmOpen(false)}
        onConfirm={() => void handleAdminLogout()}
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
    gap: Spacing.lg,
  },
  flexOne: {
    flex: 1,
  },
  adminHeaderCard: {
    borderRadius: Radii.xl,
    borderWidth: 1,
    padding: Spacing.lg,
    gap: Spacing.sm,
  },
  headerTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.md,
  },
  adminBrandRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
    flex: 1,
  },
  adminShieldIcon: {
    width: 44,
    height: 44,
    borderRadius: 14,
    backgroundColor: 'rgba(85, 221, 160, 0.16)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerLogoutBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.sm,
    borderRadius: Radii.full,
    backgroundColor: 'rgba(224, 77, 61, 0.18)',
    borderWidth: 1,
    borderColor: 'rgba(255, 157, 141, 0.36)',
  },
  tabBar: {
    flexDirection: 'row',
    borderRadius: Radii.lg,
    borderWidth: 1,
    padding: 4,
    gap: 4,
  },
  tabBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingVertical: 10,
    paddingHorizontal: 6,
    borderRadius: Radii.md,
  },
  sectionStack: {
    gap: Spacing.lg,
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
  detailCard: {
    gap: Spacing.md,
  },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.sm,
  },
  barRow: {
    gap: 6,
  },
  barLabelRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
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
  pill: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: Radii.full,
  },
  healthRow: {
    gap: 4,
  },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    paddingHorizontal: Spacing.md,
    minHeight: 46,
    borderRadius: Radii.md,
    borderWidth: 1,
  },
  searchInput: {
    flex: 1,
    paddingVertical: 8,
  },
  listItemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
    paddingVertical: Spacing.sm + 2,
  },
  avatarCircle: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
  },
  filterRow: {
    gap: Spacing.sm,
    paddingVertical: 2,
  },
  filterChip: {
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.sm,
    borderRadius: Radii.full,
    borderWidth: 1,
  },
  auditRow: {
    paddingVertical: Spacing.sm,
    gap: 3,
  },
  policyGroup: {
    gap: 8,
  },
  segmented: {
    flexDirection: 'row',
    borderRadius: Radii.md,
    borderWidth: 1,
    padding: 3,
    gap: 3,
  },
  segBtn: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: Radii.sm,
    alignItems: 'center',
  },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.md,
  },
  stepperRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.md,
  },
  stepperControls: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.xs,
  },
  stepBtn: {
    width: 34,
    height: 34,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  footerActions: {
    marginTop: Spacing.sm,
  },
  backdrop: {
    flex: 1,
    justifyContent: 'center',
    padding: Spacing.xl,
  },
  modalCard: {
    borderRadius: Radii.xl,
    borderWidth: 1,
    padding: Spacing.xl,
    gap: Spacing.md,
  },
  modalActions: {
    gap: Spacing.sm,
    marginTop: Spacing.xs,
  },
});
