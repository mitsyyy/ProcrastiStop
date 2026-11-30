import { create } from 'zustand';

import { cycleSimulatedPermissionStatus } from '@/features/app-blocker/blockerMeta';
import { settingsRepository } from '@/repositories/settingsRepository';
import { blockerBridge } from '@/services/native/blockerBridge';
import type {
  BlockedAppItem,
  BlockedAppSettings,
  BlockerPermissionKind,
  BlockerPermissionsState,
  BlockerPermissionStatus,
  BlockerRuntimeStatus,
  InstalledAppInfo,
} from '@/types/blocker';
import type { SessionStatus } from '@/types/focus';

interface DemoBlockedModalState {
  visible: boolean;
  appName: string;
  packageName: string;
  reason: string;
}

interface BlockerState {
  settings: BlockedAppSettings;
  installedApps: InstalledAppInfo[];
  loadingApps: boolean;
  permissions: BlockerPermissionsState;
  runtimeStatus: BlockerRuntimeStatus;
  statusMessage: string;
  loading: boolean;
  demoBlockedAppModal: DemoBlockedModalState | null;

  hydrateBlocker: () => Promise<void>;
  loadInstalledApps: (force?: boolean) => Promise<InstalledAppInfo[]>;
  refreshPermissions: () => Promise<BlockerPermissionsState>;
  openAppInfoSettings: () => Promise<boolean>;
  toggleBlockerEnabled: (enabled: boolean) => Promise<void>;
  toggleBlockDuringFocus: (blockDuringFocus: boolean) => Promise<void>;
  toggleEmergencyExit: (allowEmergencyExit: boolean) => Promise<void>;
  toggleAppSelection: (packageName: string) => Promise<void>;
  saveSelectedPackages: (packageNames: string[]) => Promise<void>;
  handleEmergencyUnblockedFromNative: () => Promise<void>;
  requestPermission: (kind: BlockerPermissionKind) => Promise<BlockerPermissionStatus>;
  cyclePermissionDemoState: (kind: BlockerPermissionKind) => Promise<void>;
  syncWithSession: (sessionStatus: SessionStatus | null) => Promise<void>;
  presentRealBlockedAppShield: (packageName: string, appName: string) => void;
  triggerSimulatedBlockedApp: (packageName?: string, displayName?: string) => Promise<boolean>;
  dismissBlockedAppModal: () => void;
}

const DEFAULT_SETTINGS: BlockedAppSettings = {
  enabled: true,
  blockDuringFocus: true,
  selectedApps: [],
  allowEmergencyExit: true,
};

/**
 * Reconciles persisted selectedApps with real installed apps on the user's device:
 * - Filters out uninstalled mock seed apps on real Android builds so only apps the user
 *   actually has on their phone appear.
 * - Enriches saved selections with live displayName, iconUri, and StayFree category.
 */
function reconcileSelectedWithInstalled(
  savedItems: BlockedAppItem[],
  installed: InstalledAppInfo[],
  isNativeAndroid: boolean,
): BlockedAppItem[] {
  if (installed.length === 0) {
    return savedItems;
  }
  const byPkg = new Map<string, InstalledAppInfo>();
  for (const app of installed) {
    byPkg.set(app.packageName, app);
  }

  const reconciled: BlockedAppItem[] = [];
  const seen = new Set<string>();

  for (const item of savedItems) {
    if (!item?.packageName || seen.has(item.packageName)) continue;
    const match = byPkg.get(item.packageName);
    if (isNativeAndroid && !match) {
      // Drop hardcoded mock seed packages that aren't installed on this phone
      continue;
    }
    seen.add(item.packageName);
    reconciled.push({
      packageName: item.packageName,
      displayName: match?.displayName ?? item.displayName,
      selected: item.selected,
      category: match?.category ?? item.category,
      iconUri: match?.iconUri ?? item.iconUri,
    });
  }

  return reconciled;
}

