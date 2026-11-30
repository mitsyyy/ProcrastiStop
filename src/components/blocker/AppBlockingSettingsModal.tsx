import { useEffect, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { StayFreeAppPickerModal } from '@/components/blocker/AppPickerModal';
import { AppSelectionItem } from '@/components/blocker/AppSelectionItem';
import { BlockerStatusCard } from '@/components/blocker/BlockerStatusCard';
import { AppIcon } from '@/components/ui/AppIcon';
import { Card } from '@/components/ui/Card';
import { Divider } from '@/components/ui/Divider';
import { PrimaryButton } from '@/components/ui/PrimaryButton';
import { ToggleSwitch } from '@/components/ui/ToggleSwitch';
import { Layout, Spacing, Typography } from '@/constants/theme';
import { BLOCKER_PERMISSION_DETAILS } from '@/features/app-blocker/blockerMeta';
import { useAppTheme } from '@/hooks/useAppTheme';
import { useBlockerStore } from '@/store/blockerStore';
import { useSettingsStore } from '@/store/settingsStore';

interface AppBlockingSettingsModalProps {
  visible: boolean;
  onClose: () => void;
}

/**
 * Dedicated App Blocking settings modal opened strictly from the Guard / Shield icon
 * on the active focus timer screen (never routes to general app settings).
 */
export function AppBlockingSettingsModal({ visible, onClose }: AppBlockingSettingsModalProps) {
  const palette = useAppTheme();
  const insets = useSafeAreaInsets();
  const [appPickerVisible, setAppPickerVisible] = useState(false);

  const blockerSettings = useBlockerStore((s) => s.settings);
  const installedApps = useBlockerStore((s) => s.installedApps);
  const loadingApps = useBlockerStore((s) => s.loadingApps);
  const permissions = useBlockerStore((s) => s.permissions);
  const runtimeStatus = useBlockerStore((s) => s.runtimeStatus);
  const loadInstalledApps = useBlockerStore((s) => s.loadInstalledApps);
  const refreshPermissions = useBlockerStore((s) => s.refreshPermissions);
  const openAppInfoSettings = useBlockerStore((s) => s.openAppInfoSettings);
  const toggleBlockerEnabled = useBlockerStore((s) => s.toggleBlockerEnabled);
  const toggleBlockDuringFocus = useBlockerStore((s) => s.toggleBlockDuringFocus);
  const toggleEmergencyExit = useBlockerStore((s) => s.toggleEmergencyExit);
  const toggleAppSelection = useBlockerStore((s) => s.toggleAppSelection);
  const saveSelectedPackages = useBlockerStore((s) => s.saveSelectedPackages);
  const requestPermission = useBlockerStore((s) => s.requestPermission);
  const showToast = useSettingsStore((s) => s.showToast);

  useEffect(() => {
    if (visible) {
      void refreshPermissions();
    }
  }, [visible, refreshPermissions]);

  const selectedApps = blockerSettings.selectedApps.filter((a) => a.selected);

  const handleOpenPicker = () => {
    void loadInstalledApps();
    setAppPickerVisible(true);
  };

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <View
        style={[
          styles.container,
          {
            backgroundColor: palette.backgroundSolid,
            paddingTop: Math.max(insets.top, Spacing.lg),
          },
        ]}
      >
        {/* Header */}
        <View style={[styles.header, { borderBottomColor: palette.border }]}>
          <View style={styles.headerLeft}>
            <View style={[styles.shieldBadge, { backgroundColor: palette.sageTint }]}>
              <AppIcon name="shield" size={20} color={palette.accentMint} />
            </View>
            <View style={styles.headerCopy}>
              <Text style={[Typography.h3, { color: palette.text }]}>App Blocking Settings</Text>
              <Text style={[Typography.small, { color: palette.textMuted }]}>
                Status: {runtimeStatus} · {selectedApps.length} app
                {selectedApps.length === 1 ? '' : 's'} restricted
              </Text>
            </View>
          </View>
          <Pressable
            onPress={onClose}
            hitSlop={10}
            accessibilityRole="button"
            accessibilityLabel="Close app blocking settings"
            style={[styles.closeBtn, { backgroundColor: palette.surfaceMuted }]}
          >
            <AppIcon name="close" size={18} color={palette.text} />
          </Pressable>
        </View>

        <ScrollView
          contentContainerStyle={[
            styles.scrollContent,
            { paddingBottom: Math.max(insets.bottom, Spacing.xl) + Spacing.lg },
          ]}
          showsVerticalScrollIndicator={false}
          showsHorizontalScrollIndicator={false}
        >
          <View style={styles.inner}>
            {/* Core Blocker Toggles */}
            <Card style={styles.card}>
              <View style={styles.switchRow}>
                <View style={styles.switchCopy}>
                  <Text style={[Typography.bodySemiBold, { color: palette.text }]}>
                    Enable distraction guard
                  </Text>
                  <Text style={[Typography.small, { color: palette.textMuted }]}>
                    Shield distracting apps while focusing
                  </Text>
                </View>
                <ToggleSwitch
                  value={blockerSettings.enabled}
                  onValueChange={(v) => void toggleBlockerEnabled(v)}
                />
              </View>

              <Divider />

              <View style={styles.switchRow}>
                <View style={styles.switchCopy}>
                  <Text style={[Typography.bodySemiBold, { color: palette.text }]}>
                    Restrict automatically during focus
                  </Text>
                  <Text style={[Typography.small, { color: palette.textMuted }]}>
                    Enforces blocking for the current active session
                  </Text>
                </View>
                <ToggleSwitch
                  value={blockerSettings.blockDuringFocus}
                  disabled={!blockerSettings.enabled}
                  onValueChange={(v) => void toggleBlockDuringFocus(v)}
                />
              </View>

              <Divider />

              <View style={styles.switchRow}>
                <View style={styles.switchCopy}>
                  <Text style={[Typography.bodySemiBold, { color: palette.text }]}>
                    Allow emergency exit
                  </Text>
                  <Text style={[Typography.small, { color: palette.textMuted }]}>
                    Include an override button on the Focus Shield overlay
                  </Text>
                </View>
                <ToggleSwitch
                  value={blockerSettings.allowEmergencyExit}
                  disabled={!blockerSettings.enabled}
                  onValueChange={(v) => void toggleEmergencyExit(v)}
                />
              </View>
            </Card>

            {/* Restricted Apps List */}
            <View style={styles.section}>
              <View style={styles.sectionRow}>
                <Text style={[Typography.label, { color: palette.textSecondary }]}>
                  Blocked Apps ({selectedApps.length})
                </Text>
                <Pressable onPress={handleOpenPicker} hitSlop={8}>
                  <Text style={[Typography.caption, { color: palette.accentMint, fontWeight: '700' }]}>
                    + Select Apps &amp; Categories
                  </Text>
                </Pressable>
              </View>

              <PrimaryButton
                title={`Select Apps & Categories (${selectedApps.length} blocked)`}
                icon="shield"
                onPress={handleOpenPicker}
              />

              {selectedApps.length > 0 ? (
                <Card noPadding style={styles.appListCard}>
                  <View style={styles.appListPad}>
                    {selectedApps.map((app, idx, arr) => (
                      <AppSelectionItem
                        key={app.packageName}
                        item={app}
                        disabled={!blockerSettings.enabled}
                        isLast={idx === arr.length - 1}
                        onToggle={() => void toggleAppSelection(app.packageName)}
                      />
                    ))}
                  </View>
                </Card>
              ) : (
                <Card style={styles.appListCard}>
                  <Text style={[Typography.caption, { color: palette.textMuted }]}>
                    No apps blocked yet. Tap &ldquo;Select Apps &amp; Categories&rdquo; above to pick
                    installed apps to shield during this focus session.
                  </Text>
                </Card>
              )}
            </View>

            {/* Android System Permissions for App Blocking */}
            <View style={styles.section}>
              <Text style={[Typography.label, { color: palette.textSecondary }]}>
                Required Android Permissions
              </Text>
              <View style={styles.permStack}>
                {BLOCKER_PERMISSION_DETAILS.map((meta) => (
                  <BlockerStatusCard
                    key={meta.kind}
                    kind={meta.kind}
                    title={meta.title}
                    description={meta.description}
                    settingPath={meta.androidSettingLabel}
                    status={permissions[meta.kind]}
                    usageAccessRestricted={
                      meta.kind === 'usageAccess' && Boolean(permissions.usageAccessRestricted)
                    }
                    onRequest={() => void requestPermission(meta.kind)}
                    onOpenAppInfo={() => void openAppInfoSettings()}
                  />
                ))}
              </View>
            </View>
          </View>
        </ScrollView>

        <StayFreeAppPickerModal
          visible={appPickerVisible}
          installedApps={installedApps}
          loadingApps={loadingApps}
          initialSelectedPackages={selectedApps.map((a) => a.packageName)}
          onClose={() => setAppPickerVisible(false)}
          onSaveSelection={(pkgs) => {
            void saveSelectedPackages(pkgs).then(() => {
              showToast(
                pkgs.length > 0
                  ? `${pkgs.length} app${pkgs.length === 1 ? '' : 's'} shielded during focus.`
                  : 'Cleared blocked apps list.',
                'success',
              );
            });
          }}
          onRefreshApps={() => void loadInstalledApps(true)}
        />
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: Spacing.xl,
    paddingBottom: Spacing.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
    gap: Spacing.md,
  },
  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
    flex: 1,
  },
  shieldBadge: {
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
  closeBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scrollContent: {
    paddingHorizontal: Spacing.xl,
    paddingTop: Spacing.lg,
    alignItems: 'center',
  },
  inner: {
    width: '100%',
    maxWidth: Layout.maxContentWidth,
    gap: Spacing.xl,
  },
  card: {
    gap: Spacing.md,
  },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.md,
  },
  switchCopy: {
    flex: 1,
    gap: 2,
  },
  section: {
    gap: Spacing.sm + 2,
  },
  sectionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.sm,
  },
  appListCard: {
    marginTop: 2,
  },
  appListPad: {
    paddingHorizontal: Spacing.lg,
  },
  permStack: {
    gap: Spacing.md,
  },
});
