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

import { TermsAndConditionsModal } from '@/components/legal/TermsAndConditionsModal';
import { AppIcon } from '@/components/ui/AppIcon';
import { IconButton } from '@/components/ui/IconButton';
import { PrimaryButton } from '@/components/ui/PrimaryButton';
import { ScreenBackground } from '@/components/ui/ScreenBackground';
import { TextField } from '@/components/ui/TextField';
import { Layout, Radii, Spacing, Typography } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';
import { getMissingFirebaseEnvVars, isFirebaseConfigured } from '@/services/firebase/config';
import { OtpServiceError, requestEmailOtp } from '@/services/firebase/otpService';
import { usePendingRegistrationStore } from '@/store/pendingRegistrationStore';
import { useSettingsStore } from '@/store/settingsStore';
import { validateEmail, validatePassword } from '@/utils/validation';

export default function RegisterScreen() {
  const palette = useAppTheme();
  const insets = useSafeAreaInsets();

  const setPendingRegistration = usePendingRegistrationStore((s) => s.setPending);
  const showToast = useSettingsStore((s) => s.showToast);

  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [hidePassword, setHidePassword] = useState(true);
  const [hideConfirmPassword, setHideConfirmPassword] = useState(true);
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [termsModalVisible, setTermsModalVisible] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [submitError, setSubmitError] = useState<string | undefined>(undefined);
  const [submitting, setSubmitting] = useState(false);

  const nameError = submitted && !fullName.trim() ? 'Full name is required.' : undefined;
  const emailCheck = validateEmail(email);
  const passwordCheck = validatePassword(password);
  const confirmError =
    submitted && password !== confirmPassword ? 'Passwords do not match.' : undefined;

  const missingEnvVars = isFirebaseConfigured ? [] : getMissingFirebaseEnvVars();

  const handleRegister = async () => {
    setSubmitted(true);
    setSubmitError(undefined);

    if (
      !fullName.trim() ||
      !emailCheck.valid ||
      !passwordCheck.valid ||
      password !== confirmPassword ||
      !acceptedTerms
    ) {
      return;
    }

    setSubmitting(true);
    try {
      const normalizedEmail = email.trim().toLowerCase();
      const trimmedName = fullName.trim();
      const res = await requestEmailOtp(normalizedEmail, trimmedName);
      const cooldownMs = (res.cooldownSeconds || 60) * 1000;

      setPendingRegistration({
        fullName: trimmedName,
        email: normalizedEmail,
        password,
        acceptedTerms: true,
        cooldownUntilMs: Date.now() + cooldownMs,
      });

      showToast(`Verification code sent to ${normalizedEmail}.`, 'success');
      router.push('/(auth)/verify-otp' as never);
    } catch (err) {
      if (err instanceof OtpServiceError) {
        setSubmitError(err.message);
      } else if (err instanceof Error) {
        setSubmitError(err.message);
      } else {
        setSubmitError('Unable to send verification code right now. Please try again.');
      }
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
                accessibilityLabel="Back to sign in"
                onPress={() => router.replace('/(auth)/login')}
              />
            </View>

            <View style={styles.headerCopy}>
              <Text style={[Typography.h1, { color: palette.text, fontSize: 29 }]}>
                Create your account
              </Text>
              <Text style={[Typography.body, { color: palette.textMuted, marginTop: 6 }]}>
                Verify your email with a 6-digit code to sync your focus sessions securely in
                Firebase.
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
                  Firebase environment variables not configured yet. Add them to .env (see
                  .env.example).
                </Text>
              </View>
            ) : null}

            <View style={styles.form}>
              <TextField
                label="Full name"
                placeholder="Your full name"
                icon="user"
                value={fullName}
                onChangeText={(val) => {
                  setFullName(val);
                  if (submitError) setSubmitError(undefined);
                }}
                error={nameError}
              />

              <TextField
                label="Email address"
                placeholder="you@example.com"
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

              <TextField
                label="Password"
                placeholder="At least 6 characters"
                icon="lock"
                value={password}
                onChangeText={(val) => {
                  setPassword(val);
                  if (submitError) setSubmitError(undefined);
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
                error={submitted && !passwordCheck.valid ? passwordCheck.error : undefined}
              />

              <TextField
                label="Confirm password"
                placeholder="Repeat your password"
                icon="lock"
                value={confirmPassword}
                onChangeText={(val) => {
                  setConfirmPassword(val);
                  if (submitError) setSubmitError(undefined);
                }}
                secureTextEntry={hideConfirmPassword}
                rightAccessory={
                  <Pressable
                    onPress={() => setHideConfirmPassword((v) => !v)}
                    hitSlop={10}
                    accessibilityRole="button"
                    accessibilityLabel={
                      hideConfirmPassword ? 'Show confirm password' : 'Hide confirm password'
                    }
                  >
                    <AppIcon
                      name={hideConfirmPassword ? 'eye' : 'eyeOff'}
                      size={19}
                      color={palette.textMuted}
                    />
                  </Pressable>
                }
                error={confirmError}
              />

              {/* Placement 1 — Required Terms & Conditions Agreement directly above Create account */}
              <View style={styles.termsRow}>
                <Pressable
                  onPress={() => setAcceptedTerms((v) => !v)}
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: acceptedTerms }}
                  accessibilityLabel="I agree to the Terms and Conditions"
                  hitSlop={8}
                  style={[
                    styles.checkbox,
                    {
                      backgroundColor: acceptedTerms ? palette.primary : 'transparent',
                      borderColor: acceptedTerms ? palette.primary : palette.border,
                    },
                  ]}
                >
                  {acceptedTerms ? <AppIcon name="check" size={14} color="#ffffff" /> : null}
                </Pressable>
                <View style={styles.termsCopyWrap}>
                  <Text style={[Typography.caption, { color: palette.textSecondary }]}>
                    I agree to the{' '}
                    <Text
                      onPress={() => setTermsModalVisible(true)}
                      style={[
                        Typography.caption,
                        {
                          color: palette.accentMint,
                          fontWeight: '700',
                          textDecorationLine: 'underline',
                        },
                      ]}
                    >
                      Terms &amp; Conditions
                    </Text>
                  </Text>
                </View>
              </View>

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
                title="Create account"
                tone="energy"
                onPress={handleRegister}
                loading={submitting}
                disabled={!acceptedTerms || submitting || !isFirebaseConfigured}
              />
            </View>

            <View style={styles.switchRow}>
              <Text style={[Typography.caption, { color: palette.textMuted }]}>
                Already have an account?{' '}
              </Text>
              <Pressable onPress={() => router.replace('/(auth)/login')} hitSlop={8}>
                <Text style={[Typography.caption, { color: palette.accentMint, fontWeight: '700' }]}>
                  Sign in
                </Text>
              </Pressable>
            </View>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>

      <TermsAndConditionsModal
        visible={termsModalVisible}
        onClose={() => setTermsModalVisible(false)}
        onAccept={() => setAcceptedTerms(true)}
      />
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
  termsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm + 2,
    paddingVertical: Spacing.xs,
  },
  checkbox: {
    width: 22,
    height: 22,
    borderRadius: 6,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  termsCopyWrap: {
    flex: 1,
  },
  errorBanner: {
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
