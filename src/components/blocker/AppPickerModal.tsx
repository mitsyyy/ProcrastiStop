import { useMemo, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Image,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Layout, Radii, Spacing, Typography } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';
import type { AppBlockerCategory, InstalledAppInfo } from '@/types/blocker';
import { AppIcon, type AppIconName } from '../ui/AppIcon';
import { PrimaryButton } from '../ui/PrimaryButton';

interface StayFreeAppPickerModalProps {
  visible: boolean;
  installedApps: InstalledAppInfo[];
  loadingApps: boolean;
  initialSelectedPackages: string[];
  onClose: () => void;
  onSaveSelection: (selectedPackages: string[]) => void;
  onRefreshApps?: () => void;
}

interface CategoryGroupMeta {
  key: AppBlockerCategory;
  title: string;
  subtitle: string;
  icon: AppIconName;
}

const CATEGORY_DEFINITIONS: readonly CategoryGroupMeta[] = [
  {
    key: 'social',
    title: 'Social Media',
    subtitle: 'Instagram, Facebook, X, Reddit, Threads',
    icon: 'user',
  },
  {
    key: 'video',
    title: 'Video, Music & Streaming',
    subtitle: 'YouTube, TikTok, Netflix, Spotify, Twitch',
    icon: 'play',
  },
  {
    key: 'browsers',
    title: 'Web Browsers',
    subtitle: 'Google Chrome, Brave, Firefox, Edge',
    icon: 'search',
  },
  {
    key: 'messaging',
    title: 'Messaging & Chat',
    subtitle: 'Messenger, Discord, WhatsApp, Telegram',
    icon: 'mail',
  },
  {
    key: 'shopping',
    title: 'Shopping & Deals',
    subtitle: 'Shopee, Lazada, Pinduoduo, Amazon',
    icon: 'briefcase',
  },
  {
    key: 'games',
    title: 'Games',
    subtitle: 'Mobile games installed on your device',
    icon: 'zap',
  },
  {
    key: 'productivity',
    title: 'Productivity & Notes',
    subtitle: 'Notes, docs, calendars, utilities',
    icon: 'book',
  },
  {
    key: 'other',
    title: 'Other Installed Apps',
    subtitle: 'All remaining launchable device apps',
    icon: 'target',
  },
] as const;

