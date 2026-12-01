import { router } from 'expo-router';
import { useState } from 'react';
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
import { Divider } from '@/components/ui/Divider';
import { IconButton } from '@/components/ui/IconButton';
import { PrimaryButton } from '@/components/ui/PrimaryButton';
import { ScreenBackground } from '@/components/ui/ScreenBackground';
import { TextField } from '@/components/ui/TextField';
import { ToggleSwitch } from '@/components/ui/ToggleSwitch';
import { Layout, Radii, Spacing, Typography } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';
import { adminCreateUser } from '@/services/firebase/adminService';
import { useSettingsStore } from '@/store/settingsStore';
import type { UserRole } from '@/types/settings';
import { validateEmail, validatePassword } from '@/utils/validation';

const ROLE_OPTIONS: { value: UserRole; label: string }[] = [
  { value: 'user', label: 'Standard User' },
  { value: 'admin', label: 'Administrator' },
];

export default function AdminCreateUserScreen() {
  const palette = useAppTheme();
  const insets = useSafeAreaInsets();

  const currentUser = useSettingsStore((s) => s.user);
  const showToast = useSettingsStore((s) => s.showToast);

  const [displayName, setDisplayName] = useState('');
  const [email, setEmail] = useState('');
  const [temporaryPassword, setTemporaryPassword] = useState('');
  const [hidePassword, setHidePassword] = useState(true);
  const [role, setRole] = useState<UserRole>('user');
  const [emailVerified, setEmailVerified] = useState(true);
  const [submitted, setSubmitted] = useState(false);
  const [submitError, setSubmitError] = useState<string | undefined>(undefined);
  const [saving, setSaving] = useState(false);

  const nameError = submitted && !displayName.trim() ? 'Display name is required.' : undefined;
  const emailCheck = validateEmail(email);
  const passwordCheck = validatePassword(temporaryPassword);

  const handleCreate = async () => {
    setSubmitted(true);
    setSubmitError(undefined);

    if (!displayName.trim() || !emailCheck.valid || !passwordCheck.valid) {
      return;
    }

    setSaving(true);
    try {
      const created = await adminCreateUser(
        {
          displayName,
          email,
          temporaryPassword,
          role,
          emailVerified,
        },
        currentUser?.email,
      );
      showToast(`Created user "${created.displayName}".`, 'success');
      router.back();
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Unable to create user.');
    } finally {
      setSaving(false);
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
            {/* Top Back Bar */}
            <View style={styles.topBar}>
              <IconButton
                icon="arrow"
                accessibilityLabel="Back to Users"
                onPress={() => router.back()}
              />
              <View style={styles.flexOne}>
                <Text style={[Typography.eyebrow, { color: palette.accentMint }]}>
                  User Management
                </Text>
                <Text style={[Typography.h2, { color: palette.text }]}>Add User</Text>
              </View>
            </View>

            <Card style={styles.formCard}>
              <TextField
                label="Display Name"
                placeholder="e.g. Jordan Cruz"
                icon="user"
                value={displayName}
                onChangeText={(val) => {
                  setDisplayName(val);
                  if (submitError) setSubmitError(undefined);
                }}
                error={nameError}
              />

              <TextField
                label="Email Address"
                placeholder="user@procrastistop.app"
                icon="mail"
                value={email}
                onChangeText={(val) => {
                  setEmail(val);
                  if (submitError) setSubmitError(undefined);
                }}
                keyboardType="email-address"
                autoCapitalize="none"
                error={submitted && !emailCheck.valid ? emailCheck.error : undefined}
              />

              <View style={styles.passwordWrap}>
                <TextField
                  label="Temporary Password"
                  placeholder="Minimum 6 characters"
                  icon="lock"
                  value={temporaryPassword}
                  onChangeText={(val) => {
                    setTemporaryPassword(val);
                    if (submitError) setSubmitError(undefined);
                  }}
                  secureTextEntry={hidePassword}
                  error={submitted && !passwordCheck.valid ? passwordCheck.error : undefined}
                />
                <Pressable
                  onPress={() => setHidePassword((v) => !v)}
                  style={styles.eyeToggle}
                  hitSlop={8}
                >
                  <Text style={[Typography.small, { color: palette.accentMint }]}>
                    {hidePassword ? 'Show password' : 'Hide password'}
                  </Text>
                </Pressable>
              </View>

              <Divider />

              {/* Role selector */}
              <View style={styles.fieldGroup}>
                <Text style={[Typography.caption, { color: palette.textSecondary, fontWeight: '600' }]}>
                  Account Role
                </Text>
                <View
                  style={[
                    styles.segmented,
                    { backgroundColor: palette.surfaceMuted, borderColor: palette.border },
                  ]}
                >
                  {ROLE_OPTIONS.map((opt) => {
                    const active = role === opt.value;
                    return (
                      <Pressable
                        key={opt.value}
                        onPress={() => setRole(opt.value)}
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

              <Divider />

              {/* Email Verified toggle */}
              <View style={styles.switchRow}>
                <View style={styles.flexOne}>
                  <Text style={[Typography.bodySemiBold, { color: palette.text }]}>
                    Mark Email Verified
                  </Text>
                  <Text style={[Typography.small, { color: palette.textMuted }]}>
                    Allows immediate login without OTP verification
                  </Text>
                </View>
                <ToggleSwitch value={emailVerified} onValueChange={setEmailVerified} />
              </View>
            </Card>

            {submitError ? (
              <View
                style={[
                  styles.errorBanner,
                  { backgroundColor: palette.dangerSoft, borderColor: palette.danger },
                ]}
              >
                <AppIcon name="alert" size={16} color={palette.dangerText} />
                <Text style={[Typography.small, { color: palette.dangerText, flex: 1 }]}>
                  {submitError}
                </Text>
              </View>
            ) : null}

            <PrimaryButton
              title="Create User"
              tone="energy"
              onPress={handleCreate}
              loading={saving}
              disabled={saving}
            />
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </ScreenBackground>
  );
}

const styles = StyleSheet.create({
  flexOne: {
    flex: 1,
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
  formCard: {
    gap: Spacing.md + 2,
  },
  passwordWrap: {
    gap: 6,
  },
  eyeToggle: {
    alignSelf: 'flex-end',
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
