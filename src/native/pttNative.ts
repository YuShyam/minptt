import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';

export interface PttHttpGetOptions {
  url: string;
  headers?: Record<string, string>;
  timeoutMs?: number;
}

export interface PttHttpResponse {
  status: number;
  body: string;
  url: string;
}

export interface PttWsConnectOptions {
  url: string;
  origin: string;
}

export interface PttWsMessageEvent {
  dataBase64: string;
}

export interface PttWsCloseEvent {
  code: number;
  reason: string;
}

export interface PttWsErrorEvent {
  message: string;
}

export interface PttNativePluginInterface {
  httpGet(options: PttHttpGetOptions): Promise<PttHttpResponse>;
  wsConnect(options: PttWsConnectOptions): Promise<void>;
  wsSend(options: { dataBase64: string }): Promise<void>;
  wsClose(): Promise<void>;
  addListener(eventName: 'wsOpen', listenerFunc: () => void): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'wsMessage',
    listenerFunc: (event: PttWsMessageEvent) => void,
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'wsClose',
    listenerFunc: (event: PttWsCloseEvent) => void,
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'wsError',
    listenerFunc: (event: PttWsErrorEvent) => void,
  ): Promise<PluginListenerHandle>;
  removeAllListeners(): Promise<void>;
}

export const PttNative = registerPlugin<PttNativePluginInterface>('PttNative');

export function isNativeApp(): boolean {
  return Capacitor.isNativePlatform();
}

export function getNativePlatform(): 'ios' | 'android' | 'web' {
  const p = Capacitor.getPlatform();
  if (p === 'ios' || p === 'android') return p;
  return 'web';
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

export function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}
