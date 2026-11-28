import {
  DeviceEventEmitter,
  type EmitterSubscription,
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
} from '@/types/blocker';

export interface BlockedAppInterceptionEvent {
  packageName: string;
  appName: string;
  timestampMs: number;
}

interface FocusAppBlockerNativeModule {
  hasUsageStatsPermission: () => Promise<boolean>;
  canDrawOverlays: () => Promise<boolean>;
  openUsageAccessSettings: () => Promise<boolean>;
  openOverlaySettings: () => Promise<boolean>;
  setBlockedApps: (packages: string[], active: boolean) => Promise<boolean>;
  clearBlockedApps: () => Promise<boolean>;
  consumePendingBlockedEvent?: () => Promise<BlockedAppInterceptionEvent | null>;
}

const nativeBlocker = NativeModules.FocusAppBlocker as FocusAppBlockerNativeModule | undefined;

const DEFAULT_PERMISSIONS: BlockerPermissionsState = {
  usageAccess: 'not_granted',
  overlay: 'not_granted',
};

/**
 * Real Play-Protect-safe Android Runtime App Blocker Bridge (with graceful non-Android fallback).
 * Uses Android UsageStatsManager (polled every 350ms in FocusSessionForegroundService) +
 * SYSTEM_ALERT_WINDOW to intercept user-selected distracting apps and route immediately back
 * to ProcrastiStop without requiring AccessibilityService permissions.
 */
class RealOrFallbackBlockerBridge implements BlockerBridge {
  private runtimeStatus: BlockerRuntimeStatus = 'inactive';
  private activePackages: string[] = [];

  isNativeModuleAvailable(): boolean {
    return Platform.OS === 'android' && Boolean(nativeBlocker?.setBlockedApps);
  }

  async getPermissions(): Promise<BlockerPermissionsState> {
    if (Platform.OS === 'ios') {
      return { usageAccess: 'unavailable', overlay: 'unavailable' };
    }

    if (this.isNativeModuleAvailable() && nativeBlocker) {
      try {
        const [hasUsage, hasOverlay] = await Promise.all([
          nativeBlocker.hasUsageStatsPermission(),
          nativeBlocker.canDrawOverlays(),
        ]);
        return {
          usageAccess: hasUsage ? 'granted' : 'not_granted',
          overlay: hasOverlay ? 'granted' : 'not_granted',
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

  async activateBlocker(packages: string[]): Promise<BlockerActivationResult> {
    const cleanPackages = Array.from(
      new Set(packages.map((p) => p.trim()).filter((p) => p.length > 0)),
    );
    this.activePackages = cleanPackages;
    const perms = await this.getPermissions();

    if (this.isNativeModuleAvailable() && nativeBlocker) {
      try {
        await nativeBlocker.setBlockedApps(cleanPackages, cleanPackages.length > 0);
      } catch {
        // Non-fatal
      }
      this.runtimeStatus = cleanPackages.length > 0 ? 'monitoring' : 'inactive';
      const hasPerms = perms.usageAccess === 'granted' && perms.overlay === 'granted';
      return {
        runtimeStatus: this.runtimeStatus,
        isSimulated: false,
        message: hasPerms
          ? `Real Android app blocking active for ${cleanPackages.length} selected app${cleanPackages.length === 1 ? '' : 's'}.`
          : `Grant Usage Access & Display Over Apps so ProcrastiStop can shield ${cleanPackages.length} selected app${cleanPackages.length === 1 ? '' : 's'}.`,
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

    this.runtimeStatus = 'monitoring';
    return {
      runtimeStatus: 'monitoring',
      isSimulated: true,
      message: `Simulation active for ${cleanPackages.length} selected apps.`,
    };
  }

  async pauseBlocker(): Promise<BlockerRuntimeStatus> {
    if (this.isNativeModuleAvailable() && nativeBlocker) {
      try {
        await nativeBlocker.setBlockedApps(this.activePackages, false);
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

export async function consumePendingBlockedAppEvent(): Promise<BlockedAppInterceptionEvent | null> {
  if (Platform.OS !== 'android' || !nativeBlocker?.consumePendingBlockedEvent) return null;
  try {
    return await nativeBlocker.consumePendingBlockedEvent();
  } catch {
    return null;
  }
}
