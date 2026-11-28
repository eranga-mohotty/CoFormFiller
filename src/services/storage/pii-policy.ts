/**
 * Profile Layout Resolution & PII Default Policy
 * Pure helpers shared by storage, capture, options UI, and AI prompt filtering.
 */

import type {
  CustomField,
  Profile,
  ProfileLayoutMode,
  ProfilePiiKey
} from '../../types/domain.js';

const DEFAULT_PERSONAL_PII: Readonly<Record<ProfilePiiKey, boolean>> = {
  title: false,
  firstName: false,
  middleName: true,
  lastName: false,
  contactName: false,
  businessName: false,
  tradingName: false,
  website: false,
  dateOfBirth: true,
  gender: false,
  email: true,
  phone: true,
  mobile: true,
  street: true,
  city: true,
  state: false,
  postalCode: true,
  country: false,
  residedSince: true,
  birthCity: true,
  birthState: false,
  birthCountry: false,
  previousAddresses: true,
  identityDocuments: true,
  descriptions: false,
  faqs: false
};

export function resolveProfileLayoutMode(
  profile?: Pick<Profile, 'profileType' | 'templateId'> | null
): ProfileLayoutMode {
  if (profile?.profileType === 'personal' || profile?.profileType === 'blank' || profile?.profileType === 'business') {
    return profile.profileType;
  }
  const tpl = String(profile?.templateId || '');
  if (tpl.startsWith('personal')) return 'personal';
  if (tpl === 'blank') return 'blank';
  return 'business';
}

function getDefaultPiiSetting(layoutMode: ProfileLayoutMode, key: ProfilePiiKey): boolean {
  if (layoutMode !== 'personal') return false;
  return Boolean(DEFAULT_PERSONAL_PII[key]);
}

export function isProfileFieldPii(
  profile: Pick<Profile, 'profileType' | 'templateId' | 'data'> | null | undefined,
  key: ProfilePiiKey
): boolean {
  const layoutMode = resolveProfileLayoutMode(profile);
  const override = profile?.data?.piiSettings?.[key];
  if (typeof override === 'boolean') return override;
  return getDefaultPiiSetting(layoutMode, key);
}

export function isCustomFieldPii(
  profile: Pick<Profile, 'profileType' | 'templateId'> | null | undefined,
  cf: Pick<CustomField, 'isPii'>
): boolean {
  if (typeof cf.isPii === 'boolean') return cf.isPii;
  return resolveProfileLayoutMode(profile) === 'personal';
}

export function isRepeatableItemPii(
  profile: Pick<Profile, 'profileType' | 'templateId' | 'data'> | null | undefined,
  sectionKey: 'previousAddresses' | 'identityDocuments',
  item: { readonly isPii?: boolean }
): boolean {
  if (typeof item.isPii === 'boolean') return item.isPii;
  return isProfileFieldPii(profile, sectionKey);
}
