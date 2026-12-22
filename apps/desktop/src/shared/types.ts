// Plain data types shared by main, preload and renderer. Structured-clone safe only.
import type { MqError, ObjectNameFilter, ObjectRows, QueueManagerInfo, ConnectionParams } from '@mqx/mq-core';

export type { ConnectionParams, MqError, ObjectNameFilter, ObjectRows, QueueManagerInfo };

export type Result<T> = { ok: true; value: T } | { ok: false; error: MqError };

export type ObjectKind = keyof ObjectRows;

/** SET-002: 'system' follows the OS light/dark setting. */
export type ThemeSetting = 'system' | 'light' | 'dark';

export type ClientSource = 'bundled' | 'installed' | 'custom';

/** What the app found at startup (ARC-021 to ARC-024). Paths only, no secrets. */
export interface AppStatus {
  version: string;
  platform: string;
  remoteClient: { source: ClientSource; root: string; version?: string } | null;
  localInstallation: { root: string } | null;
}

/** An open queue manager document (spec 04). */
export interface QueueManagerDocument {
  connectionId: string;
  title: string;
  info: QueueManagerInfo;
  filter: ObjectNameFilter;
}

export interface ConnectRequest {
  params: ConnectionParams;
  filter: ObjectNameFilter;
}
