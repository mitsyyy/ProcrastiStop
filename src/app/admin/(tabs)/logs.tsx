import { useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppIcon } from '@/components/ui/AppIcon';
import { Card } from '@/components/ui/Card';
import { ScreenBackground } from '@/components/ui/ScreenBackground';
import { Layout, Radii, Spacing, Typography } from '@/constants/theme';
import { useAppTheme } from '@/hooks/useAppTheme';
import { useAdminStore } from '@/store/adminStore';
import { formatFullDateTime } from '@/utils/date';

type AuditFilter = 'all' | 'users' | 'policies' | 'recovery';

const AUDIT_FILTERS: { key: AuditFilter; label: string }[] = [
  { key: 'all', label: 'All' },
  { key: 'users', label: 'Users' },
  { key: 'policies', label: 'Policies' },
  { key: 'recovery', label: 'Recovery' },
];

export default function AdminLogsScreen() {
  const palette = useAppTheme();
  const insets = useSafeAreaInsets();

  const auditLogs = useAdminStore((s) => s.auditLogs);

  const [auditFilter, setAuditFilter] = useState<AuditFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');

  // Filter out any legacy task-related audit entries so Admin Logs stay strictly system/account focused
  const visibleAuditLogs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return auditLogs.filter((entry) => {
      const actionUpper = entry.action.toUpperCase();
      if (actionUpper.includes('TASK') || actionUpper.includes('SESSION_DELETED')) {
        return false;
      }

      if (auditFilter === 'users' && !actionUpper.includes('USER')) return false;
      if (auditFilter === 'policies' && !actionUpper.includes('POLICY')) return false;
      if (
        auditFilter === 'recovery' &&
        !actionUpper.includes('RESET') &&
        !actionUpper.includes('LOGIN')
      ) {
        return false;
      }

      if (q) {
        const match =
          entry.action.toLowerCase().includes(q) ||
          entry.details.toLowerCase().includes(q) ||
          entry.actor.toLowerCase().includes(q);
        if (!match) return false;
      }
      return true;
    });
  }, [auditLogs, auditFilter, searchQuery]);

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
          {/* Compact Top Bar */}
          <View>
            <Text style={[Typography.eyebrow, { color: palette.accentMint }]}>
              System Governance
            </Text>
            <Text style={[Typography.h1, { color: palette.text }]}>Audit Logs</Text>
            <Text style={[Typography.small, { color: palette.textMuted }]}>
              Administrator account, policy &amp; recovery trail
            </Text>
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
              placeholder="Search audit action, details, or actor..."
              placeholderTextColor={palette.placeholder}
              style={[Typography.body, styles.searchInput, { color: palette.text }]}
            />
            {searchQuery.length > 0 ? (
              <Pressable onPress={() => setSearchQuery('')} hitSlop={8}>
                <AppIcon name="close" size={16} color={palette.textMuted} />
              </Pressable>
            ) : null}
          </View>

          {/* Filter Chips */}
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.filterRow}
          >
            {AUDIT_FILTERS.map((f) => {
              const active = auditFilter === f.key;
              return (
                <Pressable
                  key={f.key}
                  onPress={() => setAuditFilter(f.key)}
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

          {/* Admin Audit Trail */}
          <Card style={styles.sectionCard}>
            <View style={styles.rowBetween}>
              <Text style={[Typography.h3, { color: palette.text }]}>
                Admin Audit Trail ({visibleAuditLogs.length})
              </Text>
            </View>

            {visibleAuditLogs.length > 0 ? (
              visibleAuditLogs.slice(0, 50).map((entry, idx, arr) => (
                <View
                  key={entry.id}
                  style={[
                    styles.auditRow,
                    idx < arr.length - 1 && {
                      borderBottomWidth: StyleSheet.hairlineWidth,
                      borderBottomColor: palette.borderSubtle,
                    },
                  ]}
                >
                  <View style={styles.rowBetween}>
                    <Text
                      style={[Typography.small, { color: palette.accentMint, fontWeight: '700' }]}
                    >
                      {entry.action}
                    </Text>
                    <Text style={[Typography.small, { color: palette.textMuted }]}>
                      {formatFullDateTime(entry.timestamp)}
                    </Text>
                  </View>
                  <Text style={[Typography.small, { color: palette.textSecondary }]}>
                    {entry.details}
                  </Text>
                  <Text style={[Typography.small, { color: palette.textMuted, fontSize: 11 }]}>
                    Actor: {entry.actor}
                  </Text>
                </View>
              ))
            ) : (
              <Text style={[Typography.caption, { color: palette.textMuted }]}>
                {auditLogs.length === 0
                  ? 'No audit events yet — user management, global policy saves, and recovery actions appear here automatically.'
                  : 'No audit events match your active filter.'}
              </Text>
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
  sectionCard: {
    gap: Spacing.md,
  },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: Spacing.sm,
  },
  auditRow: {
    paddingVertical: Spacing.sm,
    gap: 3,
  },
});
