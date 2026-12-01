import { router, useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppIcon } from '@/components/ui/AppIcon';
import { Card } from '@/components/ui/Card';
import { ConfirmationModal } from '@/components/ui/ConfirmationModal';
import { Divider } from '@/components/ui/Divider';
import { IconButton } from '@/components/ui/IconButton';
import { PrimaryButton } from '@/components/ui/PrimaryButton';
import { ScreenBackground } from '@/components/ui/ScreenBackground';
import { SecondaryButton } from '@/components/ui/SecondaryButton';
import { TextField } from '@/components/ui/TextField';
import { ToggleSwitch } from '@/components/ui/ToggleSwitch';
import { Layout, Radii, Spacing, Typography } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';
import { adminDeleteUserCascade, adminUpdateUser } from '@/services/firebase/adminService';
import { useAdminStore } from '@/store/adminStore';
import { useSettingsStore } from '@/store/settingsStore';
import type { AccountStatus, UserRole } from '@/types/settings';
import { formatFullDateTime } from '@/utils/date';

const ROLE_OPTIONS: { value: UserRole; label: string }[] = [
  { value: 'user', label: 'User' },
  { value: 'admin', label: 'Admin' },
];

const STATUS_OPTIONS: { value: AccountStatus; label: string }[] = [
  { value: 'active', label: 'Active' },
  { value: 'disabled', label: 'Disabled' },
];

