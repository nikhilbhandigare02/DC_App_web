/**
 * One place that records every error the DC web app hits — a network error, an API error, a failed upload, an
 * uncaught exception or any other error — into the `tbl_dc_app_error_log` table through `api/AppErrorLog/Save`.
 * Mirrors the mobile app's `AppErrorLogger` (lib/utils/app_error_logger.dart).
 *
 * Errors go to a small queue in localStorage first and are sent in batches whenever the browser is online and the
 * user is logged in, so nothing is lost when the error IS the network (or the session) being unavailable. Logging
 * never throws and never blocks the user. Request bodies, passwords and tokens are never logged.
 */

import type { AxiosError } from 'axios';
import { getToken, getUserData } from './storage';
import { flattenProfileEnvelope } from '../api/profileApi';

/** The endpoint the queue is sent to. Errors from it are never logged again (that would loop). */
export const ERROR_LOG_ENDPOINT = 'api/AppErrorLog/Save';

const QUEUE_KEY = 'app_error_log_queue';
const MAX_QUEUE = 200;
const BATCH_SIZE = 25;

interface ErrorLogEntry {
  Source: 'Web';
  ErrorType: 'Network' | 'Api' | 'Upload' | 'Unhandled' | 'App';
  ProcessName?: string | null;
  ActionName?: string | null;
  Endpoint?: string | null;
  HttpStatus?: number | null;
  ErrorMessage?: string | null;
  ErrorDetail?: string | null;
  ScreenName?: string | null;
  CaseId?: number | null;
  AppointmentId?: number | null;
  ProviderNumber?: string | null;
  EmpanelmentMastId?: number | null;
  AppVersion?: string | null;
  Platform?: string | null;
  DeviceName?: string | null;
  NetworkStatus?: string | null;
  OccurredAt: string;
}

export interface AppErrorInput {
  type: ErrorLogEntry['ErrorType'];
  message: string;
  process?: string;
  action?: string;
  endpoint?: string;
  statusCode?: number;
  detail?: string;
  screen?: string;
  caseId?: number;
  appointmentId?: number;
}

let flushing = false;
let lastKey: string | null = null;
let lastAt = 0;
let started = false;

function cut(text: string | undefined | null, max: number): string | null {
  if (!text) return null;
  return text.length <= max ? text : text.slice(0, max);
}

function readQueue(): ErrorLogEntry[] {
  try {
    const raw = localStorage.getItem(QUEUE_KEY);
    const parsed = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(parsed) ? (parsed as ErrorLogEntry[]) : [];
  } catch {
    return [];
  }
}

function writeQueue(queue: ErrorLogEntry[]): void {
  try {
    localStorage.setItem(QUEUE_KEY, JSON.stringify(queue));
  } catch {
    // storage full / blocked: drop silently
  }
}

/** Provider number / empanelment id of the logged-in user, when known. */
function userContext(): { provider: string | null; empanelmentMastId: number | null } {
  try {
    const cached = getUserData();
    if (!cached) return { provider: null, empanelmentMastId: null };
    const row = flattenProfileEnvelope(cached as unknown as Record<string, unknown>);
    const provider = row.ProviderNumber ?? row.providerNumber;
    const emp = row.EmpanelmentMastId ?? row.empanelmentMastId;
    const empNumber = emp == null ? NaN : Number(emp);
    return {
      provider: provider == null ? null : String(provider),
      empanelmentMastId: Number.isFinite(empNumber) ? empNumber : null,
    };
  } catch {
    return { provider: null, empanelmentMastId: null };
  }
}

function networkStatus(): string {
  if (typeof navigator === 'undefined') return 'unknown';
  if (!navigator.onLine) return 'none';
  const connection = (navigator as Navigator & { connection?: { effectiveType?: string } }).connection;
  return connection?.effectiveType ? `online (${connection.effectiveType})` : 'online';
}