export const useBlockerStore = create<BlockerState>((set, get) => ({
  settings: DEFAULT_SETTINGS,
  installedApps: [],
  loadingApps: false,
  permissions: { usageAccess: 'not_granted', overlay: 'not_granted', usageAccessRestricted: false },
  runtimeStatus: 'inactive',
  statusMessage: 'App blocker ready.',
  loading: false,
  demoBlockedAppModal: null,

  hydrateBlocker: async () => {
    set({ loading: true, loadingApps: true });
    try {
      const isNativeAndroid = blockerBridge.isNativeModuleAvailable();
      const [rawSettings, permissions, installedApps] = await Promise.all([
        settingsRepository.getBlockedApps(),
        blockerBridge.getPermissions(),
        blockerBridge.getInstalledApps(),
      ]);

      const reconciledApps = reconcileSelectedWithInstalled(
        rawSettings.selectedApps ?? [],
        installedApps,
        isNativeAndroid,
      );
      const settings: BlockedAppSettings = {
        ...rawSettings,
        selectedApps: reconciledApps,
      };
      if (reconciledApps.length !== (rawSettings.selectedApps ?? []).length) {
        await settingsRepository.updateBlockedApps(settings);
      }

      set({
        settings,
        installedApps,
        permissions,
        loading: false,
        loadingApps: false,
      });
    } catch {
      set({ loading: false, loadingApps: false });
    }
  },

  loadInstalledApps: async (force = false) => {
    const existing = get().installedApps;
    if (!force && existing.length > 0) {
      return existing;
    }
    set({ loadingApps: true });
    try {
      const installedApps = await blockerBridge.getInstalledApps();
      const isNativeAndroid = blockerBridge.isNativeModuleAvailable();
      const current = get().settings;
      const reconciledApps = reconcileSelectedWithInstalled(
        current.selectedApps,
        installedApps,
        isNativeAndroid,
      );
      const nextSettings: BlockedAppSettings = {
        ...current,
        selectedApps: reconciledApps,
      };
      set({ installedApps, settings: nextSettings, loadingApps: false });
      return installedApps;
    } catch {
      set({ loadingApps: false });
      return get().installedApps;
    }
  },

  refreshPermissions: async () => {
    const permissions = await blockerBridge.getPermissions();
    set({ permissions });
    return permissions;
  },

  openAppInfoSettings: async () => {
    return blockerBridge.openAppInfoSettings();
  },

  toggleBlockerEnabled: async (enabled) => {
    const next: BlockedAppSettings = { ...get().settings, enabled };
    set({ settings: next });
    await settingsRepository.updateBlockedApps(next);
    if (!enabled) {
      const runtimeStatus = await blockerBridge.deactivateBlocker();
      set({ runtimeStatus, statusMessage: 'App restriction disabled.' });
    } else if (get().runtimeStatus === 'monitoring' && next.blockDuringFocus) {
      const activePackages = next.selectedApps.filter((a) => a.selected).map((a) => a.packageName);
      const res = await blockerBridge.activateBlocker(activePackages, next.allowEmergencyExit);
      set({ runtimeStatus: res.runtimeStatus, statusMessage: res.message });
    }
  },

  toggleBlockDuringFocus: async (blockDuringFocus) => {
    const next: BlockedAppSettings = { ...get().settings, blockDuringFocus };
    set({ settings: next });
    await settingsRepository.updateBlockedApps(next);
    if (!blockDuringFocus && get().runtimeStatus === 'monitoring') {
      const runtimeStatus = await blockerBridge.deactivateBlocker();
      set({ runtimeStatus, statusMessage: 'Restriction paused for this session.' });
    }
  },

  toggleEmergencyExit: async (allowEmergencyExit) => {
    const next: BlockedAppSettings = { ...get().settings, allowEmergencyExit };
    set({ settings: next });
    await settingsRepository.updateBlockedApps(next);
    if (get().runtimeStatus === 'monitoring' && next.enabled && next.blockDuringFocus) {
      const activePackages = next.selectedApps.filter((a) => a.selected).map((a) => a.packageName);
      const res = await blockerBridge.activateBlocker(activePackages, allowEmergencyExit);
      set({ runtimeStatus: res.runtimeStatus, statusMessage: res.message });
    }
  },

  toggleAppSelection: async (packageName) => {
    const current = get().settings;
    const exists = current.selectedApps.some((app) => app.packageName === packageName);
    let nextItems: BlockedAppItem[];

    if (exists) {
      nextItems = current.selectedApps.map((app) =>
        app.packageName === packageName ? { ...app, selected: !app.selected } : app,
      );
    } else {
      const info = get().installedApps.find((a) => a.packageName === packageName);
      nextItems = [
        ...current.selectedApps,
        {
          packageName,
          displayName: info?.displayName ?? packageName,
          selected: true,
          category: info?.category,
          iconUri: info?.iconUri,
        },
      ];
    }

    const next: BlockedAppSettings = {
      ...current,
      selectedApps: nextItems,
    };
    set({ settings: next });
    await settingsRepository.updateBlockedApps(next);

    if (next.enabled && next.blockDuringFocus) {
      const activePackages = next.selectedApps.filter((a) => a.selected).map((a) => a.packageName);
      if (get().runtimeStatus === 'monitoring') {
        const res = await blockerBridge.activateBlocker(activePackages, next.allowEmergencyExit);
        set({ runtimeStatus: res.runtimeStatus, statusMessage: res.message });
      }
    }
  },

  saveSelectedPackages: async (packageNames) => {
    const uniqueSelected = new Set(packageNames.filter(Boolean));
    const installed = get().installedApps;
    const byPkg = new Map<string, InstalledAppInfo>();
    for (const app of installed) {
      byPkg.set(app.packageName, app);
    }

    const prevByPkg = new Map<string, BlockedAppItem>();
    for (const prev of get().settings.selectedApps) {
      prevByPkg.set(prev.packageName, prev);
    }

    const nextSelectedApps: BlockedAppItem[] = Array.from(uniqueSelected)
      .map((pkg) => {
        const info = byPkg.get(pkg);
        const prev = prevByPkg.get(pkg);
        return {
          packageName: pkg,
          displayName: info?.displayName ?? prev?.displayName ?? pkg,
          selected: true,
          category: info?.category ?? prev?.category,
          iconUri: info?.iconUri ?? prev?.iconUri,
        };
      })
      .sort((a, b) => a.displayName.localeCompare(b.displayName));

    const current = get().settings;
    const next: BlockedAppSettings = {
      ...current,
      enabled: uniqueSelected.size > 0 ? true : current.enabled,
      selectedApps: nextSelectedApps,
    };
    set({ settings: next });
    await settingsRepository.updateBlockedApps(next);

    if (get().runtimeStatus === 'monitoring' && next.enabled && next.blockDuringFocus) {
      const res = await blockerBridge.activateBlocker(
        Array.from(uniqueSelected),
        next.allowEmergencyExit,
      );
      set({ runtimeStatus: res.runtimeStatus, statusMessage: res.message });
    }
  },

  handleEmergencyUnblockedFromNative: async () => {
    const next: BlockedAppSettings = { ...get().settings, blockDuringFocus: false };
    set({
      settings: next,
      runtimeStatus: 'paused',
      statusMessage: 'Emergency exit used — app blocking paused for this session.',
      demoBlockedAppModal: null,
    });
    await settingsRepository.updateBlockedApps(next);
  },

  requestPermission: async (kind) => {
    const status = await blockerBridge.requestPermission(kind);
    const permissions = await blockerBridge.getPermissions();
    set({ permissions });
    return status;
  },

  cyclePermissionDemoState: async (kind) => {
    const currentStatus = get().permissions[kind];
    const nextStatus = cycleSimulatedPermissionStatus(currentStatus);
    const permissions = await blockerBridge.setSimulatedPermission(kind, nextStatus);
    set({ permissions });
  },

  syncWithSession: async (sessionStatus) => {
    const { settings } = get();
    const activePackages = settings.selectedApps
      .filter((app) => app.selected)
      .map((app) => app.packageName);

    if (
      sessionStatus === 'active' &&
      settings.enabled &&
      settings.blockDuringFocus &&
      activePackages.length > 0
    ) {
      const res = await blockerBridge.activateBlocker(activePackages, settings.allowEmergencyExit);
      set({ runtimeStatus: res.runtimeStatus, statusMessage: res.message });
      return;
    }

    if (sessionStatus === 'paused' || sessionStatus === 'checkpoint') {
      const runtimeStatus = await blockerBridge.pauseBlocker();
      set({
        runtimeStatus,
        statusMessage: 'App blocking paused while focus timer is paused.',
      });
      return;
    }

    const runtimeStatus = await blockerBridge.deactivateBlocker();
    set({ runtimeStatus, statusMessage: 'Restriction inactive.' });
  },

  presentRealBlockedAppShield: (packageName, appName) => {
    const matched =
      get().settings.selectedApps.find((a) => a.packageName === packageName) ??
      get().installedApps.find((a) => a.packageName === packageName);
    const resolvedName =
      matched?.displayName ||
      (appName && appName !== packageName ? appName : '') ||
      packageName;
    set({
      demoBlockedAppModal: {
        visible: true,
        appName: resolvedName,
        packageName,
        reason: `Blocked by ProcrastiStop during your active focus session.`,
      },
    });
  },

  triggerSimulatedBlockedApp: async (packageName, displayName) => {
    const selected = get().settings.selectedApps.filter((a) => a.selected);
    const target = selected[0] ?? {
      packageName: packageName ?? 'com.instagram.android',
      displayName: displayName ?? 'Instagram',
    };
    const pkg = packageName ?? target.packageName;
    const name = displayName ?? target.displayName;

    const result = await blockerBridge.simulateAppLaunchAttempt(pkg, name);
    set({
      demoBlockedAppModal: {
        visible: true,
        appName: name,
        packageName: pkg,
        reason: result.reason,
      },
    });
    return result.blocked;
  },

  dismissBlockedAppModal: () => set({ demoBlockedAppModal: null }),
}));
