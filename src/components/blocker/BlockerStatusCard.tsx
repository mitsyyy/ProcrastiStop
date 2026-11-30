import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Radii, Spacing, Typography } from '@/constants/theme';
import { getPermissionStatusLabel } from '@/features/app-blocker/blockerMeta';
import { useAppTheme } from '@/hooks/useAppTheme';
import { blockerBridge } from '@/services/native/blockerBridge';
import type { BlockerPermissionKind, BlockerPermissionStatus } from '@/types/blocker';
import { AppIcon } from '../ui/AppIcon';

interface BlockerStatusCardProps {
  kind?: BlockerPermissionKind;
  title: string;
  description: string;
  settingPath: string;
  status: BlockerPermissionStatus;
  usageAccessRestricted?: boolean;
  onRequest?: () => void;
  onOpenAppInfo?: () => void;
  onCycleDemoState?: () => void;
}

export function BlockerStatusCard({
  kind,
  title,
  description,
  settingPath,
  status,
  usageAccessRestricted = false,
  onRequest,
  onOpenAppInfo,
  onCycleDemoState,
}: BlockerStatusCardProps) {
  const palette = useAppTheme();
  const isNativeReal = blockerBridge.isNativeModuleAvailable();
  const showRestrictedUnlockGuide =
    isNativeReal && kind === 'usageAccess' && status === 'not_granted';

  const statusColors =
    status === 'granted'
      ? { bg: palette.successSoft, text: palette.successText, icon: 'check' as const }
      : status === 'unavailable'
        ? { bg: palette.dangerSoft, text: palette.dangerText, icon: 'alert' as const }
        : { bg: palette.warningSoft, text: palette.warningText, icon: 'shield' as const };

  return (
    <View
      style={[
        styles.card,
        { backgroundColor: palette.surfaceGlass, borderColor: palette.border },
      ]}
    >
      <View style={styles.topRow}>
        <View style={styles.titleBlock}>
          <Text style={[Typography.bodySemiBold, { color: palette.text }]}>{title}</Text>
          <Text style={[Typography.small, { color: palette.textMuted }]}>
            {isNativeReal ? 'Android System Permission' : 'Simulated Android permission'}
          </Text>
        </View>
        <View style={[styles.badge, { backgroundColor: statusColors.bg }]}>
          <AppIcon name={statusColors.icon} size={12} color={statusColors.text} />
          <Text style={[Typography.small, { color: statusColors.text, fontWeight: '700' }]}>
            {getPermissionStatusLabel(status)}
          </Text>
        </View>
      </View>

      <Text style={[Typography.caption, { color: palette.textSecondary }]}>{description}</Text>

      <Text style={[Typography.small, { color: palette.textMuted }]}>{settingPath}</Text>

      {showRestrictedUnlockGuide ? (
        <View
          style={[
            styles.restrictedBox,
            {
              backgroundColor: usageAccessRestricted ? palette.dangerSoft : palette.warningSoft,
              borderColor: usageAccessRestricted ? palette.danger : palette.warning,
            },
          ]}
        >
          <View style={styles.restrictedHeader}>
            <AppIcon
              name="lock"
              size={14}
              color={usageAccessRestricted ? palette.dangerText : palette.warningText}
            />
            <Text
              style={[
                Typography.small,
                {
                  color: usageAccessRestricted ? palette.dangerText : palette.warningText,
                  fontWeight: '700',
                  flex: 1,
                },
              ]}
            >
              Seeing &ldquo;App was denied access / Controlled by Restricted Setting&rdquo;?
            </Text>
          </View>
          <Text style={[Typography.small, styles.restrictedSteps, { color: palette.textSecondary }]}>
            1. Tap <Text style={styles.boldInline}>Enable Usage Access</Text> first (if Android blocks it, close that popup).{'\n'}
            2. Tap <Text style={styles.boldInline}>Unlock in App Info (⋮)</Text> → tap the top-right{' '}
            <Text style={styles.boldInline}>⋮ menu</Text> →{' '}
            <Text style={styles.boldInline}>Allow restricted settings</Text>.{'\n'}
            3. Tap <Text style={styles.boldInline}>Enable Usage Access</Text> again to turn the switch ON.
          </Text>
        </View>
      ) : null}

      <View style={styles.actions}>
        {status === 'not_granted' && onRequest ? (
          <Pressable
            onPress={onRequest}
            style={[styles.actionBtn, { backgroundColor: palette.sageTint }]}
          >
            <Text style={[Typography.small, { color: palette.accentMint, fontWeight: '700' }]}>
              {isNativeReal
                ? kind === 'usageAccess'
                  ? '1. Enable Usage Access'
                  : 'Grant in Android Settings'
                : 'Simulate Grant'}
            </Text>
          </Pressable>
        ) : null}

        {showRestrictedUnlockGuide && onOpenAppInfo ? (
          <Pressable
            onPress={onOpenAppInfo}
            style={[
              styles.actionBtn,
              {
                backgroundColor: palette.surfaceMuted,
                borderWidth: 1,
                borderColor: palette.accentMint,
              },
            ]}
          >
            <Text style={[Typography.small, { color: palette.text, fontWeight: '700' }]}>
              2. Unlock in App Info (⋮)
            </Text>
          </Pressable>
        ) : null}

        {!isNativeReal && onCycleDemoState ? (
          <Pressable
            onPress={onCycleDemoState}
            style={[
              styles.actionBtn,
              {
                backgroundColor: palette.surfaceMuted,
                borderWidth: 1,
                borderColor: palette.border,
              },
            ]}
          >
            <Text style={[Typography.small, { color: palette.textSecondary, fontWeight: '600' }]}>
              Cycle state ({getPermissionStatusLabel(status)})
            </Text>
          </Pressable>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: Radii.lg,
    borderWidth: 1,
    padding: Spacing.lg,
    gap: Spacing.sm,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: Spacing.sm,
  },
  titleBlock: {
    flex: 1,
    gap: 2,
  },
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: Radii.full,
  },
  restrictedBox: {
    borderRadius: Radii.md,
    borderWidth: 1,
    padding: Spacing.md,
    gap: 6,
    marginTop: 2,
  },
  restrictedHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  restrictedSteps: {
    lineHeight: 18,
  },
  boldInline: {
    fontWeight: '700',
  },
  actions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: Spacing.sm,
    marginTop: Spacing.xs,
  },
  actionBtn: {
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.sm + 1,
    borderRadius: Radii.sm,
  },
});
