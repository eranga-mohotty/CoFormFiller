/**
 * AI Prompt Sanitizer & PII Filtering Policy
 * Strips empty template placeholders and withholds PII-marked fields from external/cloud AI.
 */

import {
  isCustomFieldPii,
  isProfileFieldPii,
  isRepeatableItemPii,
  resolveProfileLayoutMode
} from '../../services/storage/pii-policy.js';
import type {
  CompanyProfile,
  CustomField,
  IdentityDocument,
  PreviousAddress,
  Profile,
  ProfileLayoutMode,
  ProfilePiiKey
} from '../../types/domain.js';
import type { AiRequestOptions } from '../../types/engine.js';

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

export function isLoopbackUrl(urlStr: string): boolean {
  if (!urlStr.trim()) return false;
  try {
    return LOOPBACK_HOSTS.has(new URL(urlStr.trim()).hostname.toLowerCase());
  } catch (_e) {
    return false;
  }
}

export function isLocalAiEndpoint(settings: AiRequestOptions = {}): boolean {
  const provider = settings.aiProvider || 'gemini';
  let urlStr = '';
  if (provider === 'openai-compatible' || provider === 'openai' || provider === 'ollama') {
    urlStr = settings.openaiBaseUrl || 'http://localhost:11434/api/chat';
  } else if (provider === 'custom') {
    urlStr = settings.customEndpointUrl || '';
  } else {
    return false;
  }
  return isLoopbackUrl(urlStr);
}

function hasNonEmptyValue(val: unknown): boolean {
  if (val === undefined || val === null) return false;
  if (typeof val === 'string') return val.trim() !== '';
  if (Array.isArray(val)) return val.length > 0;
  return true;
}

function stripEmptyObjectValues(obj: Record<string, unknown>): Record<string, unknown> {
  const cleaned: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v === undefined || v === null || v === '') continue;
    if (Array.isArray(v) && v.length === 0) continue;
    cleaned[k] = v;
  }
  return cleaned;
}

function stripTopLevelPii(
  clone: Record<string, unknown>,
  profile: Profile,
  withholdPii: boolean
): number {
  let withheld = 0;
  const topKeys: readonly ProfilePiiKey[] = [
    'title', 'firstName', 'middleName', 'lastName', 'contactName',
    'businessName', 'tradingName', 'website', 'dateOfBirth', 'gender',
    'email', 'phone', 'mobile', 'residedSince'
  ];
  for (const k of topKeys) {
    if (hasNonEmptyValue(clone[k]) && withholdPii && isProfileFieldPii(profile, k)) {
      delete clone[k];
      withheld++;
    }
  }
  return withheld;
}

function stripAddressAndBirthPii(
  clone: Record<string, unknown>,
  profile: Profile,
  withholdPii: boolean
): number {
  let withheld = 0;
  if (clone.address && typeof clone.address === 'object') {
    const addr = clone.address as Record<string, unknown>;
    for (const k of ['street', 'city', 'state', 'postalCode', 'country'] as const) {
      if (hasNonEmptyValue(addr[k]) && withholdPii && isProfileFieldPii(profile, k)) {
        delete addr[k];
        withheld++;
      }
    }
    clone.address = stripEmptyObjectValues(addr);
    if (Object.keys(clone.address as Record<string, unknown>).length === 0) delete clone.address;
  }

  if (clone.birthDetails && typeof clone.birthDetails === 'object') {
    const bd = clone.birthDetails as Record<string, unknown>;
    const map: ReadonlyArray<[string, ProfilePiiKey]> = [['city', 'birthCity'], ['state', 'birthState'], ['country', 'birthCountry']];
    for (const [prop, piiKey] of map) {
      if (hasNonEmptyValue(bd[prop]) && withholdPii && isProfileFieldPii(profile, piiKey)) {
        delete bd[prop];
        withheld++;
      }
    }
    clone.birthDetails = stripEmptyObjectValues(bd);
    if (Object.keys(clone.birthDetails as Record<string, unknown>).length === 0) delete clone.birthDetails;
  }
  return withheld;
}

