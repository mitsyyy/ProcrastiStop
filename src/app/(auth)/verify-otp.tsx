import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppIcon } from '@/components/ui/AppIcon';
import { IconButton } from '@/components/ui/IconButton';
import { PrimaryButton } from '@/components/ui/PrimaryButton';
import { ScreenBackground } from '@/components/ui/ScreenBackground';
import { SecondaryButton } from '@/components/ui/SecondaryButton';
import { Layout, Radii, Spacing, Typography } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';
import { formatFirebaseAuthError } from '@/services/firebase/authService';
import {
  OtpServiceError,
  requestEmailOtp,
  verifyEmailOtpAndCreateAccount,
} from '@/services/firebase/otpService';
import { getCriticalPermissionsSnapshot } from '@/services/native/focusOverlayPermissions';
import { usePendingRegistrationStore } from '@/store/pendingRegistrationStore';
import { useSettingsStore } from '@/store/settingsStore';

const COOLDOWN_SECONDS = 60;

export default function VerifyOtpScreen() {
  const palette = useAppTheme();
  const insets = useSafeAreaInsets();

  const pending = usePendingRegistrationStore((s) => s.pending);
  const setCooldownUntil = usePendingRegistrationStore((s) => s.setCooldownUntil);
  const clearPending = usePendingRegistrationStore((s) => s.clearPending);

  const signInWithEmail = useSettingsStore((s) => s.signInWithEmail);
  const completePermissionOnboarding = useSettingsStore((s) => s.completePermissionOnboarding);
  const showToast = useSettingsStore((s) => s.showToast);

  const [otpCode, setOtpCode] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | undefined>(undefined);
  const [verifying, setVerifying] = useState(false);
  const [resending, setResending] = useState(false);
  const [secondsLeft, setSecondsLeft] = useState<number>(() => {
    if (!pending?.cooldownUntilMs) return COOLDOWN_SECONDS;
    return Math.max(0, Math.ceil((pending.cooldownUntilMs - Date.now()) / 1000));
  });

  useEffect(() => {
    if (!pending) {
      router.replace('/(auth)/register');
    }
  }, [pending]);

  useEffect(() => {
    if (secondsLeft <= 0) return;
    const timer = setInterval(() => {
      const targetMs = usePendingRegistrationStore.getState().pending?.cooldownUntilMs ?? 0;
      const next = Math.max(0, Math.ceil((targetMs - Date.now()) / 1000));
      setSecondsLeft(next);
    }, 1000);
    return () => clearInterval(timer);
  }, [secondsLeft]);

  if (!pending) {
    return null;
  }

  const routeAfterAuth = async () => {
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

  const handleOtpChange = (raw: string) => {
    const digitsOnly = raw.replace(/\D/g, '').slice(0, 6);
    setOtpCode(digitsOnly);
    if (errorMsg) setErrorMsg(undefined);
  };

  const handleVerify = async () => {
    if (otpCode.length !== 6) {
      setErrorMsg('Enter the complete 6-digit verification code from your inbox.');
      return;
    }

    setErrorMsg(undefined);
    setVerifying(true);
    try {
      await verifyEmailOtpAndCreateAccount({
        email: pending.email,
        otp: otpCode,
        password: pending.password,
        fullName: pending.fullName,
        acceptedTerms: pending.acceptedTerms,
      });

      const signedInUser = await signInWithEmail(pending.email, pending.password);
      clearPending();
      showToast(`Email verified! Welcome, ${signedInUser.displayName}.`, 'success');
      await routeAfterAuth();
    } catch (err) {
      if (err instanceof OtpServiceError) {
        setErrorMsg(err.message);
      } else {
        setErrorMsg(formatFirebaseAuthError(err));
      }
    } finally {
      setVerifying(false);
    }
  };

  const handleResend = async () => {
    if (secondsLeft > 0 || resending) return;
    setErrorMsg(undefined);
    setResending(true);
    try {
      const res = await requestEmailOtp(pending.email, pending.fullName);
      const cooldownSec = res.cooldownSeconds || COOLDOWN_SECONDS;
      setCooldownUntil(Date.now() + cooldownSec * 1000);
      setSecondsLeft(cooldownSec);
      setOtpCode('');
      showToast(`A new 6-digit verification code was sent to ${pending.email}.`, 'success');
    } catch (err) {
      if (err instanceof OtpServiceError) {
        setErrorMsg(err.message);
        if (err.retryAfterSeconds && err.retryAfterSeconds > 0) {
          setCooldownUntil(Date.now() + err.retryAfterSeconds * 1000);
          setSecondsLeft(err.retryAfterSeconds);
        }
      } else {
        setErrorMsg('Unable to resend verification code. Please try again.');
      }
    } finally {
      setResending(false);
    }
  };

  const handleBackToRegister = () => {
    clearPending();
    router.replace('/(auth)/register');
  };

  const digits = Array.from({ length: 6 }, (_, i) => otpCode[i] ?? '');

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
        >
          <View style={styles.inner}>
            <View style={styles.topBar}>
              <View style={styles.brandRow}>
                <View style={[styles.brandIcon, { backgroundColor: palette.primary }]}>
                  <AppIcon name="mail" size={20} color="#ffffff" />
                </View>
                <Text style={[Typography.h3, { color: palette.text }]}>Email Verification</Text>
              </View>
              <IconButton
                icon="arrow"
                accessibilityLabel="Back to registration"
                onPress={handleBackToRegister}
              />
            </View>

            <View style={styles.headerCopy}>
              <Text style={[Typography.eyebrow, { color: palette.accentMint }]}>
                6-Digit Security Code
              </Text>
              <Text style={[Typography.h1, { color: palette.text, fontSize: 28, marginTop: 4 }]}>
                Check your inbox
              </Text>
              <Text style={[Typography.body, { color: palette.textMuted, marginTop: 6 }]}>
                We sent a 6-digit verification code to{' '}
                <Text style={{ color: palette.text, fontWeight: '700' }}>{pending.email}</Text>.
                Enter it below within 10 minutes to activate your account.
              </Text>
            </View>

            <View style={styles.codeSection}>
              {/* Visual 6-digit slots backed by accessible numeric TextInput */}
              <View style={styles.otpContainer}>
                <View style={styles.digitBoxesRow} pointerEvents="none">
                  {digits.map((digit, index) => {
                    const isFocusedSlot = index === Math.min(otpCode.length, 5);
                    return (
                      <View
                        key={index}
                        style={[
                          styles.digitBox,
                          {
                            backgroundColor: palette.surfaceGlass,
                            borderColor: errorMsg
                              ? palette.danger
                              : digit
                                ? palette.accentMint
                                : isFocusedSlot
                                  ? palette.primary
                                  : palette.border,
                          },
                        ]}
                      >
                        <Text style={[Typography.h1, { color: palette.text }]}>
                          {digit || ' '}
                        </Text>
                      </View>
                    );
                  })}
                </View>

                <TextInput
                  value={otpCode}
                  onChangeText={handleOtpChange}
                  keyboardType="number-pad"
                  textContentType="oneTimeCode"
                  autoComplete="one-time-code"
                  maxLength={6}
                  autoFocus
                  caretHidden
                  accessibilityLabel="6-digit verification code"
                  style={styles.hiddenOverlayInput}
                />
              </View>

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
                title="Verify Account"
                tone="energy"
                onPress={handleVerify}
                loading={verifying}
                disabled={otpCode.length !== 6 || verifying}
              />

              <SecondaryButton
                title={
                  resending
                    ? 'Sending code...'
                    : secondsLeft > 0
                      ? `Resend OTP (${secondsLeft}s)`
                      : 'Resend OTP'
                }
                icon="refresh"
                onPress={handleResend}
                disabled={secondsLeft > 0 || resending || verifying}
                fullWidth
              />
            </View>

            <View
              style={[
                styles.securityNote,
                { backgroundColor: palette.surfaceGlass, borderColor: palette.border },
              ]}
            >
              <AppIcon name="lock" size={15} color={palette.accentMint} />
              <Text style={[Typography.small, { color: palette.textMuted, flex: 1 }]}>
                Codes expire after 10 minutes, allow up to 5 attempts, and are deleted immediately
                upon verification.
              </Text>
            </View>

            <Pressable onPress={handleBackToRegister} style={styles.changeEmailLink} hitSlop={8}>
              <Text style={[Typography.caption, { color: palette.accentMint, fontWeight: '700' }]}>
                Use a different email address
              </Text>
            </Pressable>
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
    marginTop: Spacing.sm,
  },
  codeSection: {
    gap: Spacing.md + 2,
  },
  otpContainer: {
    position: 'relative',
    width: '100%',
    height: 62,
  },
  digitBoxesRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: Spacing.sm,
    height: 62,
  },
  digitBox: {
    flex: 1,
    borderRadius: Radii.md,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  hiddenOverlayInput: {
    position: 'absolute',
    inset: 0,
    opacity: 0.02,
    fontSize: 24,
  },
  errorBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    padding: Spacing.md,
    borderRadius: Radii.md,
    borderWidth: 1,
  },
  securityNote: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    padding: Spacing.md,
    borderRadius: Radii.md,
    borderWidth: 1,
  },
  changeEmailLink: {
    alignItems: 'center',
    paddingVertical: Spacing.xs,
  },
});
