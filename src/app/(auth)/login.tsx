import { router } from 'expo-router';
import { useState } from 'react';
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppIcon } from '@/components/ui/AppIcon';
import { IconButton } from '@/components/ui/IconButton';
import { PrimaryButton } from '@/components/ui/PrimaryButton';
import { ScreenBackground } from '@/components/ui/ScreenBackground';
import { SecondaryButton } from '@/components/ui/SecondaryButton';
import { TextField } from '@/components/ui/TextField';
import { Layout, Radii, Shadows, Spacing, Typography } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';
import {
  formatFirebaseAuthError,
  sendFirebasePasswordReset,
} from '@/services/firebase/authService';
import { getMissingFirebaseEnvVars, isFirebaseConfigured } from '@/services/firebase/config';
import { getCriticalPermissionsSnapshot } from '@/services/native/focusOverlayPermissions';
import { useSettingsStore } from '@/store/settingsStore';
import { validateEmail, validatePassword } from '@/utils/validation';

export default function LoginScreen() {
  const palette = useAppTheme();
  const insets = useSafeAreaInsets();

  const signInWithEmail = useSettingsStore((s) => s.signInWithEmail);
  const completePermissionOnboarding = useSettingsStore((s) => s.completePermissionOnboarding);
  const showToast = useSettingsStore((s) => s.showToast);

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [hidePassword, setHidePassword] = useState(true);
  const [submitted, setSubmitted] = useState(false);
  const [authError, setAuthError] = useState<string | undefined>(undefined);
  const [submitting, setSubmitting] = useState(false);

  const [forgotOpen, setForgotOpen] = useState(false);
  const [resetEmail, setResetEmail] = useState('');
  const [resetSubmitted, setResetSubmitted] = useState(false);
  const [resetSending, setResetSending] = useState(false);
  const [resetSent, setResetSent] = useState(false);
  const [resetError, setResetError] = useState<string | undefined>(undefined);

  const emailCheck = validateEmail(email);
  const passwordCheck = validatePassword(password);
  const resetEmailCheck = validateEmail(resetEmail);
  const missingEnvVars = isFirebaseConfigured ? [] : getMissingFirebaseEnvVars();

  const openForgotModal = () => {
    setResetEmail(email.trim());
    setResetSubmitted(false);
    setResetSent(false);
    setResetError(undefined);
    setForgotOpen(true);
  };

  const closeForgotModal = () => {
    if (resetSending) return;
    setForgotOpen(false);
  };

  const handleSendPasswordReset = async () => {
    setResetSubmitted(true);
    setResetError(undefined);

    if (!resetEmailCheck.valid) return;

    setResetSending(true);
    try {
      await sendFirebasePasswordReset(resetEmail);
      setResetSent(true);
      showToast('Password reset link sent. Check your inbox and spam folder.', 'success', 4500);
    } catch (err) {
      setResetError(err instanceof Error ? err.message : 'Unable to send reset link right now.');
    } finally {
      setResetSending(false);
    }
  };

  const routeStandardUserAfterAuth = async () => {
    if (Platform.OS === 'web') {
      await completePermissionOnboarding();
      router.replace('/(tabs)/home');
      return;
    }
    const snap = await getCriticalPermissionsSnapshot();
    const needsNotifications = snap.notifications.status !== 'granted';
    const needsOverlay = Platform.OS === 'android' && snap.overlay !== 'granted';
    if (needsNotifications || needsOverlay) {
      router.replace('/(auth)/permissions');
      return;
    }
    await completePermissionOnboarding();
    router.replace('/(tabs)/home');
  };

  const handleSignIn = async () => {
    setSubmitted(true);
    setAuthError(undefined);

    if (!emailCheck.valid || !passwordCheck.valid) return;

    setSubmitting(true);
    try {
      const signedInUser = await signInWithEmail(email, password);
      if (signedInUser.role === 'admin') {
        showToast(`Signed in as ${signedInUser.displayName}.`, 'success');
        router.replace('/admin' as never);
        return;
      }

      showToast(`Welcome back, ${signedInUser.displayName}.`, 'success');
      await routeStandardUserAfterAuth();
    } catch (err) {
      setAuthError(formatFirebaseAuthError(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <ScreenBackground variant="home">
      <KeyboardAvoidingView
        style={styles.flexOne}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <ScrollView
          contentContainerStyle={[
            styles.scrollContent,
            {
              paddingTop: insets.top + Spacing.lg,
              paddingBottom: insets.bottom + Spacing.xxl,
            },
          ]}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          showsHorizontalScrollIndicator={false}
        >
          <View style={styles.inner}>
            <View style={styles.topBar}>
              <View style={styles.brandRow}>
                <View style={[styles.brandIcon, { backgroundColor: palette.primary }]}>
                  <AppIcon name="target" size={20} color="#ffffff" />
                </View>
                <Text style={[Typography.h3, { color: palette.text }]}>ProcrastiStop</Text>
              </View>
              <IconButton
                icon="arrow"
                accessibilityLabel="View onboarding"
                onPress={() => router.replace('/?preview=1')}
              />
            </View>

            <View style={styles.headerCopy}>
              <Text style={[Typography.h1, { color: palette.text, fontSize: 29 }]}>
                Welcome back
              </Text>
              <Text style={[Typography.body, { color: palette.textMuted, marginTop: 6 }]}>
                Sign in with your ProcrastiStop account to sync your tasks and focus sessions.
              </Text>
            </View>

            {missingEnvVars.length > 0 ? (
              <View
                style={[
                  styles.configBanner,
                  { backgroundColor: palette.warningSoft, borderColor: palette.warning },
                ]}
              >
                <AppIcon name="alert" size={16} color={palette.warningText} />
                <Text style={[Typography.small, { color: palette.warningText, flex: 1 }]}>
                  Firebase is not configured yet. Copy .env.example to .env and add your Firebase
                  Web App keys.
                </Text>
              </View>
            ) : null}

            <View style={styles.form}>
              <TextField
                label="Email address"
                placeholder="you@procrastistop.app"
                icon="mail"
                value={email}
                onChangeText={(val) => {
                  setEmail(val);
                  if (authError) setAuthError(undefined);
                }}
                keyboardType="email-address"
                autoCapitalize="none"
                error={submitted && !emailCheck.valid ? emailCheck.error : undefined}
              />

              <View style={styles.passwordWrap}>
                <TextField
                  label="Password"
                  placeholder="Enter your password"
                  icon="lock"
                  value={password}
                  onChangeText={(val) => {
                    setPassword(val);
                    if (authError) setAuthError(undefined);
                  }}
                  secureTextEntry={hidePassword}
                  rightAccessory={
                    <Pressable
                      onPress={() => setHidePassword((v) => !v)}
                      hitSlop={10}
                      accessibilityRole="button"
                      accessibilityLabel={hidePassword ? 'Show password' : 'Hide password'}
                    >
                      <AppIcon
                        name={hidePassword ? 'eye' : 'eyeOff'}
                        size={19}
                        color={palette.textMuted}
                      />
                    </Pressable>
                  }
                  error={
                    authError ?? (submitted && !passwordCheck.valid ? passwordCheck.error : undefined)
                  }
                />

                <Pressable
                  onPress={openForgotModal}
                  style={styles.forgotLink}
                  hitSlop={8}
                  accessibilityRole="button"
                  accessibilityLabel="Forgot password"
                >
                  <Text style={[Typography.small, { color: palette.accentMint, fontWeight: '700' }]}>
                    Forgot password?
                  </Text>
                </Pressable>
              </View>

              <PrimaryButton
                title="Sign in"
                tone="energy"
                onPress={handleSignIn}
                loading={submitting}
                disabled={submitting || !isFirebaseConfigured}
              />
            </View>

            {/* <View
              style={[
                styles.securityNote,
                { backgroundColor: palette.surfaceGlass, borderColor: palette.border },
              ]}
            >
              <AppIcon name="lock" size={14} color={palette.accentMint} />
              <Text style={[Typography.small, { color: palette.textMuted, flex: 1 }]}>
                Secured with Firebase Authentication &amp; real-time Cloud Firestore sync.
              </Text>
            </View> */}

            <View style={styles.switchRow}>
              <Text style={[Typography.caption, { color: palette.textMuted }]}>
                New to ProcrastiStop?{' '}
              </Text>
              <Pressable onPress={() => router.replace('/(auth)/register')} hitSlop={8}>
                <Text style={[Typography.caption, { color: palette.accentMint, fontWeight: '700' }]}>
                  Create account
                </Text>
              </Pressable>
            </View>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>

      <Modal
        visible={forgotOpen}
        transparent
        animationType="fade"
        statusBarTranslucent
        onRequestClose={closeForgotModal}
      >
        <KeyboardAvoidingView
          style={styles.modalOverlay}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          <Pressable
            style={[StyleSheet.absoluteFill, { backgroundColor: palette.overlayBackdrop }]}
            onPress={closeForgotModal}
          />
          <View
            style={[
              styles.modalCard,
              Shadows.card,
              {
                backgroundColor: palette.mode === 'dark' ? '#0b251e' : palette.surfaceElevated,
                borderColor: palette.border,
              },
            ]}
          >
            <View style={styles.modalHeader}>
              <View style={[styles.modalIconWrap, { backgroundColor: palette.sageTint }]}>
                <AppIcon
                  name={resetSent ? 'check' : 'lock'}
                  size={20}
                  color={palette.accentMint}
                />
              </View>
              <View style={styles.flexOne}>
                <Text style={[Typography.h3, { color: palette.text }]}>
                  {resetSent ? 'Check your email' : 'Reset password'}
                </Text>
                <Text style={[Typography.small, { color: palette.textMuted }]}>
                  {resetSent
                    ? 'Password recovery email sent'
                    : 'We’ll email you a secure reset link'}
                </Text>
              </View>
              <Pressable
                onPress={closeForgotModal}
                hitSlop={10}
                accessibilityRole="button"
                accessibilityLabel="Close password reset modal"
              >
                <AppIcon name="close" size={18} color={palette.textMuted} />
              </Pressable>
            </View>

            {resetSent ? (
              <View style={styles.modalBody}>
                <View
                  style={[
                    styles.sentNotice,
                    { backgroundColor: palette.successSoft, borderColor: palette.border },
                  ]}
                >
                  <Text style={[Typography.caption, { color: palette.text }]}>
                    If an account exists for{' '}
                    <Text style={{ fontWeight: '700' }}>{resetEmail.trim().toLowerCase()}</Text>, we
                    sent a password reset link. Open the link in your inbox (or spam folder) to set
                    a new password, then sign in again.
                  </Text>
                </View>

                <PrimaryButton
                  title="Back to sign in"
                  tone="energy"
                  onPress={() => {
                    if (resetEmail.trim()) {
                      setEmail(resetEmail.trim().toLowerCase());
                    }
                    setForgotOpen(false);
                  }}
                />
              </View>
            ) : (
              <View style={styles.modalBody}>
                <TextField
                  label="Account email"
                  placeholder="you@procrastistop.app"
                  icon="mail"
                  value={resetEmail}
                  onChangeText={(val) => {
                    setResetEmail(val);
                    if (resetError) setResetError(undefined);
                  }}
                  keyboardType="email-address"
                  autoCapitalize="none"
                  error={
                    resetError ??
                    (resetSubmitted && !resetEmailCheck.valid ? resetEmailCheck.error : undefined)
                  }
                />

                <View style={styles.modalActions}>
                  <PrimaryButton
                    title="Send reset link"
                    tone="energy"
                    onPress={handleSendPasswordReset}
                    loading={resetSending}
                    disabled={resetSending || !isFirebaseConfigured}
                  />
                  <SecondaryButton
                    title="Cancel"
                    fullWidth
                    disabled={resetSending}
                    onPress={closeForgotModal}
                  />
                </View>
              </View>
            )}
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </ScreenBackground>
  );
}

const styles = StyleSheet.create({
  flexOne: {
    flex: 1,
  },
  scrollContent: {
    flexGrow: 1,
    paddingHorizontal: Spacing.xl,
    alignItems: 'center',
  },
  inner: {
    width: '100%',
    maxWidth: Layout.maxContentWidth,
    gap: Spacing.xl,
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  brandRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
  },
  brandIcon: {
    width: 38,
    height: 38,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerCopy: {
    marginTop: Spacing.md,
  },
  configBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    padding: Spacing.md,
    borderRadius: Radii.md,
    borderWidth: 1,
  },
  form: {
    gap: Spacing.md + 2,
  },
  passwordWrap: {
    gap: 6,
  },
  forgotLink: {
    alignSelf: 'flex-end',
    paddingVertical: 2,
  },
  modalOverlay: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: Spacing.xl,
  },
  modalCard: {
    width: '100%',
    maxWidth: 400,
    borderRadius: Radii.xl,
    borderWidth: 1,
    padding: Spacing.xl,
    gap: Spacing.lg,
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
  },
  modalIconWrap: {
    width: 40,
    height: 40,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalBody: {
    gap: Spacing.md,
  },
  sentNotice: {
    padding: Spacing.md,
    borderRadius: Radii.md,
    borderWidth: 1,
  },
  modalActions: {
    gap: Spacing.sm,
  },
  securityNote: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    padding: Spacing.md,
    borderRadius: Radii.md,
    borderWidth: 1,
  },
  switchRow: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
  },
});
