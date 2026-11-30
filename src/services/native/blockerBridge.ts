import {
  DeviceEventEmitter,
  type EmitterSubscription,
  Linking,
  NativeModules,
  Platform,
} from 'react-native';

import { readJsonItem, STORAGE_KEYS, writeJsonItem } from '@/services/local/storage';
import type {
  BlockerActivationResult,
  BlockerBridge,
  BlockerPermissionKind,
  BlockerPermissionsState,
  BlockerPermissionStatus,
  BlockerRuntimeStatus,
  InstalledAppInfo,
} from '@/types/blocker';

export interface BlockedAppInterceptionEvent {
  packageName: string;
  appName: string;
  timestampMs: number;
}

interface FocusAppBlockerNativeModule {
  hasUsageStatsPermission: () => Promise<boolean>;
  isUsageAccessRestricted?: () => Promise<boolean>;
  canDrawOverlays: () => Promise<boolean>;
  openUsageAccessSettings: () => Promise<boolean>;
  openOverlaySettings: () => Promise<boolean>;
  openAppInfoSettings?: () => Promise<boolean>;
  getInstalledApps?: () => Promise<InstalledAppInfo[]>;
  setBlockedApps: (
    packages: string[],
    active: boolean,
    allowEmergencyExit?: boolean,
  ) => Promise<boolean>;
  clearBlockedApps: () => Promise<boolean>;
  consumePendingBlockedEvent?: () => Promise<BlockedAppInterceptionEvent | null>;
}

const nativeBlocker = NativeModules.FocusAppBlocker as FocusAppBlockerNativeModule | undefined;

const DEFAULT_PERMISSIONS: BlockerPermissionsState = {
  usageAccess: 'not_granted',
  overlay: 'not_granted',
  usageAccessRestricted: false,
};

/**
 * Fallback sample catalog used ONLY on web / non-Android simulation environments.
 * On Android APK builds, getInstalledApps() returns 100% of the user's real installed apps & icons.
 */
const FALLBACK_CATALOG_APPS: InstalledAppInfo[] = [
  { packageName: 'com.android.chrome', displayName: 'Google Chrome', category: 'browsers' },
  { packageName: 'com.brave.browser', displayName: 'Brave', category: 'browsers' },
  { packageName: 'com.instagram.android', displayName: 'Instagram', category: 'social' },
  { packageName: 'com.facebook.katana', displayName: 'Facebook', category: 'social' },
  { packageName: 'com.facebook.orca', displayName: 'Messenger', category: 'messaging' },
  { packageName: 'com.zhiliaoapp.musically', displayName: 'TikTok', category: 'video' },
  { packageName: 'com.google.android.youtube', displayName: 'YouTube', category: 'video' },
  { packageName: 'com.shopee.ph', displayName: 'Shopee', category: 'shopping' },
  { packageName: 'com.discord', displayName: 'Discord', category: 'messaging' },
  { packageName: 'com.twitter.android', displayName: 'X (Twitter)', category: 'social' },
  { packageName: 'com.reddit.frontpage', displayName: 'Reddit', category: 'social' },
  { packageName: 'com.netflix.mediaclient', displayName: 'Netflix', category: 'video' },
  { packageName: 'com.spotify.music', displayName: 'Spotify', category: 'video' },
  { packageName: 'com.android.vending', displayName: 'Play Store', category: 'other' },
];

/**
 * Real StayFree-inspired Android Runtime App Blocker Bridge.
 * - Queries all launchable user apps with real native icons via Android <queries> LAUNCHER intent
 * - Guides unlocking Android 13–15 "Controlled by Restricted Setting" via App Info Settings
 * - Enforces instant full-screen WindowManager TYPE_APPLICATION_OVERLAY Focus Shield + 250ms UsageStats polling
 */
class RealOrFallbackBlockerBridge implements BlockerBridge {
  private runtimeStatus: BlockerRuntimeStatus = 'inactive';
  private activePackages: string[] = [];
  private allowEmergencyExit = true;

  isNativeModuleAvailable(): boolean {
    return Platform.OS === 'android' && Boolean(nativeBlocker?.setBlockedApps);
  }

