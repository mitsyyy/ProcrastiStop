import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { AppIcon } from '@/components/ui/AppIcon';
import { Divider } from '@/components/ui/Divider';
import { PrimaryButton } from '@/components/ui/PrimaryButton';
import { Radii, Spacing, Typography } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';

interface TermsAndConditionsModalProps {
  visible: boolean;
  onClose: () => void;
  onAccept?: () => void;
}

const TERMS_SECTIONS: { title: string; body: string }[] = [
  {
    title: '1. App Purpose',
    body: 'ProcrastiStop is an anti-procrastination productivity assistant designed to help you schedule task deadlines, protect dedicated focus sessions, verify workspace readiness, and reduce digital distractions.',
  },
  {
    title: '2. User Account Responsibilities',
    body: 'You are responsible for providing accurate account details, verifying your email address via our one-time verification code, keeping your password confidential, and ensuring your task schedules and app-blocking configurations fit your personal workflow.',
  },
  {
    title: '3. Camera & Privacy Guarantee',
    body: 'Optional AI Camera Checkpoints and Focus Alarm gates run offline on your device to verify desk materials (such as a book, notebook, or laptop). Captured camera frames are analyzed strictly in memory and deleted immediately with imagePath: null. ProcrastiStop never saves, uploads, or shares your camera images.',
  },
  {
    title: '4. Notification & App-Blocker Permissions',
    body: 'With your permission, ProcrastiStop schedules local pre-session reminders, focus alarms, and completion alerts. On Android devices, optional Usage Access and Display Over Other Apps permissions are used solely to detect and shield apps you explicitly selected during active focus sessions.',
  },
  {
    title: '5. Data Storage in Firebase & RA 10173 Privacy',
    body: 'Your account profile, tasks, focus session logs, checkpoint metadata, blocked app package preferences, and global system policies are stored securely in Google Firebase Authentication and Cloud Firestore with strict role-based security rules. In compliance with RA 10173 (Data Privacy Act of 2012), private task titles and descriptions remain visible strictly to the task owner. Passwords are handled exclusively by Firebase Authentication and are never stored in plaintext.',
  },
];

export function TermsAndConditionsModal({
  visible,
  onClose,
  onAccept,
}: TermsAndConditionsModalProps) {
  const palette = useAppTheme();

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <Pressable
          style={[StyleSheet.absoluteFill, { backgroundColor: palette.overlayBackdrop }]}
          onPress={onClose}
          accessibilityLabel="Close Terms and Conditions backdrop"
        />

        <View
          style={[
            styles.card,
            {
              backgroundColor: palette.mode === 'dark' ? '#0b251e' : palette.surfaceElevated,
              borderColor: palette.border,
            },
          ]}
        >
          <View style={styles.headerRow}>
            <View style={styles.titleRow}>
              <View style={[styles.iconBadge, { backgroundColor: palette.sageTint }]}>
                <AppIcon name="shield" size={18} color={palette.accentMint} />
              </View>
              <View style={styles.headerCopy}>
                <Text style={[Typography.eyebrow, { color: palette.accentMint }]}>
                  ProcrastiStop Legal
                </Text>
                <Text style={[Typography.h3, { color: palette.text }]}>
                  Terms &amp; Conditions
                </Text>
              </View>
            </View>
            <Pressable
              onPress={onClose}
              hitSlop={10}
              accessibilityRole="button"
              accessibilityLabel="Close Terms and Conditions"
            >
              <AppIcon name="close" size={20} color={palette.textMuted} />
            </Pressable>
          </View>

          <Divider />

          <ScrollView
            style={styles.scrollBody}
            contentContainerStyle={styles.scrollContent}
            showsVerticalScrollIndicator={false}
            showsHorizontalScrollIndicator={false}
            nestedScrollEnabled
            bounces={false}
          >
            <Text style={[Typography.small, { color: palette.textMuted, lineHeight: 19 }]}>
              By creating or using a ProcrastiStop account, you agree to the following terms
              governing app usage, on-device camera privacy, device permissions, and Firebase cloud
              storage.
            </Text>

            {TERMS_SECTIONS.map((section) => (
              <View
                key={section.title}
                style={[
                  styles.sectionBox,
                  { backgroundColor: palette.surfaceGlass, borderColor: palette.borderSubtle },
                ]}
              >
                <Text style={[Typography.bodySemiBold, { color: palette.text }]}>
                  {section.title}
                </Text>
                <Text style={[Typography.caption, { color: palette.textSecondary, lineHeight: 20 }]}>
                  {section.body}
                </Text>
              </View>
            ))}
          </ScrollView>

          <View style={styles.footer}>
            {onAccept ? (
              <PrimaryButton
                title="Agree & Close"
                tone="energy"
                onPress={() => {
                  onAccept();
                  onClose();
                }}
              />
            ) : (
              <PrimaryButton title="Close" onPress={onClose} />
            )}
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: Spacing.lg,
  },
  card: {
    width: '100%',
    maxWidth: 480,
    height: '82%',
    maxHeight: 680,
    borderRadius: Radii.xl,
    borderWidth: 1,
    padding: Spacing.xl,
    gap: Spacing.md,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.md,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
    flex: 1,
  },
  iconBadge: {
    width: 40,
    height: 40,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerCopy: {
    flex: 1,
    gap: 2,
  },
  scrollBody: {
    flex: 1,
  },
  scrollContent: {
    gap: Spacing.md,
    paddingBottom: Spacing.lg,
  },
  sectionBox: {
    borderRadius: Radii.md,
    borderWidth: 1,
    padding: Spacing.md,
    gap: 6,
  },
  footer: {
    marginTop: Spacing.xs,
  },
});
