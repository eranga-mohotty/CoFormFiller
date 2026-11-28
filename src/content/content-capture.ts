/**
 * Content Script Capture Helper & Fill Toast Formatter
 */

import type { ExtensionStatusData, Profile } from '../types/index.js';
import type { CapturePageResponseData } from '../types/capture.js';
import type { ToastType } from './toast.js';

type CaptureModule = typeof import('../engine/field-capture.js');

export async function fetchActiveProfileSafe(): Promise<Profile | null> {
  try {
    const resp = (await chrome.runtime.sendMessage({
      action: 'GET_ACTIVE_PROFILE',
      type: 'SMARTFORM_GET_ACTIVE_PROFILE'
    })) as { success?: boolean; data?: Profile | null; profile?: Profile | null } | undefined;
    const resolved = resp?.data ?? resp?.profile;
    if (resolved) return resolved;
  } catch (_e) {
    // Fallback to direct local storage for non-encrypted / mock test environments
  }
  return new Promise((resolve) => {
    chrome.storage.local.get(['smartform_profiles', 'smartform_active_profile_id'], (res) => {
      const profiles = (res.smartform_profiles || []) as Profile[];
      const activeId = res.smartform_active_profile_id as string | undefined;
      resolve(profiles.find((p) => p.id === activeId) || profiles[0] || null);
    });
  });
}

export function formatFillSummaryToast(
  total: number,
  withheldPiiCount: number
): { message: string; type: ToastType; duration: number } {
  if (withheldPiiCount > 0) {
    const suffix = `${withheldPiiCount} PII field(s) withheld from Cloud AI — allow in AI Settings or use local Ollama`;
    if (total > 0) {
      return { message: `✨ SmartForm: Filled ${total} field(s) (${suffix})`, type: 'success', duration: 6000 };
    }
    return { message: `ℹ️ No non-PII matches (${suffix})`, type: 'info', duration: 6000 };
  }
  if (total > 0) {
    return { message: `✨ SmartForm: Filled ${total} field(s)!`, type: 'success', duration: 4000 };
  }
  return { message: 'ℹ️ AI found no matching profile information.', type: 'info', duration: 4000 };
}

export async function runPageCapture(
  allowDocumentIds: boolean
): Promise<CapturePageResponseData> {
  const captureMod = (await import(chrome.runtime.getURL('src/engine/field-capture.js'))) as CaptureModule;
  return captureMod.captureFilledFormFields(document, { allowDocumentIds });
}

export async function resolveAllowDocumentIdsForCapture(): Promise<boolean> {
  try {
    const status = (await chrome.runtime.sendMessage({
      action: 'GET_STATUS',
      type: 'SMARTFORM_GET_STATUS'
    })) as ExtensionStatusData | undefined;
    if (!status) return false;
    return !status.isEncrypted
      ? Boolean(status.settings?.allowDocumentIdsWithoutVault)
      : !status.isLocked;
  } catch (_e) {
    return false;
  }
}
