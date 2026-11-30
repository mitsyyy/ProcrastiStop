export type AppBlockerCategory =
  | 'social'
  | 'video'
  | 'games'
  | 'browsers'
  | 'shopping'
  | 'messaging'
  | 'productivity'
  | 'other';

export interface InstalledAppInfo {
  packageName: string;
  displayName: string;
  category: AppBlockerCategory;
  iconUri?: string;
}

export interface BlockedAppItem {
  packageName: string;
  displayName: string;
  selected: boolean;
  category?: AppBlockerCategory;
  iconUri?: string;
}

export interface BlockedAppSettings {
  enabled: boolean;
  blockDuringFocus: boolean;
  selectedApps: BlockedAppItem[];
  allowEmergencyExit: boolean;
}

export type BlockerPermissionStatus = 'granted' | 'not_granted' | 'unavailable';

export type BlockerPermissionKind = 'usageAccess' | 'overlay';

export interface BlockerPermissionsState {
  usageAccess: BlockerPermissionStatus;
  overlay: BlockerPermissionStatus;
  usageAccessRestricted?: boolean;
}

export type BlockerRuntimeStatus = 'inactive' | 'monitoring' | 'paused' | 'unavailable';

export interface BlockerActivationResult {
  runtimeStatus: BlockerRuntimeStatus;
  isSimulated: boolean;
  message: string;
}

export interface BlockerBridge {
  isNativeModuleAvailable(): boolean;
  getPermissions(): Promise<BlockerPermissionsState>;
  requestPermission(kind: BlockerPermissionKind): Promise<BlockerPermissionStatus>;
  openAppInfoSettings(): Promise<boolean>;
  getInstalledApps(): Promise<InstalledAppInfo[]>;
  setSimulatedPermission(
    kind: BlockerPermissionKind,
    status: BlockerPermissionStatus,
  ): Promise<BlockerPermissionsState>;
  activateBlocker(packages: string[], allowEmergencyExit?: boolean): Promise<BlockerActivationResult>;
  pauseBlocker(): Promise<BlockerRuntimeStatus>;
  deactivateBlocker(): Promise<BlockerRuntimeStatus>;
  simulateAppLaunchAttempt(
    packageName: string,
    displayName: string,
  ): Promise<{ blocked: boolean; reason: string }>;
}