function StayFreeAppPickerContent({
  installedApps,
  loadingApps,
  initialSelectedPackages,
  onClose,
  onSaveSelection,
  onRefreshApps,
}: Omit<StayFreeAppPickerModalProps, 'visible'>) {
  const palette = useAppTheme();
  const insets = useSafeAreaInsets();

  const [activeTab, setActiveTab] = useState<'apps' | 'categories'>('apps');
  const [searchQuery, setSearchQuery] = useState('');
  const [showSelectedOnly, setShowSelectedOnly] = useState(false);
  const [draftSelected, setDraftSelected] = useState<Set<string>>(
    () => new Set(initialSelectedPackages),
  );

  const togglePackage = (pkg: string) => {
    setDraftSelected((prev) => {
      const next = new Set(prev);
      if (next.has(pkg)) {
        next.delete(pkg);
      } else {
        next.add(pkg);
      }
      return next;
    });
  };

  const categoryGroups = useMemo(() => {
    return CATEGORY_DEFINITIONS.map((meta) => {
      const apps = installedApps.filter((a) => a.category === meta.key);
      const selectedInGroup = apps.filter((a) => draftSelected.has(a.packageName)).length;
      const allSelected = apps.length > 0 && selectedInGroup === apps.length;
      return {
        ...meta,
        apps,
        selectedInGroup,
        allSelected,
      };
    }).filter((g) => g.apps.length > 0);
  }, [installedApps, draftSelected]);

  const activeCategoryCount = useMemo(
    () => categoryGroups.filter((g) => g.selectedInGroup > 0).length,
    [categoryGroups],
  );

  const toggleWholeCategory = (categoryApps: InstalledAppInfo[], currentlyAllSelected: boolean) => {
    setDraftSelected((prev) => {
      const next = new Set(prev);
      for (const app of categoryApps) {
        if (currentlyAllSelected) {
          next.delete(app.packageName);
        } else {
          next.add(app.packageName);
        }
      }
      return next;
    });
  };

  const filteredApps = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return installedApps.filter((app) => {
      if (showSelectedOnly && !draftSelected.has(app.packageName)) {
        return false;
      }
      if (!q) return true;
      return (
        app.displayName.toLowerCase().includes(q) || app.packageName.toLowerCase().includes(q)
      );
    });
  }, [installedApps, searchQuery, showSelectedOnly, draftSelected]);

  const handleSelectAllOrClear = () => {
    if (draftSelected.size > 0) {
      setDraftSelected(new Set());
    } else {
      setDraftSelected(new Set(installedApps.map((a) => a.packageName)));
    }
  };

  const handleConfirm = () => {
    onSaveSelection(Array.from(draftSelected));
    onClose();
  };

  return (
    <View
      style={[
        styles.screen,
        {
          backgroundColor: palette.backgroundSolid,
          paddingTop: insets.top + Spacing.sm,
        },
      ]}
    >
      <View style={styles.inner}>
        {/* Top Navigation Bar */}
        <View style={styles.headerRow}>
          <Pressable
            onPress={onClose}
            hitSlop={10}
            style={[styles.iconBtn, { backgroundColor: palette.surfaceGlass }]}
          >
            <AppIcon name="close" size={18} color={palette.text} />
          </Pressable>

          <View style={styles.headerTitleWrap}>
            <Text style={[Typography.h3, { color: palette.text }]}>Select items</Text>
            <Text style={[Typography.small, { color: palette.textMuted }]}>
              Choose which installed apps to shield during focus
            </Text>
          </View>

          {onRefreshApps ? (
            <Pressable
              onPress={onRefreshApps}
              hitSlop={10}
              style={[styles.iconBtn, { backgroundColor: palette.surfaceGlass }]}
            >
              <AppIcon name="refresh" size={16} color={palette.accentMint} />
            </Pressable>
          ) : null}
        </View>

        <View style={[styles.tabBar, { borderBottomColor: palette.border }]}>
          <Pressable
            onPress={() => setActiveTab('apps')}
            style={[
              styles.tabItem,
              activeTab === 'apps' && {
                borderBottomColor: palette.accentMint,
                borderBottomWidth: 2.5,
              },
            ]}
          >
            <Text
              style={[
                Typography.bodySemiBold,
                { color: activeTab === 'apps' ? palette.accentMint : palette.textSecondary },
              ]}
            >
              Apps ({draftSelected.size}/{installedApps.length})
            </Text>
          </Pressable>

          <Pressable
            onPress={() => setActiveTab('categories')}
            style={[
              styles.tabItem,
              activeTab === 'categories' && {
                borderBottomColor: palette.accentMint,
                borderBottomWidth: 2.5,
              },
            ]}
          >
            <Text
              style={[
                Typography.bodySemiBold,
                {
                  color: activeTab === 'categories' ? palette.accentMint : palette.textSecondary,
                },
              ]}
            >
              Categories ({activeCategoryCount}/{categoryGroups.length})
            </Text>
          </Pressable>
        </View>

        {activeTab === 'apps' ? (
          <>
            {/* Search & Filter Controls */}
            <View style={styles.searchSection}>
              <View
                style={[
                  styles.searchBar,
                  { backgroundColor: palette.surfaceGlass, borderColor: palette.border },
                ]}
              >
                <AppIcon name="search" size={16} color={palette.textMuted} />
                <TextInput
                  value={searchQuery}
                  onChangeText={setSearchQuery}
                  placeholder={`Search ${installedApps.length} installed apps...`}
                  placeholderTextColor={palette.textMuted}
                  style={[Typography.body, styles.searchInput, { color: palette.text }]}
                  autoCapitalize="none"
                  autoCorrect={false}
                />
                {searchQuery.length > 0 ? (
                  <Pressable onPress={() => setSearchQuery('')} hitSlop={8}>
                    <AppIcon name="close" size={15} color={palette.textMuted} />
                  </Pressable>
                ) : null}
              </View>

              <View style={styles.filterPillsRow}>
                <View style={styles.leftPills}>
                  <Pressable
                    onPress={() => setShowSelectedOnly(false)}
                    style={[
                      styles.filterPill,
                      {
                        backgroundColor: !showSelectedOnly
                          ? palette.sageTint
                          : palette.surfaceGlass,
                        borderColor: !showSelectedOnly ? palette.accentMint : palette.border,
                      },
                    ]}
                  >
                    <Text
                      style={[
                        Typography.small,
                        {
                          color: !showSelectedOnly ? palette.accentMint : palette.textSecondary,
                          fontWeight: '700',
                        },
                      ]}
                    >
                      All ({installedApps.length})
                    </Text>
                  </Pressable>

                  <Pressable
                    onPress={() => setShowSelectedOnly(true)}
                    style={[
                      styles.filterPill,
                      {
                        backgroundColor: showSelectedOnly
                          ? palette.sageTint
                          : palette.surfaceGlass,
                        borderColor: showSelectedOnly ? palette.accentMint : palette.border,
                      },
                    ]}
                  >
                    <Text
                      style={[
                        Typography.small,
                        {
                          color: showSelectedOnly ? palette.accentMint : palette.textSecondary,
                          fontWeight: '700',
                        },
                      ]}
                    >
                      Selected ({draftSelected.size})
                    </Text>
                  </Pressable>
                </View>

                <Pressable onPress={handleSelectAllOrClear} hitSlop={8}>
                  <Text style={[Typography.small, { color: palette.accentMint, fontWeight: '700' }]}>
                    {draftSelected.size > 0 ? 'Clear all' : 'Select all'}
                  </Text>
                </Pressable>
              </View>
            </View>

            {loadingApps && installedApps.length === 0 ? (
              <View style={styles.loadingState}>
                <ActivityIndicator size="large" color={palette.accentMint} />
                <Text style={[Typography.caption, { color: palette.textMuted }]}>
                  Scanning installed apps on your device...
                </Text>
              </View>
            ) : (
              <FlatList
                data={filteredApps}
                keyExtractor={(item) => item.packageName}
                initialNumToRender={18}
                maxToRenderPerBatch={20}
                windowSize={7}
                keyboardShouldPersistTaps="handled"
                showsVerticalScrollIndicator={false}
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.listContent}
                ListEmptyComponent={
                  <View style={styles.emptyWrap}>
                    <Text style={[Typography.bodySemiBold, { color: palette.textSecondary }]}>
                      No matching apps found
                    </Text>
                    <Text style={[Typography.small, { color: palette.textMuted }]}>
                      Try clearing your search filter above.
                    </Text>
                  </View>
                }
                renderItem={({ item }) => {
                  const checked = draftSelected.has(item.packageName);
                  return (
                    <Pressable
                      onPress={() => togglePackage(item.packageName)}
                      style={[styles.appRow, { borderBottomColor: palette.borderSubtle }]}
                    >
                      {item.iconUri ? (
                        <Image source={{ uri: item.iconUri }} style={styles.appIcon} />
                      ) : (
                        <View style={[styles.fallbackTile, { backgroundColor: palette.primary }]}>
                          <Text style={styles.fallbackTileText}>
                            {item.displayName.slice(0, 2).toUpperCase()}
                          </Text>
                        </View>
                      )}

                      <View style={styles.appCopy}>
                        <Text
                          style={[Typography.bodySemiBold, { color: palette.text }]}
                          numberOfLines={1}
                        >
                          {item.displayName}
                        </Text>
                        <Text
                          style={[Typography.small, { color: palette.textMuted }]}
                          numberOfLines={1}
                        >
                          {item.packageName}
                        </Text>
                      </View>

                      <View
                        style={[
                          styles.checkbox,
                          checked
                            ? {
                              backgroundColor: palette.accentMint,
                              borderColor: palette.accentMint,
                            }
                            : {
                              backgroundColor: 'transparent',
                              borderColor: palette.textMuted,
                            },
                        ]}
                      >
                        {checked ? <AppIcon name="check" size={14} color="#052016" /> : null}
                      </View>
                    </Pressable>
                  );
                }}
              />
            )}
          </>
        ) : (
          <FlatList
            data={categoryGroups}
            keyExtractor={(item) => item.key}
            showsVerticalScrollIndicator={false}
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.listContent}
            renderItem={({ item }) => {
              const partiallySelected = item.selectedInGroup > 0 && !item.allSelected;
              return (
                <Pressable
                  onPress={() => toggleWholeCategory(item.apps, item.allSelected)}
                  style={[
                    styles.categoryCard,
                    {
                      backgroundColor: palette.surfaceGlass,
                      borderColor: item.selectedInGroup > 0 ? palette.accentMint : palette.border,
                    },
                  ]}
                >
                  <View style={[styles.catIconWrap, { backgroundColor: palette.sageTint }]}>
                    <AppIcon name={item.icon} size={18} color={palette.accentMint} />
                  </View>

                  <View style={styles.appCopy}>
                    <View style={styles.catTitleRow}>
                      <Text style={[Typography.bodySemiBold, { color: palette.text }]}>
                        {item.title}
                      </Text>
                      <Text
                        style={[
                          Typography.small,
                          {
                            color:
                              item.selectedInGroup > 0 ? palette.accentMint : palette.textMuted,
                            fontWeight: '700',
                          },
                        ]}
                      >
                        {item.selectedInGroup}/{item.apps.length}
                      </Text>
                    </View>
                    <Text style={[Typography.small, { color: palette.textMuted }]} numberOfLines={1}>
                      {item.apps
                        .slice(0, 4)
                        .map((a) => a.displayName)
                        .join(', ')}
                      {item.apps.length > 4 ? ` +${item.apps.length - 4} more` : ''}
                    </Text>
                  </View>

                  <View
                    style={[
                      styles.checkbox,
                      item.allSelected
                        ? {
                          backgroundColor: palette.accentMint,
                          borderColor: palette.accentMint,
                        }
                        : partiallySelected
                          ? {
                            backgroundColor: palette.sageTint,
                            borderColor: palette.accentMint,
                          }
                          : {
                            backgroundColor: 'transparent',
                            borderColor: palette.textMuted,
                          },
                    ]}
                  >
                    {item.allSelected ? (
                      <AppIcon name="check" size={14} color="#052016" />
                    ) : partiallySelected ? (
                      <View
                        style={[styles.partialDash, { backgroundColor: palette.accentMint }]}
                      />
                    ) : null}
                  </View>
                </Pressable>
              );
            }}
          />
        )}

        {/* Sticky StayFree-style Bottom Action Pill */}
        <View
          style={[
            styles.bottomBar,
            {
              backgroundColor: palette.stickyBarBg,
              borderTopColor: palette.border,
              paddingBottom: Math.max(insets.bottom, Spacing.md),
            },
          ]}
        >
          <PrimaryButton
            title={`Select (${draftSelected.size})`}
            icon="shield"
            tone="energy"
            onPress={handleConfirm}
          />
        </View>
      </View>
    </View>
  );
}