/** Writes one error to the queue and tries to send it. Never throws. */
export function logAppError(input: AppErrorInput): void {
  try {
    // The same error repeating in a burst is logged once.
    const key = `${input.type}|${input.endpoint}|${input.statusCode}|${input.message}`;
    const now = Date.now();
    if (lastKey === key && now - lastAt < 5000) return;
    lastKey = key;
    lastAt = now;

    const user = userContext();
    const entry: ErrorLogEntry = {
      Source: 'Web',
      ErrorType: input.type,
      ProcessName: input.process ?? null,
      ActionName: input.action ?? null,
      Endpoint: input.endpoint ?? null,
      HttpStatus: input.statusCode ?? null,
      ErrorMessage: cut(input.message, 1000),
      ErrorDetail: cut(input.detail, 8000),
      ScreenName: input.screen ?? (typeof location !== 'undefined' ? location.pathname : null),
      CaseId: input.caseId ?? null,
      AppointmentId: input.appointmentId ?? null,
      ProviderNumber: user.provider,
      EmpanelmentMastId: user.empanelmentMastId,
      AppVersion: String(import.meta.env.VITE_APP_VERSION ?? 'web'),
      Platform: 'Web',
      DeviceName: typeof navigator !== 'undefined' ? cut(navigator.userAgent, 150) : null,
      NetworkStatus: networkStatus(),
      OccurredAt: new Date(now).toISOString(),
    };

    const queue = readQueue();
    queue.push(entry);
    while (queue.length > MAX_QUEUE) queue.shift(); // keep the newest
    writeQueue(queue);
    void flushErrorLog();
  } catch {
    // Logging must never get in the way of the app.
  }
}

/** A failed API call (network, timeout, HTTP error or upload) — called from the API client. */
export function logAxiosError(error: AxiosError, message: string): void {
  try {
    const url = error.config?.url ?? '';
    if (url.includes(ERROR_LOG_ENDPOINT)) return;

    const data = error.config?.data as unknown;
    const isForm = typeof FormData !== 'undefined' && data instanceof FormData;
    const isUpload = isForm || url.toLowerCase().includes('upload');
    const isNetwork = !error.response || error.code === 'ECONNABORTED' || error.code === 'ERR_NETWORK';

    let caseId: number | undefined;
    let appointmentId: number | undefined;
    if (isForm) {
      const c = Number((data as FormData).get('CaseId'));
      const a = Number((data as FormData).get('AppointmentId'));
      if (Number.isFinite(c) && c > 0) caseId = c;
      if (Number.isFinite(a) && a > 0) appointmentId = a;
    }

    const parts = url.split('/').filter(Boolean);
    const apiIndex = parts.findIndex((p) => p.toLowerCase() === 'api');
    const after = apiIndex >= 0 ? parts.slice(apiIndex + 1) : parts;

    logAppError({
      type: isUpload ? 'Upload' : isNetwork ? 'Network' : 'Api',
      message,
      process: after[0],
      action: after[1],
      endpoint: url,
      statusCode: error.response?.status,
      detail: `${error.code ?? ''} ${error.message ?? ''}`.trim(),
      caseId,
      appointmentId,
    });
  } catch {
    // ignore
  }
}

/** Sends the queued errors (needs the network and a logged-in session); what cannot be sent stays queued. */
export async function flushErrorLog(): Promise<void> {
  if (flushing) return;
  flushing = true;
  try {
    if (!getToken()) return;
    if (typeof navigator !== 'undefined' && !navigator.onLine) return;

    // Imported here (not at the top) because the API client itself reports its errors to this module.
    const { apiPostEncryptedSession } = await import('./apiClient');

    for (;;) {
      const queue = readQueue();
      if (queue.length === 0) break;
      const batch = queue.slice(0, BATCH_SIZE);
      try {
        await apiPostEncryptedSession(ERROR_LOG_ENDPOINT, { Logs: batch });
      } catch {
        break; // keep them queued
      }
      // Re-read: new errors may have been queued while sending.
      const fresh = readQueue();
      writeQueue(fresh.slice(Math.min(batch.length, fresh.length)));
    }
  } catch {
    // ignore
  } finally {
    flushing = false;
  }
}

/** Catches every uncaught error / rejected promise, and sends the queue when the connection comes back. Call once. */
export function startErrorLogging(): void {
  if (started || typeof window === 'undefined') return;
  started = true;

  window.addEventListener('error', (event) => {
    logAppError({
      type: 'Unhandled',
      message: event.message || 'Uncaught error',
      action: 'window.onerror',
      detail: [event.filename && `${event.filename}:${event.lineno}:${event.colno}`, event.error?.stack]
        .filter(Boolean)
        .join('\n'),
    });
  });
  window.addEventListener('unhandledrejection', (event) => {
    const reason = event.reason as { message?: string; stack?: string } | string | undefined;
    const message = typeof reason === 'string' ? reason : (reason?.message ?? 'Unhandled promise rejection');
    logAppError({
      type: 'Unhandled',
      message,
      action: 'unhandledrejection',
      detail: typeof reason === 'object' ? reason?.stack : undefined,
    });
  });
  window.addEventListener('online', () => void flushErrorLog());
  void flushErrorLog();
}
