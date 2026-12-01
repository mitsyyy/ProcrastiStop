import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { StayFreeAppPickerModal } from '@/components/blocker/AppPickerModal';
import { AppIcon } from '@/components/ui/AppIcon';
import { Card } from '@/components/ui/Card';
import { ConfirmationModal } from '@/components/ui/ConfirmationModal';
import { Divider } from '@/components/ui/Divider';
import { PrimaryButton } from '@/components/ui/PrimaryButton';
import { ScreenBackground } from '@/components/ui/ScreenBackground';
import { SecondaryButton } from '@/components/ui/SecondaryButton';
import { SelectField } from '@/components/ui/SelectField';
import { TimeOfDayPicker } from '@/components/ui/TimeOfDayPicker';
import { ToggleSwitch } from '@/components/ui/ToggleSwitch';
import { FOCUS_DURATION_PRESETS, REMINDER_LEAD_OPTIONS } from '@/constants/categories';
import { Layout, Radii, Spacing, Typography } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';
import { focusRepository } from '@/repositories/focusRepository';
import { useAdminStore } from '@/store/adminStore';
import { useBlockerStore } from '@/store/blockerStore';
import { useFocusStore } from '@/store/focusStore';
import { useSettingsStore } from '@/store/settingsStore';
import type { GlobalSystemPolicy } from '@/types/settings';

const DAILY_NUDGE_OPTIONS = [3, 4, 5, 6, 8] as const;