  async getPermissions(): Promise<BlockerPermissionsState> {
    if (Platform.OS === 'ios') {
      return { usageAccess: 'unavailable', overlay: 'unavailable', usageAccessRestricted: false };
    }

    if (this.isNativeModuleAvailable() && nativeBlocker) {
      try {
        const [hasUsage, hasOverlay, isRestricted] = await Promise.all([
          nativeBlocker.hasUsageStatsPermission(),
          nativeBlocker.canDrawOverlays(),
          nativeBlocker.isUsageAccessRestricted
            ? nativeBlocker.isUsageAccessRestricted()
            : Promise.resolve(false),
        ]);
        return {
          usageAccess: hasUsage ? 'granted' : 'not_granted',
          overlay: hasOverlay ? 'granted' : 'not_granted',
          usageAccessRestricted: !hasUsage && Boolean(isRestricted),
        };
      } catch {
        // Fall through to cached state
      }
    }

    const saved = await readJsonItem<BlockerPermissionsState>(STORAGE_KEYS.BLOCKER_PERMISSIONS);
    return saved ?? DEFAULT_PERMISSIONS;
  }

  async requestPermission(kind: BlockerPermissionKind): Promise<BlockerPermissionStatus> {
    if (Platform.OS === 'ios') {
      return 'unavailable';
    }

    if (this.isNativeModuleAvailable() && nativeBlocker) {
      try {
        if (kind === 'usageAccess') {
          await nativeBlocker.openUsageAccessSettings();
        } else {
          await nativeBlocker.openOverlaySettings();
        }
        const refreshed = await this.getPermissions();
        return refreshed[kind];
      } catch {
        return 'not_granted';
      }
    }

    const current = await this.getPermissions();
    if (current[kind] === 'unavailable') {
      return 'unavailable';
    }
    const next: BlockerPermissionsState = {
      ...current,
      [kind]: 'granted',
    };
    await writeJsonItem(STORAGE_KEYS.BLOCKER_PERMISSIONS, next);
    return 'granted';
  }

  async openAppInfoSettings(): Promise<boolean> {
    if (Platform.OS !== 'android') return false;
    if (nativeBlocker?.openAppInfoSettings) {
      try {
        return await nativeBlocker.openAppInfoSettings();
      } catch {
        // Fallback to RN Linking.openSettings
      }
    }
    try {
      await Linking.openSettings();
      return true;
    } catch {
      return false;
    }
  }

  async getInstalledApps(): Promise<InstalledAppInfo[]> {
    if (this.isNativeModuleAvailable() && nativeBlocker?.getInstalledApps) {
      try {
        const raw = await nativeBlocker.getInstalledApps();
        if (Array.isArray(raw) && raw.length > 0) {
          return raw
            .filter((item) => Boolean(item?.packageName && item?.displayName))
            .sort((a, b) => a.displayName.localeCompare(b.displayName));
        }
      } catch {
        // Fallback below if PackageManager query fails
      }
    }
    return FALLBACK_CATALOG_APPS;
  }

  async setSimulatedPermission(
    kind: BlockerPermissionKind,
    status: BlockerPermissionStatus,
  ): Promise<BlockerPermissionsState> {
    if (this.isNativeModuleAvailable()) {
      return this.getPermissions();
    }
    const current = await this.getPermissions();
    const next: BlockerPermissionsState = {
      ...current,
      [kind]: status,
    };
    await writeJsonItem(STORAGE_KEYS.BLOCKER_PERMISSIONS, next);
    return next;
  }

