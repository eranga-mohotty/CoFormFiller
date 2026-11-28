/**
 * Form Capture Mapping, Conflict Detection & Profile Persistence
 */

import { isCustomFieldPii, isProfileFieldPii, resolveProfileLayoutMode } from './pii-policy.js';
import type {
  CompanyProfile,
  CustomField,
  Profile,
  ProfilePiiKey
} from '../../types/domain.js';
import type {
  CapturedConflictPreview,
  CapturedFormItem,
  CaptureSaveItemInput
} from '../../types/capture.js';

const TOP_LEVEL_FIELDS = new Set<string>([
  'title', 'firstName', 'middleName', 'lastName', 'contactName',
  'dateOfBirth', 'gender', 'email', 'phone', 'mobile', 'website',
  'businessName', 'tradingName', 'residedSince'
]);
const ADDRESS_FIELDS = new Set<string>(['street', 'city', 'state', 'postalCode', 'country']);
const PII_KEY_SET = new Set<string>([
  'title', 'firstName', 'middleName', 'lastName', 'contactName',
  'businessName', 'tradingName', 'website', 'dateOfBirth', 'gender',
  'email', 'phone', 'mobile', 'street', 'city', 'state', 'postalCode',
  'country', 'residedSince', 'birthCity', 'birthState', 'birthCountry'
]);

function getStructuredValue(data: CompanyProfile, targetField?: string): string {
  if (!targetField) return '';
  if (TOP_LEVEL_FIELDS.has(targetField)) {
    const val = data[targetField];
    return typeof val === 'string' ? val.trim() : '';
  }
  if (ADDRESS_FIELDS.has(targetField)) {
    const addr = data.address as unknown as Record<string, unknown> | undefined;
    const val = addr?.[targetField];
    return typeof val === 'string' ? val.trim() : '';
  }
  if (targetField === 'birthCountry') return (data.birthDetails?.country || '').trim();
  if (targetField === 'birthState') return (data.birthDetails?.state || '').trim();
  if (targetField === 'birthCity') return (data.birthDetails?.city || '').trim();
  return '';
}

function setStructuredValue(data: CompanyProfile, targetField: string, value: string): boolean {
  if (TOP_LEVEL_FIELDS.has(targetField)) {
    (data as Record<string, unknown>)[targetField] = value;
    return true;
  }
  if (ADDRESS_FIELDS.has(targetField)) {
    if (!data.address) data.address = { street: '', city: '', state: '', postalCode: '', country: '' };
    (data.address as unknown as Record<string, unknown>)[targetField] = value;
    return true;
  }
  if (targetField.startsWith('birth')) {
    if (!data.birthDetails) data.birthDetails = {};
    if (targetField === 'birthCountry') data.birthDetails.country = value;
    else if (targetField === 'birthState') data.birthDetails.state = value;
    else if (targetField === 'birthCity') data.birthDetails.city = value;
    else return false;
    return true;
  }
  return false;
}

function normalizeCompareValue(key: string, value: string, targetField?: string): string {
  const trimmed = value.trim();
  const isEmail = targetField === 'email' || /^e[-_ ]?mail(\s*address)?$/i.test(key.trim());
  return isEmail ? trimmed.toLowerCase() : trimmed;
}

function findCustomFieldMatch(data: CompanyProfile, key: string): CustomField | undefined {
  const list = Array.isArray(data.customFields) ? data.customFields : [];
  const normKey = key.trim().toLowerCase();
  return list.find((cf) => cf && typeof cf.key === 'string' && cf.key.trim().toLowerCase() === normKey);
}

function findExistingValue(data: CompanyProfile, key: string, targetField?: string): string {
  const structured = getStructuredValue(data, targetField);
  if (structured) return structured;
  const match = findCustomFieldMatch(data, key);
  return match && typeof match.value === 'string' ? match.value.trim() : '';
}

function resolveDefaultItemPii(profile: Profile, item: CapturedFormItem): boolean {
  if (item.targetField) {
    if (PII_KEY_SET.has(item.targetField)) {
      return isProfileFieldPii(profile, item.targetField as ProfilePiiKey);
    }
    return false;
  }
  const existingCf = findCustomFieldMatch(profile.data, item.key);
  if (existingCf) return isCustomFieldPii(profile, existingCf);
  return resolveProfileLayoutMode(profile) === 'personal' ? item.defaultPii : false;
}

