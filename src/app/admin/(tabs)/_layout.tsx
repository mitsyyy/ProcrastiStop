import { Tabs } from 'expo-router';
import type { ComponentProps } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppIcon, type AppIconName } from '@/components/ui/AppIcon';
import { Layout, Radii, Shadows, Spacing } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';

type TabBarProps = Parameters<NonNullable<ComponentProps<typeof Tabs>['tabBar']>>[0];

const ADMIN_TAB_META: Record<string, { label: string; icon: AppIconName }> = {
  overview: { label: 'Overview', icon: 'home' },
  analytics: { label: 'Analytics', icon: 'chart' },
  users: { label: 'Users', icon: 'user' },
  logs: { label: 'Logs', icon: 'clock' },
  policies: { label: 'Policies', icon: 'shield' },
};

function AdminBottomTabBar({ state, descriptors, emitter, navigateToTab }: TabBarProps) {
  const palette = useAppTheme();
  const insets = useSafeAreaInsets();

  return (
    <View
      pointerEvents="box-none"
      style={[
        styles.dockWrapper,
        { paddingBottom: Math.max(insets.bottom, Spacing.sm) + 4 },
      ]}
    >
      <View
        style={[
          styles.dock,
          palette.mode === 'light' && Shadows.floatingNav,
          {
            backgroundColor:
              palette.mode === 'dark' ? 'rgba(13, 41, 33, 0.97)' : palette.navBarBg,
            borderColor:
              palette.mode === 'dark' ? 'rgba(85, 221, 160, 0.22)' : palette.navBarBorder,
          },
        ]}
      >
        {state.routes.map((route, idx) => {
          const isFocused = state.index === idx;
          const meta = ADMIN_TAB_META[route.name] ?? { label: route.name, icon: 'chart' as const };
          const { options } = descriptors[route.key];

          const onPress = () => {
            const event = emitter.emit({
              type: 'tabPress',
              target: route.key,
              canPreventDefault: true,
            });
            if (!isFocused && !event.defaultPrevented) {
              navigateToTab(route.key);
            }
          };

          const activeColor = palette.mode === 'dark' ? '#55dda0' : palette.primary;
          const inactiveColor =
            palette.mode === 'dark' ? 'rgba(205, 224, 215, 0.65)' : palette.textMuted;
          const activeBg =
            palette.mode === 'dark' ? 'rgba(62, 207, 137, 0.16)' : palette.accentMintSoft;

          return (
            <Pressable
              key={route.key}
              accessibilityRole="button"
              accessibilityState={isFocused ? { selected: true } : {}}
              accessibilityLabel={options.tabBarAccessibilityLabel ?? meta.label}
              onPress={onPress}
              style={({ pressed }) => [
                styles.tabItem,
                isFocused && { backgroundColor: activeBg },
                pressed && styles.tabPressed,
              ]}
            >
              <AppIcon
                name={meta.icon}
                size={19}
                color={isFocused ? activeColor : inactiveColor}
                strokeWidth={isFocused ? 2.2 : 1.8}
              />
              <Text
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.82}
                style={[
                  styles.tabLabel,
                  {
                    color: isFocused ? activeColor : inactiveColor,
                    fontWeight: isFocused ? '700' : '600',
                  },
                ]}
              >
                {meta.label}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

export default function AdminTabsLayout() {
  return (
    <Tabs
      screenOptions={{ headerShown: false }}
      tabBar={(props) => <AdminBottomTabBar {...props} />}
    >
      <Tabs.Screen name="overview" options={{ title: 'Overview' }} />
      <Tabs.Screen name="analytics" options={{ title: 'Analytics' }} />
      <Tabs.Screen name="users" options={{ title: 'Users' }} />
      <Tabs.Screen name="logs" options={{ title: 'Logs' }} />
      <Tabs.Screen name="policies" options={{ title: 'Policies' }} />
    </Tabs>
  );
}

const styles = StyleSheet.create({
  dockWrapper: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    paddingHorizontal: Spacing.md,
  },
  dock: {
    width: '100%',
    maxWidth: Layout.maxContentWidth,
    height: 66,
    borderRadius: Radii.xl,
    borderWidth: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 6,
    gap: 2,
  },
  tabItem: {
    flex: 1,
    minWidth: 0,
    height: 54,
    borderRadius: Radii.lg,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
    paddingHorizontal: 2,
  },
  tabPressed: {
    transform: [{ scale: 0.95 }],
  },
  tabLabel: {
    fontSize: 10,
    letterSpacing: 0.1,
    textAlign: 'center',
  },
});
