/**
 * Background Message Handlers for Profile Creation & Form Capture
 */

import {
  applyCapturedItemsToProfile,
  computeCapturePreview,
  createProfile,
  getActiveProfile,
  getProfiles,
  getSettings,
  isVaultEncrypted,
  isVaultLocked,
  resolveProfileLayoutMode,
  updateProfile
} from '../services/storage.js';
import type { Profile, ProfileTemplateId } from '../types/domain.js';
import type {
  CapturedFormItem,
  CaptureSaveItemInput,
  PreviewCapturedFieldsResponseData,
  SaveCapturedFieldsResponseData
} from '../types/capture.js';
import type { CreateProfileResponseData, MessageResponse } from '../types/messages.js';

const profileWriteQueues = new Map<string, Promise<void>>();

async function runSerializedForProfile<T>(lockKey: string, task: () => Promise<T>): Promise<T> {
  const prev = profileWriteQueues.get(lockKey) ?? Promise.resolve();
  const next = prev.catch(() => undefined).then(task);
  const marker = next.then(() => undefined, () => undefined);
  profileWriteQueues.set(lockKey, marker);
  try {
    return await next;
  } finally {
    if (profileWriteQueues.get(lockKey) === marker) profileWriteQueues.delete(lockKey);
  }
}

async function resolveTargetProfile(targetProfileId?: string): Promise<Profile | null> {
  if (targetProfileId) {
    const profiles = await getProfiles();
    return profiles.find((p) => p.id === targetProfileId) ?? null;
  }
  return getActiveProfile();
}

export async function handleCreateProfile(
  message: Record<string, unknown>
): Promise<MessageResponse<CreateProfileResponseData>> {
  if (await isVaultLocked()) throw new Error('SmartForm AI Vault is locked. Please unlock first.');
  const payload = (message.payload as Record<string, unknown> | undefined) ?? message;
  const name = String(payload.name ?? '').trim();
  const templateId = String(payload.templateId ?? 'personal-general') as ProfileTemplateId;
  const created = await createProfile(name || 'New Profile', {}, { templateId });
  const profile = {
    id: created.id, name: created.name,
    profileType: resolveProfileLayoutMode(created), templateId: created.templateId
  };
  return { success: true, data: { profile }, profile } as MessageResponse<CreateProfileResponseData>;
}

export async function handlePreviewCapturedFields(
  message: Record<string, unknown>
): Promise<MessageResponse<PreviewCapturedFieldsResponseData>> {
  if (await isVaultLocked()) throw new Error('SmartForm AI Vault is locked. Please unlock to review captured fields.');
  const payload = (message.payload as Record<string, unknown> | undefined) ?? message;
  const targetProfileId = typeof payload.targetProfileId === 'string' ? payload.targetProfileId : undefined;
  const items = Array.isArray(payload.items) ? (payload.items as readonly CapturedFormItem[]) : [];

  const [targetProfile, settings, encrypted] = await Promise.all([
    resolveTargetProfile(targetProfileId), getSettings(), isVaultEncrypted()
  ]);
  const previews = computeCapturePreview(targetProfile, items);
  const data: PreviewCapturedFieldsResponseData = {
    previews, isVaultEncrypted: encrypted,
    allowDocumentIdsWithoutVault: Boolean(settings.allowDocumentIdsWithoutVault)
  };
  return { success: true, data, ...data } as MessageResponse<PreviewCapturedFieldsResponseData>;
}

export async function handleSaveCapturedFields(
  message: Record<string, unknown>
): Promise<MessageResponse<SaveCapturedFieldsResponseData>> {
  if (await isVaultLocked()) throw new Error('SmartForm AI Vault is locked. Please unlock before saving.');
  const payload = (message.payload as Record<string, unknown> | undefined) ?? message;
  const newProfileSpec = payload.newProfile as { name?: unknown; templateId?: unknown } | undefined;
  const targetProfileId = typeof payload.targetProfileId === 'string' ? payload.targetProfileId : undefined;
  const items = Array.isArray(payload.items) ? (payload.items as readonly CaptureSaveItemInput[]) : [];

  let resolvedId = targetProfileId;
  if (newProfileSpec && typeof newProfileSpec === 'object') {
    const newName = String(newProfileSpec.name ?? '').trim() || 'Captured Profile';
    const tplId = String(newProfileSpec.templateId ?? 'personal-general') as ProfileTemplateId;
    resolvedId = (await createProfile(newName, {}, { templateId: tplId })).id;
  } else if (!resolvedId) {
    resolvedId = (await getActiveProfile())?.id;
  }
  if (!resolvedId) throw new Error('No target profile found. Please create or select a profile.');

  return runSerializedForProfile(resolvedId, async () => {
    const targetProfile = await resolveTargetProfile(resolvedId);
    if (!targetProfile) throw new Error('No target profile found. Please create or select a profile.');
    const [settings, encrypted] = await Promise.all([getSettings(), isVaultEncrypted()]);
    const allowDocumentIds = encrypted || Boolean(settings.allowDocumentIdsWithoutVault);
    const applied = applyCapturedItemsToProfile(targetProfile, items, { allowDocumentIds });
    if (applied.savedCount > 0) await updateProfile(targetProfile.id, applied.updatedProfile);

    const resData: SaveCapturedFieldsResponseData = {
      profileId: targetProfile.id, profileName: targetProfile.name,
      profileType: resolveProfileLayoutMode(applied.updatedProfile),
      savedCount: applied.savedCount, skippedConflictCount: applied.skippedConflictCount,
      blockedDocumentIdCount: applied.blockedDocumentIdCount
    };
    return { success: true, data: resData, ...resData } as MessageResponse<SaveCapturedFieldsResponseData>;
  });
}