export function StayFreeAppPickerModal(props: StayFreeAppPickerModalProps) {
  const { visible, onClose, ...rest } = props;
  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      {visible ? <StayFreeAppPickerContent {...rest} onClose={onClose} /> : null}
    </Modal>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    alignItems: 'center',
  },
  inner: {
    flex: 1,
    width: '100%',
    maxWidth: Layout.maxContentWidth,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
    paddingHorizontal: Spacing.xl,
    paddingBottom: Spacing.sm,
  },
  iconBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTitleWrap: {
    flex: 1,
    gap: 1,
  },
  tabBar: {
    flexDirection: 'row',
    borderBottomWidth: 1,
    paddingHorizontal: Spacing.xl,
  },
  tabItem: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: Spacing.md,
  },
  searchSection: {
    paddingHorizontal: Spacing.xl,
    paddingTop: Spacing.md,
    paddingBottom: Spacing.sm,
    gap: Spacing.sm,
  },
  searchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    borderWidth: 1,
    borderRadius: Radii.md,
    paddingHorizontal: Spacing.md,
    height: 44,
  },
  searchInput: {
    flex: 1,
    paddingVertical: 0,
  },
  filterPillsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.sm,
  },
  leftPills: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
  },
  filterPill: {
    paddingHorizontal: Spacing.md,
    paddingVertical: 5,
    borderRadius: Radii.full,
    borderWidth: 1,
  },
  loadingState: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: Spacing.md,
  },
  listContent: {
    paddingHorizontal: Spacing.xl,
    paddingTop: Spacing.xs,
    paddingBottom: 110,
    gap: Spacing.xs,
  },
  emptyWrap: {
    paddingVertical: Spacing.xxl,
    alignItems: 'center',
    gap: 4,
  },
  appRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
    paddingVertical: Spacing.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  appIcon: {
    width: 40,
    height: 40,
    borderRadius: Radii.sm + 2,
  },
  fallbackTile: {
    width: 40,
    height: 40,
    borderRadius: Radii.sm + 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  fallbackTileText: {
    color: '#ffffff',
    fontWeight: '700',
    fontSize: 13,
  },
  appCopy: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  checkbox: {
    width: 22,
    height: 22,
    borderRadius: 6,
    borderWidth: 1.8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  partialDash: {
    width: 10,
    height: 2.5,
    borderRadius: 2,
  },
  categoryCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
    padding: Spacing.lg,
    borderRadius: Radii.lg,
    borderWidth: 1,
    marginBottom: Spacing.xs,
  },
  catIconWrap: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  catTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.sm,
  },
  bottomBar: {
    borderTopWidth: 1,
    paddingHorizontal: Spacing.xl,
    paddingTop: Spacing.md,
  },
});