export default function AdminUserDetailScreen() {
  const palette = useAppTheme();
  const insets = useSafeAreaInsets();
  const { uid } = useLocalSearchParams<{ uid: string }>();

  const currentUser = useSettingsStore((s) => s.user);
  const showToast = useSettingsStore((s) => s.showToast);

  const users = useAdminStore((s) => s.users);
  const sessions = useAdminStore((s) => s.sessions);

  const targetUser = useMemo(() => users.find((u) => u.uid === uid) ?? null, [users, uid]);

  const userStats = useMemo(() => {
    if (!uid) return { sessionCount: 0, completedCount: 0, focusHours: '0.0' };
    const userSessions = sessions.filter((s) => s.ownerUid === uid);
    const totalSeconds = userSessions.reduce((acc, s) => acc + (s.actualFocusSeconds || 0), 0);
    const completedCount = userSessions.filter((s) => s.status === 'completed').length;
    return {
      sessionCount: userSessions.length,
      completedCount,
      focusHours: (totalSeconds / 3600).toFixed(1),
    };
  }, [uid, sessions]);

  const [overrides, setOverrides] = useState<{
    displayName?: string;
    role?: UserRole;
    emailVerified?: boolean;
    accountStatus?: AccountStatus;
  }>({});
  const [submitted, setSubmitted] = useState(false);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | undefined>(undefined);
  const [deleteModalOpen, setDeleteModalOpen] = useState(false);

  const displayName = overrides.displayName ?? targetUser?.displayName ?? '';
  const role = overrides.role ?? targetUser?.role ?? 'user';
  const emailVerified = overrides.emailVerified ?? targetUser?.emailVerified ?? true;
  const accountStatus = overrides.accountStatus ?? targetUser?.accountStatus ?? 'active';

  const setDisplayName = (val: string) => setOverrides((p) => ({ ...p, displayName: val }));
  const setRole = (val: UserRole) => setOverrides((p) => ({ ...p, role: val }));
  const setEmailVerified = (val: boolean) => setOverrides((p) => ({ ...p, emailVerified: val }));
  const setAccountStatus = (val: AccountStatus) =>
    setOverrides((p) => ({ ...p, accountStatus: val }));

  // Strict Anti-Lockout Guardrail
  const isSelfAdmin = Boolean(
    currentUser && targetUser && currentUser.uid === targetUser.uid,
  );

  if (!targetUser) {
    return (
      <ScreenBackground variant="surface">
        <View style={[styles.missingWrap, { paddingTop: insets.top + Spacing.xl }]}>
          <IconButton icon="arrow" accessibilityLabel="Back" onPress={() => router.back()} />
          <Text style={[Typography.h2, { color: palette.text, marginTop: Spacing.lg }]}>
            User not found
          </Text>
          <Text style={[Typography.body, { color: palette.textMuted }]}>
            This user profile may have been deleted from Firestore.
          </Text>
        </View>
      </ScreenBackground>
    );
  }

  const nameError = submitted && !displayName.trim() ? 'Display name cannot be empty.' : undefined;

  const handleSave = async () => {
    setSubmitted(true);
    setErrorMsg(undefined);
    if (!displayName.trim()) return;

    setSaving(true);
    try {
      await adminUpdateUser(
        targetUser.uid,
        {
          displayName: displayName.trim(),
          role: isSelfAdmin ? 'admin' : role,
          emailVerified,
          accountStatus: isSelfAdmin ? 'active' : accountStatus,
        },
        currentUser?.email,
      );
      showToast(`Updated "${displayName.trim()}" in Firestore.`, 'success');
      router.back();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to update user.');
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (isSelfAdmin) return;
    setDeleteModalOpen(false);
    setDeleting(true);
    setErrorMsg(undefined);
    try {
      const result = await adminDeleteUserCascade(targetUser, currentUser?.email);
      showToast(
        `Deleted "${targetUser.displayName}" (${result.deletedRecords} associated record(s) removed).`,
        'info',
      );
      router.back();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to delete user.');
      setDeleting(false);
    }
  };

  return (
    <ScreenBackground variant="surface">
      <KeyboardAvoidingView
        style={styles.flexOne}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView
          contentContainerStyle={[
            styles.scrollContent,
            {
              paddingTop: insets.top + Spacing.md,
              paddingBottom: insets.bottom + Spacing.xxxl,
            },
          ]}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.inner}>
            {/* Top Back Header */}
            <View style={styles.topBar}>
              <IconButton
                icon="arrow"
                accessibilityLabel="Back to Users"
                onPress={() => router.back()}
              />
              <View style={styles.flexOne}>
                <Text style={[Typography.eyebrow, { color: palette.accentMint }]}>
                  User Detail &amp; Edit
                </Text>
                <Text style={[Typography.h2, { color: palette.text }]} numberOfLines={1}>
                  {targetUser.displayName}
                </Text>
              </View>
            </View>

            {/* Profile Metadata & Live Stats */}
            <Card style={styles.metaCard}>
              <View style={styles.identityRow}>
                <View style={[styles.avatarLg, { backgroundColor: palette.sageTint }]}>
                  <Text style={[Typography.h3, { color: palette.accentMint }]}>
                    {targetUser.initials}
                  </Text>
                </View>
                <View style={styles.flexOne}>
                  <Text style={[Typography.bodySemiBold, { color: palette.text }]}>
                    {targetUser.email}
                  </Text>
                  <Text style={[Typography.small, { color: palette.textMuted }]} numberOfLines={1}>
                    UID: {targetUser.uid}
                  </Text>
                </View>
              </View>

              <View style={styles.statsStrip}>
                <View
                  style={[
                    styles.statBox,
                    { backgroundColor: palette.surfaceMuted, borderColor: palette.borderSubtle },
                  ]}
                >
                  <Text style={[Typography.h2, { color: palette.text }]}>
                    {userStats.focusHours}h
                  </Text>
                  <Text style={[Typography.small, { color: palette.textMuted }]}>Focused</Text>
                </View>
                <View
                  style={[
                    styles.statBox,
                    { backgroundColor: palette.surfaceMuted, borderColor: palette.borderSubtle },
                  ]}
                >
                  <Text style={[Typography.h2, { color: palette.text }]}>
                    {userStats.sessionCount}
                  </Text>
                  <Text style={[Typography.small, { color: palette.textMuted }]}>Sessions</Text>
                </View>
                <View
                  style={[
                    styles.statBox,
                    { backgroundColor: palette.surfaceMuted, borderColor: palette.borderSubtle },
                  ]}
                >
                  <Text style={[Typography.h2, { color: palette.successText }]}>
                    {userStats.completedCount}
                  </Text>
                  <Text style={[Typography.small, { color: palette.textMuted }]}>Completed</Text>
                </View>
              </View>

              <View style={styles.metaRows}>
                <Text style={[Typography.small, { color: palette.textMuted }]}>
                  Last Login: {formatFullDateTime(targetUser.signedInAt)}
                </Text>
                {targetUser.createdAt ? (
                  <Text style={[Typography.small, { color: palette.textMuted }]}>
                    Created: {formatFullDateTime(targetUser.createdAt)}
                  </Text>
                ) : null}
                {targetUser.acceptedTermsAt ? (
                  <Text style={[Typography.small, { color: palette.textMuted }]}>
                    Terms Accepted: {formatFullDateTime(targetUser.acceptedTermsAt)}
                  </Text>
                ) : null}
              </View>
            </Card>

            {/* Edit Form */}
            <Card style={styles.formCard}>
              <Text style={[Typography.h3, { color: palette.text }]}>Edit Profile &amp; Access</Text>

              <TextField
                label="Display Name"
                placeholder="User display name"
                icon="user"
                value={displayName}
                onChangeText={setDisplayName}
                error={nameError}
              />

              <Divider />

              {/* Role Control (locked on active admin's own row) */}
              <View style={styles.fieldGroup}>
                <Text style={[Typography.caption, { color: palette.textSecondary, fontWeight: '600' }]}>
                  Role
                </Text>
                <View
                  style={[
                    styles.segmented,
                    { backgroundColor: palette.surfaceMuted, borderColor: palette.border },
                  ]}
                >
                  {ROLE_OPTIONS.map((opt) => {
                    const active = role === opt.value;
                    const blockedDemote = isSelfAdmin && opt.value !== 'admin';
                    return (
                      <Pressable
                        key={opt.value}
                        disabled={blockedDemote}
                        onPress={() => setRole(opt.value)}
                        style={[
                          styles.segBtn,
                          active && { backgroundColor: palette.surfaceGlassStrong },
                          blockedDemote && styles.disabledBtn,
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
                {isSelfAdmin ? (
                  <Text style={[Typography.small, { color: palette.warningText }]}>
                    Self-lockout protection: your active admin account cannot be demoted or
                    disabled.
                  </Text>
                ) : null}
              </View>

              <Divider />

              {/* Account Status Control */}
              <View style={styles.fieldGroup}>
                <Text style={[Typography.caption, { color: palette.textSecondary, fontWeight: '600' }]}>
                  Account Status
                </Text>
                <View
                  style={[
                    styles.segmented,
                    { backgroundColor: palette.surfaceMuted, borderColor: palette.border },
                  ]}
                >
                  {STATUS_OPTIONS.map((opt) => {
                    const active = accountStatus === opt.value;
                    const blockedDisable = isSelfAdmin && opt.value === 'disabled';
                    return (
                      <Pressable
                        key={opt.value}
                        disabled={blockedDisable}
                        onPress={() => setAccountStatus(opt.value)}
                        style={[
                          styles.segBtn,
                          active && {
                            backgroundColor:
                              opt.value === 'disabled'
                                ? palette.dangerSoft
                                : palette.surfaceGlassStrong,
                          },
                          blockedDisable && styles.disabledBtn,
                        ]}
                      >
                        <Text
                          style={[
                            Typography.caption,
                            {
                              color: active
                                ? opt.value === 'disabled'
                                  ? palette.dangerText
                                  : palette.accentMint
                                : palette.textMuted,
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

              <Divider />

              {/* Email Verified Toggle */}
              <View style={styles.switchRow}>
                <View style={styles.flexOne}>
                  <Text style={[Typography.bodySemiBold, { color: palette.text }]}>
                    Email Verified
                  </Text>
                  <Text style={[Typography.small, { color: palette.textMuted }]}>
                    Verified accounts are allowed to sign in
                  </Text>
                </View>
                <ToggleSwitch value={emailVerified} onValueChange={setEmailVerified} />
              </View>
            </Card>

            {errorMsg ? (
              <View
                style={[
                  styles.errorBanner,
                  { backgroundColor: palette.dangerSoft, borderColor: palette.danger },
                ]}
              >
                <AppIcon name="alert" size={16} color={palette.dangerText} />
                <Text style={[Typography.small, { color: palette.dangerText, flex: 1 }]}>
                  {errorMsg}
                </Text>
              </View>
            ) : null}

            <PrimaryButton
              title="Save Changes"
              tone="energy"
              onPress={handleSave}
              loading={saving}
              disabled={saving || deleting}
            />

            {/* Cascade Delete — strictly hidden for currently logged-in admin */}
            {!isSelfAdmin ? (
              <Card style={{ ...styles.formCard, borderColor: palette.danger }}>
                <Text style={[Typography.bodySemiBold, { color: palette.dangerText }]}>
                  Danger Zone
                </Text>
                <Text style={[Typography.small, { color: palette.textMuted }]}>
                  Permanently removes this user&apos;s Firestore profile and cascades deletion of
                  all associated account data.
                </Text>
                <SecondaryButton
                  title={deleting ? 'Deleting user...' : 'Delete User & Cascade Data'}
                  icon="trash"
                  variant="dangerOutline"
                  fullWidth
                  disabled={saving || deleting}
                  onPress={() => setDeleteModalOpen(true)}
                />
              </Card>
            ) : null}
          </View>
        </ScrollView>
      </KeyboardAvoidingView>

      <ConfirmationModal
        visible={deleteModalOpen}
        title="Delete user permanently?"
        description={`This will permanently remove "${targetUser.displayName}" (${targetUser.email}) and cascade-delete all associated account data from Firestore. This cannot be undone.`}
        confirmLabel="Delete User"
        destructive
        icon="trash"
        onCancel={() => setDeleteModalOpen(false)}
        onConfirm={() => void handleConfirmDelete()}
      />
    </ScreenBackground>
  );
}

const styles = StyleSheet.create({
  flexOne: {
    flex: 1,
  },
  missingWrap: {
    flex: 1,
    paddingHorizontal: Spacing.xl,
    gap: Spacing.sm,
  },
  scrollContent: {
    paddingHorizontal: Spacing.xl,
    alignItems: 'center',
  },
  inner: {
    width: '100%',
    maxWidth: Layout.maxContentWidth,
    gap: Spacing.lg,
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
  },
  metaCard: {
    gap: Spacing.md,
  },
  identityRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
  },
  avatarLg: {
    width: 52,
    height: 52,
    borderRadius: 26,
    alignItems: 'center',
    justifyContent: 'center',
  },
  statsStrip: {
    flexDirection: 'row',
    gap: Spacing.sm,
  },
  statBox: {
    flex: 1,
    borderRadius: Radii.md,
    borderWidth: 1,
    paddingVertical: Spacing.sm + 2,
    alignItems: 'center',
    gap: 2,
  },
  metaRows: {
    gap: 3,
  },
  formCard: {
    gap: Spacing.md,
  },
  fieldGroup: {
    gap: 8,
  },
  segmented: {
    flexDirection: 'row',
    borderRadius: Radii.md,
    borderWidth: 1,
    padding: 4,
    gap: 4,
  },
  segBtn: {
    flex: 1,
    minHeight: 38,
    borderRadius: Radii.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  disabledBtn: {
    opacity: 0.35,
  },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.md,
  },
  errorBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    padding: Spacing.md,
    borderRadius: Radii.md,
    borderWidth: 1,
  },
});
