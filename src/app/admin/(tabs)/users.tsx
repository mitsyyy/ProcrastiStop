import { router } from 'expo-router';
import { useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppIcon } from '@/components/ui/AppIcon';
import { Card } from '@/components/ui/Card';
import { ScreenBackground } from '@/components/ui/ScreenBackground';
import { Layout, Radii, Spacing, Typography } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';
import { useAdminStore } from '@/store/adminStore';
import { useSettingsStore } from '@/store/settingsStore';
import { formatShortDate } from '@/utils/date';

type UserFilter = 'all' | 'user' | 'admin' | 'verified' | 'disabled';

const USER_FILTERS: { key: UserFilter; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'user', label: 'Users' },
  { key: 'admin', label: 'Admins' },
  { key: 'verified', label: 'Verified' },
  { key: 'disabled', label: 'Disabled' },
];

export default function AdminUsersScreen() {
  const palette = useAppTheme();
  const insets = useSafeAreaInsets();

  const currentUser = useSettingsStore((s) => s.user);
  const users = useAdminStore((s) => s.users);
  const sessions = useAdminStore((s) => s.sessions);

  const [searchQuery, setSearchQuery] = useState('');
  const [filter, setFilter] = useState<UserFilter>('all');

  const perUserStats = useMemo(() => {
    const map = new Map<string, { sessionCount: number; focusSeconds: number }>();
    for (const s of sessions) {
      if (!s.ownerUid) continue;
      const cur = map.get(s.ownerUid) ?? { sessionCount: 0, focusSeconds: 0 };
      cur.sessionCount += 1;
      cur.focusSeconds += s.actualFocusSeconds || 0;
      map.set(s.ownerUid, cur);
    }
    return map;
  }, [sessions]);

  const filteredUsers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return users.filter((u) => {
      if (filter === 'user' && u.role !== 'user') return false;
      if (filter === 'admin' && u.role !== 'admin') return false;
      if (filter === 'verified' && !u.emailVerified) return false;
      if (filter === 'disabled' && u.accountStatus !== 'disabled') return false;

      if (q) {
        const match =
          u.displayName.toLowerCase().includes(q) ||
          u.email.toLowerCase().includes(q) ||
          u.uid.toLowerCase().includes(q);
        if (!match) return false;
      }
      return true;
    });
  }, [users, searchQuery, filter]);

  return (
    <ScreenBackground variant="surface">
      <ScrollView
        contentContainerStyle={[
          styles.scrollContent,
          {
            paddingTop: insets.top + Spacing.md,
            paddingBottom: insets.bottom + Layout.floatingNavHeight + Spacing.xxxl,
          },
        ]}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.inner}>
          {/* Compact Top Bar with + Add User CTA */}
          <View style={styles.topBar}>
            <View style={styles.flexOne}>
              <Text style={[Typography.eyebrow, { color: palette.accentMint }]}>
                Firestore Directory
              </Text>
              <Text style={[Typography.h1, { color: palette.text }]}>
                Users ({filteredUsers.length})
              </Text>
            </View>
            <Pressable
              onPress={() => router.push('/admin/users/create' as never)}
              accessibilityRole="button"
              accessibilityLabel="Add User"
              style={({ pressed }) => [
                styles.addBtn,
                { backgroundColor: palette.primary },
                pressed && styles.pressed,
              ]}
            >
              <AppIcon name="plus" size={16} color="#ffffff" strokeWidth={2.4} />
              <Text style={[Typography.small, { color: '#ffffff', fontWeight: '700' }]}>
                Add User
              </Text>
            </Pressable>
          </View>

          {/* Search */}
          <View
            style={[
              styles.searchBox,
              { backgroundColor: palette.surfaceGlass, borderColor: palette.border },
            ]}
          >
            <AppIcon name="search" size={16} color={palette.textMuted} />
            <TextInput
              value={searchQuery}
              onChangeText={setSearchQuery}
              placeholder="Search users by name, email, or UID..."
              placeholderTextColor={palette.placeholder}
              style={[Typography.body, styles.searchInput, { color: palette.text }]}
            />
            {searchQuery.length > 0 ? (
              <Pressable onPress={() => setSearchQuery('')} hitSlop={8}>
                <AppIcon name="close" size={16} color={palette.textMuted} />
              </Pressable>
            ) : null}
          </View>

          {/* Role & Status Filters */}
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.filterRow}
          >
            {USER_FILTERS.map((f) => {
              const active = filter === f.key;
              return (
                <Pressable
                  key={f.key}
                  onPress={() => setFilter(f.key)}
                  style={[
                    styles.filterChip,
                    {
                      backgroundColor: active ? palette.sageTint : palette.surfaceGlass,
                      borderColor: active ? palette.accentMint : palette.border,
                    },
                  ]}
                >
                  <Text
                    style={[
                      Typography.small,
                      {
                        color: active ? palette.accentMint : palette.textSecondary,
                        fontWeight: active ? '700' : '600',
                      },
                    ]}
                  >
                    {f.label}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>

          {/* User Rows */}
          <Card noPadding>
            {filteredUsers.length > 0 ? (
              <View style={styles.listPad}>
                {filteredUsers.map((u, idx, arr) => {
                  const uStats = perUserStats.get(u.uid) ?? { sessionCount: 0, focusSeconds: 0 };
                  const uHours = (uStats.focusSeconds / 3600).toFixed(1);
                  const isSelf = currentUser?.uid === u.uid;
                  const isDisabled = u.accountStatus === 'disabled';

                  return (
                    <Pressable
                      key={u.uid}
                      onPress={() =>
                        router.push({
                          pathname: '/admin/users/[uid]' as never,
                          params: { uid: u.uid },
                        })
                      }
                      style={[
                        styles.userRow,
                        idx < arr.length - 1 && {
                          borderBottomWidth: StyleSheet.hairlineWidth,
                          borderBottomColor: palette.borderSubtle,
                        },
                      ]}
                    >
                      <View
                        style={[
                          styles.avatarCircle,
                          {
                            backgroundColor: isDisabled ? palette.dangerSoft : palette.sageTint,
                          },
                        ]}
                      >
                        <Text
                          style={[
                            Typography.caption,
                            {
                              color: isDisabled ? palette.dangerText : palette.accentMint,
                              fontWeight: '800',
                            },
                          ]}
                        >
                          {u.initials}
                        </Text>
                      </View>

                      <View style={styles.flexOne}>
                        <View style={styles.nameRow}>
                          <Text
                            style={[Typography.bodySemiBold, { color: palette.text, flexShrink: 1 }]}
                            numberOfLines={1}
                          >
                            {u.displayName}
                          </Text>
                          {isSelf ? (
                            <View style={[styles.selfTag, { backgroundColor: palette.sageTint }]}>
                              <Text
                                style={[
                                  Typography.small,
                                  { color: palette.accentMint, fontSize: 10, fontWeight: '700' },
                                ]}
                              >
                                You
                              </Text>
                            </View>
                          ) : null}
                        </View>
                        <Text
                          style={[Typography.small, { color: palette.textMuted }]}
                          numberOfLines={1}
                        >
                          {u.email}
                        </Text>
                        <Text style={[Typography.small, { color: palette.textMuted }]}>
                          {uStats.sessionCount} sessions · {uHours}h · Last {formatShortDate(u.signedInAt)}
                        </Text>
                      </View>

                      <View style={styles.rowRight}>
                        <View
                          style={[
                            styles.pill,
                            {
                              backgroundColor: isDisabled
                                ? palette.dangerSoft
                                : u.role === 'admin'
                                  ? palette.warningSoft
                                  : palette.sageTint,
                            },
                          ]}
                        >
                          <Text
                            style={[
                              Typography.small,
                              {
                                color: isDisabled
                                  ? palette.dangerText
                                  : u.role === 'admin'
                                    ? palette.warningText
                                    : palette.accentMint,
                                fontWeight: '700',
                                fontSize: 11,
                              },
                            ]}
                          >
                            {isDisabled
                              ? 'Disabled'
                              : u.role === 'admin'
                                ? 'Admin'
                                : u.emailVerified
                                  ? 'Verified'
                                  : 'Unverified'}
                          </Text>
                        </View>
                        <AppIcon name="chevron" size={16} color={palette.textMuted} />
                      </View>
                    </Pressable>
                  );
                })}
              </View>
            ) : (
              <View style={styles.emptyWrap}>
                <Text style={[Typography.caption, { color: palette.textMuted, textAlign: 'center' }]}>
                  {users.length === 0
                    ? 'No data yet — tap Add User to provision a new account.'
                    : 'No users match the active search or filter.'}
                </Text>
              </View>
            )}
          </Card>
        </View>
      </ScrollView>
    </ScreenBackground>
  );
}

const styles = StyleSheet.create({
  scrollContent: {
    paddingHorizontal: Spacing.xl,
    alignItems: 'center',
  },
  inner: {
    width: '100%',
    maxWidth: Layout.maxContentWidth,
    gap: Spacing.md,
  },
  flexOne: {
    flex: 1,
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.md,
  },
  addBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: Spacing.md + 2,
    paddingVertical: 10,
    borderRadius: Radii.full,
  },
  pressed: {
    opacity: 0.85,
  },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.sm,
    paddingHorizontal: Spacing.md,
    minHeight: 46,
    borderRadius: Radii.md,
    borderWidth: 1,
  },
  searchInput: {
    flex: 1,
    paddingVertical: 8,
  },
  filterRow: {
    gap: Spacing.sm,
    paddingVertical: 2,
  },
  filterChip: {
    paddingHorizontal: Spacing.md,
    paddingVertical: 7,
    borderRadius: Radii.full,
    borderWidth: 1,
  },
  listPad: {
    paddingHorizontal: Spacing.lg,
  },
  userRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.md,
    paddingVertical: Spacing.md,
  },
  avatarCircle: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  nameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  selfTag: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: Radii.full,
  },
  rowRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  pill: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: Radii.full,
  },
  emptyWrap: {
    padding: Spacing.xl,
    alignItems: 'center',
  },
});