export default function AdminPoliciesScreen() {
  const palette = useAppTheme();
  const insets = useSafeAreaInsets();

  const currentUser = useSettingsStore((s) => s.user);
  const globalPolicy = useSettingsStore((s) => s.globalPolicy);
  const updateGlobalPolicy = useSettingsStore((s) => s.updateGlobalPolicy);
  const appendAdminAuditLog = useSettingsStore((s) => s.appendAdminAuditLog);
  const signOut = useSettingsStore((s) => s.signOut);
  const showToast = useSettingsStore((s) => s.showToast);

  const sessions = useAdminStore((s) => s.sessions);
  const stopAdminStreams = useAdminStore((s) => s.stopAdminStreams);

  const activeSession = useFocusStore((s) => s.activeSession);
  const forceResetStuckSessions = useFocusStore((s) => s.forceResetStuckSessions);

  const installedApps = useBlockerStore((s) => s.installedApps);
  const loadingApps = useBlockerStore((s) => s.loadingApps);
  const loadInstalledApps = useBlockerStore((s) => s.loadInstalledApps);

  const [draftOverrides, setDraftOverrides] = useState<Partial<GlobalSystemPolicy>>({});
  const [newPackageInput, setNewPackageInput] = useState('');
  const [packageError, setPackageError] = useState<string | undefined>(undefined);
  const [saving, setSaving] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [appPickerOpen, setAppPickerOpen] = useState(false);
  const [forceResetConfirmOpen, setForceResetConfirmOpen] = useState(false);
  const [logoutConfirmOpen, setLogoutConfirmOpen] = useState(false);

  const draft = useMemo<GlobalSystemPolicy>(
    () => ({ ...globalPolicy, ...draftOverrides }),
    [globalPolicy, draftOverrides],
  );

  const updateDraft = (updater: (prev: GlobalSystemPolicy) => Partial<GlobalSystemPolicy>) => {
    setDraftOverrides((prevOverrides) => ({
      ...prevOverrides,
      ...updater({ ...globalPolicy, ...prevOverrides }),
    }));
  };

  const remotePolicySignature = JSON.stringify({
    focusDefaultMinutes: globalPolicy.focusDefaultMinutes,
    remindBeforeSessionMinutes: globalPolicy.remindBeforeSessionMinutes,
    defaultDailySessionStartTime: globalPolicy.defaultDailySessionStartTime,
    defaultDailyReminderCount: globalPolicy.defaultDailyReminderCount,
    notificationsEnabled: globalPolicy.notificationsEnabled,
    defaultBlockerEnabled: globalPolicy.defaultBlockerEnabled,
    defaultBlockDuringFocus: globalPolicy.defaultBlockDuringFocus,
    defaultAllowEmergencyExit: globalPolicy.defaultAllowEmergencyExit,
    defaultBlockedAppPackages: globalPolicy.defaultBlockedAppPackages,
    checkpointEnabled: globalPolicy.checkpointEnabled,
    aiCheckpointConfidenceThreshold: globalPolicy.aiCheckpointConfidenceThreshold,
    aiMediaPipeThreshold: globalPolicy.aiMediaPipeThreshold,
  });

  const draftSignature = JSON.stringify({
    focusDefaultMinutes: draft.focusDefaultMinutes,
    remindBeforeSessionMinutes: draft.remindBeforeSessionMinutes,
    defaultDailySessionStartTime: draft.defaultDailySessionStartTime,
    defaultDailyReminderCount: draft.defaultDailyReminderCount,
    notificationsEnabled: draft.notificationsEnabled,
    defaultBlockerEnabled: draft.defaultBlockerEnabled,
    defaultBlockDuringFocus: draft.defaultBlockDuringFocus,
    defaultAllowEmergencyExit: draft.defaultAllowEmergencyExit,
    defaultBlockedAppPackages: draft.defaultBlockedAppPackages,
    checkpointEnabled: draft.checkpointEnabled,
    aiCheckpointConfidenceThreshold: draft.aiCheckpointConfidenceThreshold,
    aiMediaPipeThreshold: draft.aiMediaPipeThreshold,
  });

  const hasUnsavedChanges = draftSignature !== remotePolicySignature;

  const stuckFirestoreSessions = useMemo(
    () =>
      sessions.filter(
        (s) => s.status === 'active' || s.status === 'paused' || s.status === 'checkpoint',
      ),
    [sessions],
  );
  const stuckSessionsCount =
    stuckFirestoreSessions.length +
    (activeSession && !stuckFirestoreSessions.some((s) => s.id === activeSession.id) ? 1 : 0);

  const fineThresholdPct = Math.round((draft.aiCheckpointConfidenceThreshold ?? 0.45) * 100);
  const mediaPipeThresholdPct = Math.round((draft.aiMediaPipeThreshold ?? 0.28) * 100);

  const handleAddPackage = () => {
    const clean = newPackageInput.trim();
    if (!clean) {
      setPackageError('Enter an Android package name (e.g. com.instagram.android).');
      return;
    }
    if (!/^[a-zA-Z0-9_]+(\.[a-zA-Z0-9_]+)+$/.test(clean)) {
      setPackageError('Use a valid package format like com.example.app.');
      return;
    }
    if (draft.defaultBlockedAppPackages.includes(clean)) {
      setPackageError('This package is already in the default block list.');
      return;
    }
    setPackageError(undefined);
    setNewPackageInput('');
    updateDraft((prev) => ({
      defaultBlockedAppPackages: [...prev.defaultBlockedAppPackages, clean],
    }));
  };

  const handleRemovePackage = (pkg: string) => {
    updateDraft((prev) => ({
      defaultBlockedAppPackages: prev.defaultBlockedAppPackages.filter((item) => item !== pkg),
    }));
  };

  const handleSavePolicies = async () => {
    setSaving(true);
    try {
      const sanitizedDailyReminders = Math.max(3, draft.defaultDailyReminderCount || 3);
      await updateGlobalPolicy({
        focusDefaultMinutes: draft.focusDefaultMinutes,
        remindBeforeSessionMinutes: draft.remindBeforeSessionMinutes,
        defaultDailySessionStartTime: draft.defaultDailySessionStartTime,
        defaultDailyReminderCount: sanitizedDailyReminders,
        notificationsEnabled: draft.notificationsEnabled,
        defaultBlockerEnabled: draft.defaultBlockerEnabled,
        defaultBlockDuringFocus: draft.defaultBlockDuringFocus,
        defaultAllowEmergencyExit: draft.defaultAllowEmergencyExit,
        defaultBlockedAppPackages: draft.defaultBlockedAppPackages,
        checkpointEnabled: draft.checkpointEnabled,
        aiCheckpointConfidenceThreshold: draft.aiCheckpointConfidenceThreshold,
        aiMediaPipeThreshold: draft.aiMediaPipeThreshold,
      });

      await appendAdminAuditLog(
        'ADMIN_POLICY_SAVED',
        `Saved global policies: ${draft.focusDefaultMinutes}m focus, ${draft.remindBeforeSessionMinutes}m lead, ${draft.defaultDailySessionStartTime} start, ${sanitizedDailyReminders}x nudges, ${draft.defaultBlockedAppPackages.length} blocked apps, AI ${fineThresholdPct}%/${mediaPipeThresholdPct}%.`,
      );
      setDraftOverrides({});
      showToast('Global policies saved to Firestore.', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to save policies.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleForceReset = async () => {
    setForceResetConfirmOpen(false);
    setResetting(true);
    try {
      const { resetSessionId } = await forceResetStuckSessions();
      const nowIso = new Date().toISOString();
      let remoteCleared = 0;

      for (const s of stuckFirestoreSessions) {
        if (!s.ownerUid) continue;
        await focusRepository.updateSessionForUser(s.ownerUid, s.id, {
          status: 'cancelled',
          endedAt: nowIso,
        });
        remoteCleared += 1;
      }

      await appendAdminAuditLog(
        'FORCE_RESET_SESSION',
        remoteCleared > 0 || resetSessionId
          ? `Force-reset ${remoteCleared} Firestore session(s)${resetSessionId ? ` + local session ${resetSessionId}` : ''} and cleared active locks.`
          : 'Executed system-wide session lock & foreground service reset.',
      );
      showToast('Stuck sessions and active locks cleared cleanly.', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to force-reset sessions.', 'error');
    } finally {
      setResetting(false);
    }
  };

  const handleAdminLogout = async () => {
    setLogoutConfirmOpen(false);
    stopAdminStreams();
    await signOut();
    showToast('Signed out of Admin Portal.', 'info');
    router.replace('/(auth)/login');
  };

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
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.inner}>
          {/* Compact Top Bar */}
          <View style={styles.rowBetween}>
            <View style={styles.flexOne}>
              <Text style={[Typography.eyebrow, { color: palette.accentMint }]}>
                systemSettings / global
              </Text>
              <Text style={[Typography.h1, { color: palette.text }]}>Policies</Text>
              <Text style={[Typography.small, { color: palette.textMuted }]} numberOfLines={1}>
                Signed in as {currentUser?.displayName ?? 'Admin'} ({currentUser?.email ?? ''})
              </Text>
            </View>
            {hasUnsavedChanges ? (
              <View style={[styles.unsavedPill, { backgroundColor: palette.warningSoft }]}>
                <Text
                  style={[
                    Typography.small,
                    { color: palette.warningText, fontWeight: '700', fontSize: 11 },
                  ]}
                >
                  Unsaved
                </Text>
              </View>
            ) : null}
          </View>

          {/* Default Reminder Rules */}
          <Card style={styles.detailCard}>
            <Text style={[Typography.h3, { color: palette.text }]}>Default Reminder Rules</Text>

            <SelectField
              label="Default focus duration"
              value={String(draft.focusDefaultMinutes)}
              options={FOCUS_DURATION_PRESETS.map((m) => ({
                label: `${m} minutes`,
                value: String(m),
              }))}
              onChange={(v) => updateDraft((prev) => ({ ...prev, focusDefaultMinutes: Number(v) }))}
              icon="clock"
            />

            <SelectField
              label="Pre-session warning lead time"
              value={String(draft.remindBeforeSessionMinutes)}
              options={REMINDER_LEAD_OPTIONS.map((m) => ({
                label: `${m} minutes before session`,
                value: String(m),
              }))}
              onChange={(v) =>
                updateDraft((prev) => ({ ...prev, remindBeforeSessionMinutes: Number(v) }))
              }
              icon="bell"
            />

            <TimeOfDayPicker
              label="Default daily focus session start"
              value={draft.defaultDailySessionStartTime ?? '19:00'}
              onChange={(hhmm) =>
                updateDraft((prev) => ({ ...prev, defaultDailySessionStartTime: hhmm }))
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
                  const active = (draft.defaultDailyReminderCount ?? 3) === count;
                  return (
                    <Pressable
                      key={count}
                      onPress={() =>
                        updateDraft((prev) => ({ ...prev, defaultDailyReminderCount: count }))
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
                value={draft.notificationsEnabled}
                onValueChange={(v) => updateDraft((prev) => ({ ...prev, notificationsEnabled: v }))}
              />
            </View>
          </Card>

          {/* App-Blocker Defaults + Package CRUD */}
          <Card style={styles.detailCard}>
            <Text style={[Typography.h3, { color: palette.text }]}>App-Blocker Defaults</Text>

            <View style={styles.switchRow}>
              <View style={styles.flexOne}>
                <Text style={[Typography.bodySemiBold, { color: palette.text }]}>
                  Enable distraction guard
                </Text>
                <Text style={[Typography.small, { color: palette.textMuted }]}>
                  {draft.defaultBlockedAppPackages.length} default blocked package
                  {draft.defaultBlockedAppPackages.length === 1 ? '' : 's'}
                </Text>
              </View>
              <ToggleSwitch
                value={draft.defaultBlockerEnabled}
                onValueChange={(v) => updateDraft((prev) => ({ ...prev, defaultBlockerEnabled: v }))}
              />
            </View>

            <Divider />

            <View style={styles.switchRow}>
              <View style={styles.flexOne}>
                <Text style={[Typography.bodySemiBold, { color: palette.text }]}>
                  Auto-restrict during focus
                </Text>
              </View>
              <ToggleSwitch
                value={draft.defaultBlockDuringFocus}
                disabled={!draft.defaultBlockerEnabled}
                onValueChange={(v) =>
                  updateDraft((prev) => ({ ...prev, defaultBlockDuringFocus: v }))
                }
              />
            </View>

            <Divider />

            <View style={styles.switchRow}>
              <View style={styles.flexOne}>
                <Text style={[Typography.bodySemiBold, { color: palette.text }]}>
                  Allow emergency override
                </Text>
              </View>
              <ToggleSwitch
                value={draft.defaultAllowEmergencyExit}
                disabled={!draft.defaultBlockerEnabled}
                onValueChange={(v) =>
                  updateDraft((prev) => ({ ...prev, defaultAllowEmergencyExit: v }))
                }
              />
            </View>

            <Divider />

            {/* Add / Remove Default Blocked App Packages */}
            <View style={styles.policyGroup}>
              <Text style={[Typography.caption, { color: palette.textSecondary, fontWeight: '600' }]}>
                Default Blocked App Packages
              </Text>
              <View style={styles.pkgInputRow}>
                <View
                  style={[
                    styles.pkgInputBox,
                    { backgroundColor: palette.surfaceGlass, borderColor: palette.border },
                  ]}
                >
                  <TextInput
                    value={newPackageInput}
                    onChangeText={(val) => {
                      setNewPackageInput(val);
                      if (packageError) setPackageError(undefined);
                    }}
                    placeholder="e.g. com.instagram.android"
                    placeholderTextColor={palette.placeholder}
                    autoCapitalize="none"
                    autoCorrect={false}
                    style={[Typography.caption, styles.pkgTextInput, { color: palette.text }]}
                  />
                </View>
                <Pressable
                  onPress={handleAddPackage}
                  accessibilityRole="button"
                  accessibilityLabel="Add blocked app package"
                  style={[styles.pkgAddBtn, { backgroundColor: palette.primary }]}
                >
                  <AppIcon name="plus" size={16} color="#ffffff" />
                  <Text style={[Typography.small, { color: '#ffffff', fontWeight: '700' }]}>
                    Add
                  </Text>
                </Pressable>
              </View>
              {packageError ? (
                <Text style={[Typography.small, { color: palette.dangerText }]}>{packageError}</Text>
              ) : null}

              {draft.defaultBlockedAppPackages.length > 0 ? (
                <View style={styles.pkgChipsWrap}>
                  {draft.defaultBlockedAppPackages.map((pkg) => (
                    <View
                      key={pkg}
                      style={[
                        styles.pkgChip,
                        { backgroundColor: palette.surfaceMuted, borderColor: palette.border },
                      ]}
                    >
                      <Text
                        style={[Typography.small, { color: palette.text, maxWidth: 210 }]}
                        numberOfLines={1}
                      >
                        {pkg}
                      </Text>
                      <Pressable
                        onPress={() => handleRemovePackage(pkg)}
                        hitSlop={6}
                        accessibilityLabel={`Remove ${pkg}`}
                      >
                        <AppIcon name="close" size={13} color={palette.dangerText} />
                      </Pressable>
                    </View>
                  ))}
                </View>
              ) : (
                <Text style={[Typography.small, { color: palette.textMuted }]}>
                  No default blocked packages configured yet.
                </Text>
              )}

              <SecondaryButton
                title={`Pick From Installed Apps (${draft.defaultBlockedAppPackages.length})`}
                icon="shield"
                fullWidth
                onPress={() => {
                  void loadInstalledApps();
                  setAppPickerOpen(true);
                }}
              />
            </View>
          </Card>

          {/* AI Checkpoint Thresholds */}
          <Card style={styles.detailCard}>
            <Text style={[Typography.h3, { color: palette.text }]}>AI Checkpoint Thresholds</Text>

            <View style={styles.switchRow}>
              <View style={styles.flexOne}>
                <Text style={[Typography.bodySemiBold, { color: palette.text }]}>
                  Require AI Camera Checkpoint by default
                </Text>
              </View>
              <ToggleSwitch
                value={draft.checkpointEnabled}
                onValueChange={(v) => updateDraft((prev) => ({ ...prev, checkpointEnabled: v }))}
              />
            </View>

            <Divider />

            <View style={styles.stepperRow}>
              <View style={styles.flexOne}>
                <Text style={[Typography.bodySemiBold, { color: palette.text }]}>
                  ML Kit Confidence Threshold
                </Text>
                <Text style={[Typography.small, { color: palette.textMuted }]}>
                  Minimum fine-label confidence (30%–75%)
                </Text>
              </View>
              <View style={styles.stepperControls}>
                <Pressable
                  onPress={() => {
                    const next = Math.max(
                      0.3,
                      Math.round(((draft.aiCheckpointConfidenceThreshold ?? 0.45) - 0.05) * 100) /
                        100,
                    );
                    updateDraft((prev) => ({ ...prev, aiCheckpointConfidenceThreshold: next }));
                  }}
                  style={[styles.stepBtn, { backgroundColor: palette.surfaceMuted }]}
                >
                  <Text style={[Typography.h3, { color: palette.text }]}>−</Text>
                </Pressable>
                <Text
                  style={[
                    Typography.bodySemiBold,
                    { color: palette.accentMint, minWidth: 44, textAlign: 'center' },
                  ]}
                >
                  {fineThresholdPct}%
                </Text>
                <Pressable
                  onPress={() => {
                    const next = Math.min(
                      0.75,
                      Math.round(((draft.aiCheckpointConfidenceThreshold ?? 0.45) + 0.05) * 100) /
                        100,
                    );
                    updateDraft((prev) => ({ ...prev, aiCheckpointConfidenceThreshold: next }));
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
                      Math.round(((draft.aiMediaPipeThreshold ?? 0.28) - 0.02) * 100) / 100,
                    );
                    updateDraft((prev) => ({ ...prev, aiMediaPipeThreshold: next }));
                  }}
                  style={[styles.stepBtn, { backgroundColor: palette.surfaceMuted }]}
                >
                  <Text style={[Typography.h3, { color: palette.text }]}>−</Text>
                </Pressable>
                <Text
                  style={[
                    Typography.bodySemiBold,
                    { color: palette.accentMint, minWidth: 44, textAlign: 'center' },
                  ]}
                >
                  {mediaPipeThresholdPct}%
                </Text>
                <Pressable
                  onPress={() => {
                    const next = Math.min(
                      0.6,
                      Math.round(((draft.aiMediaPipeThreshold ?? 0.28) + 0.02) * 100) / 100,
                    );
                    updateDraft((prev) => ({ ...prev, aiMediaPipeThreshold: next }));
                  }}
                  style={[styles.stepBtn, { backgroundColor: palette.surfaceMuted }]}
                >
                  <Text style={[Typography.h3, { color: palette.text }]}>+</Text>
                </Pressable>
              </View>
            </View>
          </Card>

          {/* Explicit Save Changes CTA */}
          <PrimaryButton
            title={hasUnsavedChanges ? 'Save Changes' : 'All Changes Saved'}
            tone="energy"
            onPress={() => void handleSavePolicies()}
            loading={saving}
            disabled={saving || !hasUnsavedChanges}
          />

          {/* Emergency Recovery */}
          <Card style={styles.detailCard}>
            <Text style={[Typography.h3, { color: palette.text }]}>
              Emergency Recovery · Stuck Sessions
            </Text>
            <Text style={[Typography.small, { color: palette.textMuted }]}>
              {stuckSessionsCount > 0
                ? `${stuckSessionsCount} active/paused/checkpoint session(s) detected across Firestore.`
                : 'No stuck sessions detected. You can still clear orphaned sessions and native locks.'}
            </Text>
            <SecondaryButton
              title={resetting ? 'Resetting...' : 'Force-Reset Stuck Sessions & Locks'}
              icon="refresh"
              variant="dangerOutline"
              fullWidth
              disabled={resetting || saving}
              onPress={() => setForceResetConfirmOpen(true)}
            />
          </Card>

          {/* Single Admin Logout Action (zero duplicate logout buttons) */}
          <Card style={styles.detailCard}>
            <Text style={[Typography.h3, { color: palette.text }]}>Administrator Session</Text>
            <Text style={[Typography.small, { color: palette.textMuted }]}>
              Cleanly unsubscribes all live Firestore listeners and returns to standard sign-in.
            </Text>
            <SecondaryButton
              title="Log Out of Admin Portal"
              icon="logout"
              variant="dangerOutline"
              fullWidth
              onPress={() => setLogoutConfirmOpen(true)}
            />
          </Card>
        </View>
      </ScrollView>

      <StayFreeAppPickerModal
        visible={appPickerOpen}
        installedApps={installedApps}
        loadingApps={loadingApps}
        initialSelectedPackages={draft.defaultBlockedAppPackages}
        onClose={() => setAppPickerOpen(false)}
        onSaveSelection={(pkgs) => {
          updateDraft(() => ({
            defaultBlockedAppPackages: Array.from(new Set(pkgs)),
          }));
        }}
        onRefreshApps={() => void loadInstalledApps(true)}
      />

      <ConfirmationModal
        visible={forceResetConfirmOpen}
        title="Force-reset stuck sessions?"
        description="This immediately cancels any active, paused, or checkpoint sessions in Firestore, stops foreground countdown/blocker services, and releases Alarm Gate exit locks."
        confirmLabel="Force Reset"
        destructive
        icon="refresh"
        onCancel={() => setForceResetConfirmOpen(false)}
        onConfirm={() => void handleForceReset()}
      />

      <ConfirmationModal
        visible={logoutConfirmOpen}
        title="Sign out of Admin Portal?"
        description="All live Firestore listeners will be unsubscribed and you will return to the standard login screen."
        confirmLabel="Log Out"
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
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.sm,
  },
  unsavedPill: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: Radii.full,
  },
  detailCard: {
    gap: Spacing.md,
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
  pkgInputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
  },
  pkgInputBox: {
    flex: 1,
    borderRadius: Radii.md,
    borderWidth: 1,
    paddingHorizontal: Spacing.md,
    minHeight: 42,
    justifyContent: 'center',
  },
  pkgTextInput: {
    paddingVertical: 8,
  },
  pkgAddBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: Spacing.md,
    minHeight: 42,
    borderRadius: Radii.md,
  },
  pkgChipsWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.xs + 2,
  },
  pkgChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: Radii.full,
    borderWidth: 1,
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
});
