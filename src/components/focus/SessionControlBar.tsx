import { LinearGradient } from 'expo-linear-gradient';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Radii, Shadows, Spacing, Typography } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';
import { AppIcon } from '../ui/AppIcon';

interface SessionControlBarProps {
  isRunning: boolean;
  pauseLocked?: boolean;
  pauseLabel?: string;
  onTogglePause: () => void;
  onEndSession: () => void;
  onOpenAppBlocking?: () => void;
}

export function SessionControlBar({
  isRunning,
  pauseLocked = false,
  pauseLabel,
  onTogglePause,
  onEndSession,
  onOpenAppBlocking,
}: SessionControlBarProps) {
  const palette = useAppTheme();
  const isVisuallyLocked = isRunning && pauseLocked;

  return (
    <View style={styles.row}>
      {onOpenAppBlocking ? (
        <Pressable
          onPress={onOpenAppBlocking}
          style={({ pressed }) => [styles.sideControl, pressed && styles.pressed]}
          accessibilityRole="button"
          accessibilityLabel="Open App Blocking settings"
        >
          <View style={styles.sideCircle}>
            <AppIcon name="shield" size={20} color="#ffffff" />
          </View>
          <Text style={[Typography.small, styles.sideLabel]} numberOfLines={1}>
            Guard
          </Text>
        </Pressable>
      ) : null}

      <Pressable
        onPress={onTogglePause}
        style={({ pressed }) => [styles.mainControl, pressed && styles.pressed]}
        accessibilityRole="button"
        accessibilityState={{ disabled: isVisuallyLocked }}
        accessibilityLabel={
          isVisuallyLocked
            ? 'Pause locked'
            : isRunning
              ? 'Pause session'
              : 'Resume session'
        }
      >
        {isVisuallyLocked ? (
          <View style={[styles.mainCircle, styles.lockedMainCircle]}>
            <AppIcon name="lock" size={24} color="rgba(255,255,255,0.68)" strokeWidth={2.2} />
          </View>
        ) : (
          <LinearGradient
            colors={palette.energyGradient}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={[styles.mainCircle, Shadows.energyButton]}
          >
            <AppIcon
              name={isRunning ? 'pause' : 'play'}
              size={28}
              color="#ffffff"
              strokeWidth={2.2}
            />
          </LinearGradient>
        )}
        <Text
          style={[
            Typography.caption,
            styles.mainLabel,
            isVisuallyLocked && styles.lockedMainLabel,
          ]}
          numberOfLines={1}
        >
          {pauseLabel ?? (isRunning ? 'Pause' : 'Resume')}
        </Text>
      </Pressable>

      <Pressable
        onPress={onEndSession}
        style={({ pressed }) => [styles.sideControl, pressed && styles.pressed]}
        accessibilityRole="button"
        accessibilityLabel="End focus session"
      >
        <View style={[styles.sideCircle, styles.endCircle]}>
          <AppIcon name="square" size={18} color="#ff9d8d" />
        </View>
        <Text style={[Typography.small, styles.sideLabel]} numberOfLines={1}>
          End
        </Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.xxl,
  },
  sideControl: {
    minWidth: 72,
    alignItems: 'center',
    gap: Spacing.sm,
  },
  sideCircle: {
    width: 50,
    height: 50,
    borderRadius: Radii.full,
    backgroundColor: 'rgba(255, 255, 255, 0.14)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.22)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  endCircle: {
    backgroundColor: 'rgba(224, 77, 61, 0.2)',
    borderColor: 'rgba(255, 157, 141, 0.42)',
  },
  sideLabel: {
    color: 'rgba(255, 255, 255, 0.84)',
    fontWeight: '600',
  },
  mainControl: {
    minWidth: 88,
    alignItems: 'center',
    gap: Spacing.sm,
  },
  mainCircle: {
    width: 68,
    height: 68,
    borderRadius: Radii.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
  lockedMainCircle: {
    backgroundColor: 'rgba(255, 255, 255, 0.12)',
    borderWidth: 1.5,
    borderColor: 'rgba(255, 255, 255, 0.24)',
  },
  mainLabel: {
    color: '#ffffff',
    fontWeight: '700',
  },
  lockedMainLabel: {
    color: 'rgba(255, 255, 255, 0.6)',
  },
  pressed: {
    transform: [{ scale: 0.94 }],
    opacity: 0.88,
  },
});