function filterCustomFields(
  clone: Record<string, unknown>,
  profile: Profile,
  withholdPii: boolean
): number {
  if (!Array.isArray(clone.customFields)) return 0;
  let withheld = 0;
  const kept: Array<{ key: string; value: unknown; category?: string }> = [];
  for (const cf of clone.customFields as CustomField[]) {
    if (!cf?.key?.trim() || !hasNonEmptyValue(cf.value)) continue;
    if (withholdPii && isCustomFieldPii(profile, cf)) { withheld++; continue; }
    kept.push({ key: cf.key, value: cf.value, ...(cf.category ? { category: cf.category } : {}) });
  }
  if (kept.length > 0) clone.customFields = kept;
  else delete clone.customFields;
  return withheld;
}

function filterRepeatableSections(
  clone: Record<string, unknown>,
  profile: Profile,
  withholdPii: boolean
): number {
  let withheld = 0;
  if (Array.isArray(clone.previousAddresses)) {
    const kept: Array<Record<string, unknown>> = [];
    for (const addr of clone.previousAddresses as PreviousAddress[]) {
      const cleaned = stripEmptyObjectValues({ ...addr, isPii: undefined });
      if (Object.keys(cleaned).length === 0) continue;
      if (withholdPii && isRepeatableItemPii(profile, 'previousAddresses', addr)) { withheld++; continue; }
      kept.push(cleaned);
    }
    if (kept.length > 0) clone.previousAddresses = kept;
    else delete clone.previousAddresses;
  }
  if (Array.isArray(clone.identityDocuments)) {
    const kept: Array<Record<string, unknown>> = [];
    for (const doc of clone.identityDocuments as IdentityDocument[]) {
      if (!doc.docNumber?.trim() && !doc.issuingAuthority?.trim() && !doc.expiryDate?.trim() && !doc.referenceNumber?.trim()) continue;
      if (withholdPii && isRepeatableItemPii(profile, 'identityDocuments', doc)) { withheld++; continue; }
      kept.push(stripEmptyObjectValues({ ...doc, isPii: undefined }));
    }
    if (kept.length > 0) clone.identityDocuments = kept;
    else delete clone.identityDocuments;
  }
  return withheld;
}

function filterCollectionsAndSections(
  clone: Record<string, unknown>,
  profile: Profile,
  layoutMode: ProfileLayoutMode,
  withholdPii: boolean
): number {
  const withheld = filterCustomFields(clone, profile, withholdPii) +
    filterRepeatableSections(clone, profile, withholdPii);
  if (layoutMode !== 'business') {
    if (!clone.businessName) delete clone.businessName;
    if (!clone.tradingName) delete clone.tradingName;
    if (!clone.openingHours || Object.keys(clone.openingHours as Record<string, unknown>).length === 0) delete clone.openingHours;
  }
  return withheld;
}

export function sanitizeProfileForAiPrompt(
  profileOrData: Profile | CompanyProfile | Record<string, unknown>,
  settings: AiRequestOptions = {}
): { sanitizedData: Record<string, unknown>; withheldPiiCount: number; isLocalEndpoint: boolean } {
  const isFullProfile = 'data' in profileOrData && profileOrData.data && typeof profileOrData.data === 'object';
  const profileObj: Profile = isFullProfile
    ? (profileOrData as Profile)
    : { id: 'anon', name: 'Profile', createdAt: 0, updatedAt: 0, data: profileOrData as CompanyProfile };
  const layoutMode = resolveProfileLayoutMode(profileObj);
  const isLocalEndpoint = isLocalAiEndpoint(settings);
  const withholdPii = !isLocalEndpoint && !settings.allowPiiToCloudAi;

  const clone = JSON.parse(JSON.stringify(profileObj.data || {})) as Record<string, unknown>;
  delete clone.piiSettings;

  let withheldPiiCount = 0;
  withheldPiiCount += stripTopLevelPii(clone, profileObj, withholdPii);
  withheldPiiCount += stripAddressAndBirthPii(clone, profileObj, withholdPii);
  withheldPiiCount += filterCollectionsAndSections(clone, profileObj, layoutMode, withholdPii);

  if (withholdPii && isProfileFieldPii(profileObj, 'descriptions') && clone.descriptions) {
    delete clone.descriptions;
    withheldPiiCount++;
  }
  if (withholdPii && isProfileFieldPii(profileObj, 'faqs') && Array.isArray(clone.faqs) && clone.faqs.length > 0) {
    delete clone.faqs;
    withheldPiiCount++;
  }

  return { sanitizedData: stripEmptyObjectValues(clone), withheldPiiCount, isLocalEndpoint };
}
