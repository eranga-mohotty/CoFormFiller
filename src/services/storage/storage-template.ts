/**
 * Data-Driven Profile Template Registry & Empty Profile Builders
 * Guarantees zero hardcoded PII / dummy personal data at creation time.
 */

import type {
  BusinessHours,
  CompanyProfile,
  CustomField,
  DailyHours,
  IdentityDocument,
  Profile,
  ProfileLayoutMode,
  ProfileTemplateId
} from '../../types/domain.js';

export interface ProfileTemplateMeta {
  readonly id: ProfileTemplateId;
  readonly name: string;
  readonly description: string;
  readonly icon: string;
  readonly layoutMode: ProfileLayoutMode;
  readonly defaultProfileName: string;
}

export const PROFILE_TEMPLATES: readonly ProfileTemplateMeta[] = [
  {
    id: 'business',
    name: 'Business Profile',
    description: 'Company identity, trading hours, services, descriptions, FAQs & attributes.',
    icon: '🏢',
    layoutMode: 'business',
    defaultProfileName: 'New Business Profile'
  },
  {
    id: 'personal-general',
    name: 'Personal Profile',
    description: 'Personal identity, contact info, residential address & identity documents.',
    icon: '👤',
    layoutMode: 'personal',
    defaultProfileName: 'Personal Profile'
  },
  {
    id: 'personal-au-police-check',
    name: 'Personal — AU Police Check',
    description: 'Pre-structured for Australian National Police Check forms (100-pt ID & history).',
    icon: '🪪',
    layoutMode: 'personal',
    defaultProfileName: 'AU Police Check Profile'
  },
  {
    id: 'blank',
    name: 'Blank / Custom Profile',
    description: 'Clean slate with custom key-value attributes and Q&As only.',
    icon: '📄',
    layoutMode: 'blank',
    defaultProfileName: 'Custom Profile'
  }
];

function getDefaultOpeningHours(): BusinessHours {
  const weekday: DailyHours = { open: '08:00', close: '17:00', closed: false };
  return {
    monday: { ...weekday },
    tuesday: { ...weekday },
    wednesday: { ...weekday },
    thursday: { ...weekday },
    friday: { ...weekday },
    saturday: { open: '09:00', close: '15:00', closed: false },
    sunday: { open: '09:00', close: '15:00', closed: true },
    alwaysOpen: false,
    notes: ''
  };
}

function createBaseEmptyData(includeOpeningHours: boolean): CompanyProfile {
  return {
    businessName: '',
    tradingName: '',
    contactName: '',
    firstName: '',
    lastName: '',
    email: '',
    phone: '',
    mobile: '',
    website: '',
    address: { street: '', city: '', state: '', postalCode: '', country: '' },
    services: [],
    openingHours: includeOpeningHours ? getDefaultOpeningHours() : ({} as BusinessHours),
    descriptions: { short: '', full: '', tagline: '' },
    faqs: [],
    customFields: []
  };
}

function createPersonalBaseData(): CompanyProfile {
  return {
    ...createBaseEmptyData(false),
    title: '',
    middleName: '',
    dateOfBirth: '',
    gender: '',
    residedSince: '',
    birthDetails: { country: '', state: '', city: '' },
    previousAddresses: [],
    identityDocuments: []
  };
}

function getAuPoliceCheckCustomFields(): CustomField[] {
  return [
    { key: 'Purpose of Check', value: '', category: 'compliance', isPii: false, placeholder: 'e.g. Employment, Volunteer, Licensing' },
    { key: 'Occupation / Role', value: '', category: 'general', isPii: false, placeholder: 'e.g. Registered Nurse, Software Engineer' },
    { key: 'Medicare Card Colour', value: '', category: 'compliance', isPii: true, placeholder: 'Green / Blue / Yellow' },
    { key: 'Citizenship / Residency Status', value: '', category: 'compliance', isPii: true, placeholder: 'e.g. Australian Citizen, Permanent Resident' },
    { key: 'Emergency Contact Name', value: '', category: 'contact', isPii: true, placeholder: 'Full name' },
    { key: 'Emergency Contact Phone', value: '', category: 'contact', isPii: true, placeholder: '04xx xxx xxx' }
  ];
}

function getAuPoliceCheckDocs(): IdentityDocument[] {
  return [
    { docType: "Driver's Licence", docNumber: '', issuingAuthority: '', expiryDate: '', referenceNumber: '', isPii: true },
    { docType: 'Australian Passport', docNumber: '', issuingAuthority: '', expiryDate: '', referenceNumber: '', isPii: true },
    { docType: 'Medicare Card', docNumber: '', issuingAuthority: '', expiryDate: '', referenceNumber: '', isPii: true }
  ];
}

function getProfileTemplateMeta(templateId?: string): ProfileTemplateMeta {
  return PROFILE_TEMPLATES.find((t) => t.id === templateId) || PROFILE_TEMPLATES[0]!;
}

function buildTemplateData(templateId: ProfileTemplateId): CompanyProfile {
  if (templateId === 'personal-general') {
    return createPersonalBaseData();
  }
  if (templateId === 'personal-au-police-check') {
    return {
      ...createPersonalBaseData(),
      identityDocuments: getAuPoliceCheckDocs(),
      customFields: getAuPoliceCheckCustomFields()
    };
  }
  if (templateId === 'blank') {
    return createBaseEmptyData(false);
  }
  return createBaseEmptyData(true);
}

export function generateEmptyProfileTemplate(
  name?: string,
  templateId: ProfileTemplateId = 'business'
): Profile {
  const meta = getProfileTemplateMeta(templateId);
  const now = Date.now();
  return {
    id: 'prof_' + now.toString(36),
    name: (name && name.trim()) ? name.trim() : meta.defaultProfileName,
    profileType: meta.layoutMode,
    templateId: meta.id,
    createdAt: now,
    updatedAt: now,
    data: buildTemplateData(meta.id)
  };
}