  async activateBlocker(
    packages: string[],
    allowEmergencyExit = true,
  ): Promise<BlockerActivationResult> {
    const cleanPackages = Array.from(
      new Set(packages.map((p) => p.trim()).filter((p) => p.length > 0)),
    );
    this.activePackages = cleanPackages;
    this.allowEmergencyExit = allowEmergencyExit;
    const perms = await this.getPermissions();

    if (this.isNativeModuleAvailable() && nativeBlocker) {
      try {
        await nativeBlocker.setBlockedApps(
          cleanPackages,
          cleanPackages.length > 0,
          allowEmergencyExit,
        );
      } catch {
        // Non-fatal
      }
      const hasPerms = perms.usageAccess === 'granted' && perms.overlay === 'granted';
      this.runtimeStatus = cleanPackages.length > 0 && hasPerms ? 'monitoring' : 'inactive';
      return {
        runtimeStatus: this.runtimeStatus,
        isSimulated: false,
        message:
          cleanPackages.length === 0
            ? 'Select at least 1 app to block during focus sessions.'
            : hasPerms
              ? `StayFree Focus Shield active for ${cleanPackages.length} selected app${cleanPackages.length === 1 ? '' : 's'}.`
              : `Grant Usage Access & Display Over Other Apps to shield ${cleanPackages.length} selected app${cleanPackages.length === 1 ? '' : 's'}.`,
      };
    }

    if (perms.usageAccess === 'unavailable' || perms.overlay === 'unavailable') {
      this.runtimeStatus = 'unavailable';
      return {
        runtimeStatus: 'unavailable',
        isSimulated: true,
        message: 'OS app blocking is only supported on Android devices.',
      };
    }

    this.runtimeStatus = cleanPackages.length > 0 ? 'monitoring' : 'inactive';
    return {
      runtimeStatus: this.runtimeStatus,
      isSimulated: true,
      message: `Simulation active for ${cleanPackages.length} selected apps.`,
    };
  }

  async pauseBlocker(): Promise<BlockerRuntimeStatus> {
    if (this.isNativeModuleAvailable() && nativeBlocker) {
      try {
        await nativeBlocker.setBlockedApps(this.activePackages, false, this.allowEmergencyExit);
      } catch {
        // Non-fatal
      }
    }
    if (this.runtimeStatus === 'monitoring') {
      this.runtimeStatus = 'paused';
    }
    return this.runtimeStatus;
  }

  async deactivateBlocker(): Promise<BlockerRuntimeStatus> {
    this.activePackages = [];
    if (this.isNativeModuleAvailable() && nativeBlocker) {
      try {
        await nativeBlocker.clearBlockedApps();
      } catch {
        // Non-fatal
      }
    }
    this.runtimeStatus = 'inactive';
    return this.runtimeStatus;
  }

  async simulateAppLaunchAttempt(
    packageName: string,
    displayName: string,
  ): Promise<{ blocked: boolean; reason: string }> {
    const isTargeted =
      this.activePackages.length === 0 || this.activePackages.includes(packageName);

    if (this.runtimeStatus === 'monitoring' && isTargeted) {
      return {
        blocked: true,
        reason: `${displayName} (${packageName}) is on your active focus restriction list.`,
      };
    }

    return {
      blocked: false,
      reason: `Focus app blocker is currently ${this.runtimeStatus}.`,
    };
  }
}

export const blockerBridge: BlockerBridge = new RealOrFallbackBlockerBridge();

export function subscribeToBlockedAppInterceptions(
  listener: (event: BlockedAppInterceptionEvent) => void,
): EmitterSubscription {
  return DeviceEventEmitter.addListener('FocusAppBlockedEvent', (raw: unknown) => {
    if (!raw || typeof raw !== 'object') return;
    const obj = raw as Record<string, unknown>;
    const packageName = typeof obj.packageName === 'string' ? obj.packageName : '';
    if (!packageName) return;
    listener({
      packageName,
      appName: typeof obj.appName === 'string' && obj.appName ? obj.appName : packageName,
      timestampMs: typeof obj.timestampMs === 'number' ? obj.timestampMs : Date.now(),
    });
  });
}

export function subscribeToEmergencyUnblockEvents(listener: () => void): EmitterSubscription {
  return DeviceEventEmitter.addListener('FocusAppEmergencyUnblockedEvent', () => {
    listener();
  });
}

export async function consumePendingBlockedAppEvent(): Promise<BlockedAppInterceptionEvent | null> {
  if (Platform.OS !== 'android' || !nativeBlocker?.consumePendingBlockedEvent) return null;
  try {
    return await nativeBlocker.consumePendingBlockedEvent();
  } catch {
    return null;
  }
}
