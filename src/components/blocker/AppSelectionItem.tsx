import { Image, Pressable, StyleSheet, Text, View } from 'react-native';

import { Radii, Spacing, Typography } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';
import type { AppBlockerCategory, BlockedAppItem } from '@/types/blocker';
import { ToggleSwitch } from '../ui/ToggleSwitch';

interface AppSelectionItemProps {
  item: BlockedAppItem;
  onToggle: () => void;
  disabled?: boolean;
  isLast?: boolean;
}

const CATEGORY_LABELS: Record<AppBlockerCategory, string> = {
  social: 'Social Media',
  video: 'Video & Media',
  games: 'Games',
  browsers: 'Browsers',
  shopping: 'Shopping',
  messaging: 'Messaging',
  productivity: 'Productivity',
  other: 'App',
};

export function AppSelectionItem({
  item,
  onToggle,
  disabled = false,
  isLast = false,
}: AppSelectionItemProps) {
  const palette = useAppTheme();
  const categoryLabel = item.category ? CATEGORY_LABELS[item.category] : null;

  return (
    <Pressable
      onPress={disabled ? undefined : onToggle}
      style={[
        styles.row,
        !isLast && {
          borderBottomWidth: StyleSheet.hairlineWidth,
          borderBottomColor: palette.borderSubtle,
        },
        disabled && styles.disabled,
      ]}
    >
      {item.iconUri ? (
        <Image source={{ uri: item.iconUri }} style={styles.appIcon} />
      ) : (
        <View style={[styles.appTile, { backgroundColor: palette.primary }]}>
          <Text style={styles.tileText}>{item.displayName.slice(0, 2).toUpperCase()}</Text>
        </View>
      )}

      <View style={styles.copy}>
        <Text style={[Typography.bodySemiBold, { color: palette.text }]} numberOfLines={1}>
          {item.displayName}
        </Text>
        <Text style={[Typography.small, { color: palette.textMuted }]} numberOfLines={1}>
          {categoryLabel ? `${categoryLabel} · ${item.packageName}` : item.packageName}
        </Text>
      </View>

      <ToggleSwitch
        value={item.selected}
        onValueChange={onToggle}
        disabled={disabled}
        accessibilityLabel={`Restrict ${item.displayName}`}
      />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
    paddingVertical: Spacing.md,
  },
  disabled: {
    opacity: 0.5,
  },
  appIcon: {
    width: 38,
    height: 38,
    borderRadius: Radii.sm + 2,
  },
  appTile: {
    width: 38,
    height: 38,
    borderRadius: Radii.sm + 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tileText: {
    color: '#ffffff',
    fontWeight: '700',
    fontSize: 12,
  },
  copy: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
});