function getCurrentStoredPii(profile: Profile, item: CaptureSaveItemInput): boolean {
  if (item.targetField) {
    return PII_KEY_SET.has(item.targetField)
      ? isProfileFieldPii(profile, item.targetField as ProfilePiiKey)
      : false;
  }
  const existingCf = findCustomFieldMatch(profile.data, item.key);
  return existingCf ? isCustomFieldPii(profile, existingCf) : resolveProfileLayoutMode(profile) === 'personal';
}

export function computeCapturePreview(
  profile: Profile | null,
  items: readonly CapturedFormItem[]
): CapturedConflictPreview[] {
  return items.map((item) => {
    const existingValue = profile ? findExistingValue(profile.data, item.key, item.targetField) : '';
    const normNew = normalizeCompareValue(item.key, item.value, item.targetField);
    const normExisting = normalizeCompareValue(item.key, existingValue, item.targetField);
    const hasConflict = Boolean(existingValue.trim()) && normExisting !== normNew;
    return {
      uid: item.uid, key: item.key, newValue: item.value,
      existingValue: existingValue || undefined, hasConflict,
      targetField: item.targetField, isDocumentId: item.isDocumentId,
      defaultPii: profile ? resolveDefaultItemPii(profile, item) : item.defaultPii,
      controlKind: item.controlKind
    };
  });
}

function upsertCustomField(
  customFields: CustomField[],
  item: CaptureSaveItemInput,
  defaultPii: boolean
): void {
  const trimmedKey = item.key.trim();
  const trimmedVal = item.value.trim();
  const idx = customFields.findIndex((cf) => cf.key.trim().toLowerCase() === trimmedKey.toLowerCase());

  if (idx !== -1 && customFields[idx]) {
    const existing = customFields[idx]!;
    const isPii = typeof item.isPii === 'boolean' ? item.isPii : (typeof existing.isPii === 'boolean' ? existing.isPii : defaultPii);
    customFields[idx] = { ...existing, value: trimmedVal, isPii, updatedAt: Date.now() };
  } else {
    const isPii = typeof item.isPii === 'boolean' ? item.isPii : defaultPii;
    customFields.push({
      key: trimmedKey, value: trimmedVal,
      category: item.controlKind === 'checkbox' ? 'general' : 'learned',
      isPii, createdAt: Date.now()
    });
  }
}

function saveSingleItem(updated: Profile, item: CaptureSaveItemInput, defaultPii: boolean): void {
  const trimmedVal = item.value.trim();
  if (item.targetField && setStructuredValue(updated.data, item.targetField, trimmedVal)) {
    if (typeof item.isPii === 'boolean' && PII_KEY_SET.has(item.targetField)) {
      if (!updated.data.piiSettings) updated.data.piiSettings = {};
      updated.data.piiSettings[item.targetField as ProfilePiiKey] = item.isPii;
    }
    return;
  }
  if (!Array.isArray(updated.data.customFields)) updated.data.customFields = [];
  upsertCustomField(updated.data.customFields, item, defaultPii);
}

export function applyCapturedItemsToProfile(
  profile: Profile,
  items: readonly CaptureSaveItemInput[],
  options: { allowDocumentIds: boolean }
): { updatedProfile: Profile; savedCount: number; skippedConflictCount: number; blockedDocumentIdCount: number } {
  const updated = JSON.parse(JSON.stringify(profile)) as Profile;
  if (!updated.data) updated.data = {} as CompanyProfile;
  const defaultPii = resolveProfileLayoutMode(updated) === 'personal';

  let savedCount = 0;
  let skippedConflictCount = 0;
  let blockedDocumentIdCount = 0;

  for (const item of items) {
    if (!item.key.trim()) continue;
    if (item.isDocumentId && !options.allowDocumentIds) { blockedDocumentIdCount++; continue; }

    const existing = findExistingValue(updated.data, item.key, item.targetField);
    const sameNorm = Boolean(existing) &&
      normalizeCompareValue(item.key, existing, item.targetField) === normalizeCompareValue(item.key, item.value, item.targetField);
    if (sameNorm) {
      const piiChanged = typeof item.isPii === 'boolean' && item.isPii !== getCurrentStoredPii(updated, item);
      if (!piiChanged) continue;
    } else if (existing && !item.overwrite) {
      skippedConflictCount++;
      continue;
    } else if (!existing && !item.overwrite && item.controlKind === 'checkbox' && item.value.trim().toLowerCase() === 'false') {
      continue;
    }
    saveSingleItem(updated, item, defaultPii);
    savedCount++;
  }

  updated.updatedAt = Date.now();
  return { updatedProfile: updated, savedCount, skippedConflictCount, blockedDocumentIdCount };
}
