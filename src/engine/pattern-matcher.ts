/**
 * Tier 1: Fast Heuristic Pattern Matcher
 * Zero-token, instant regex matching for standard fields.
 */

import type { CompanyProfile } from '../types/domain.js';
import type { FillInstruction, MatcherResult, ScannedElementEntry, ScannedFormField } from '../types/engine.js';

export interface HeuristicPatternRule {
  readonly category: string;
  readonly test: (info: ScannedFormField) => boolean;
  readonly extract: (data: CompanyProfile) => string | undefined;
}

// Heuristic pattern definitions
export const PATTERNS: readonly HeuristicPatternRule[] = [
  {
    category: 'email',
    test: (i) => i.type === 'email' || testText(i, /\b(e[-_]?mail|emailaddress)\b/i),
    extract: (d) => d.email
  },
  {
    category: 'phone',
    test: (i) => i.type === 'tel' || testText(i, /\b(phone|telephone|mobile|cell|contact\s*(number|no))\b/i),
    extract: (d) => d.phone || d.mobile
  },
  {
    category: 'middleName',
    test: (i) => testText(i, /\b(middle\s*name|other\s*given\s*name)\b/i),
    extract: (d) => d.middleName
  },
  {
    category: 'firstName',
    test: (i) => testText(i, /\b(first\s*name|given\s*name|fname)\b/i) && !testText(i, /\bother\s*given\s*name\b/i),
    extract: (d) => d.firstName || (d.contactName ? d.contactName.split(' ')[0] : '')
  },
  {
    category: 'lastName',
    test: (i) => testText(i, /\b(last\s*name|surname|family\s*name|lname)\b/i),
    extract: (d) => d.lastName || (d.contactName ? d.contactName.split(' ').slice(1).join(' ') : '')
  },
  {
    category: 'contactName',
    test: (i) => testText(i, /\b(your\s*name|full\s*name|contact\s*name|contact\s*person)\b/i) && !testText(i, /\bbusiness|company\b/i),
    extract: (d) => d.contactName || (d.firstName && d.lastName ? `${d.firstName} ${d.lastName}` : '')
  },
  {
    category: 'businessName',
    test: (i) => testText(i, /\b(business\s*name|company\s*name|trading\s*name|organization|organisation)\b/i),
    extract: (d) => d.businessName || d.tradingName
  },
  {
    category: 'website',
    test: (i) => i.type === 'url' || testText(i, /\b(website|portfolio|web\s*url|homepage)\b/i),
    extract: (d) => d.website
  },
  {
    category: 'street',
    test: (i) => testText(i, /\b(street\s*address|address\s*line\s*1|^address$)\b/i),
    extract: (d) => (d.address ? d.address.street : '')
  },
  {
    category: 'birthCity',
    test: (i) => testText(i, /\b(city\s*of\s*birth|town\s*of\s*birth|suburb\s*of\s*birth|birth\s*city|birth\s*town)\b/i),
    extract: (d) => d.birthDetails?.city
  },
  {
    category: 'city',
    test: (i) => testText(i, /\b(city|suburb|town)\b/i) && !testText(i, /\b(birth|previous)\b/i),
    extract: (d) => (d.address ? d.address.city : '')
  },
  {
    category: 'birthState',
    test: (i) => testText(i, /\b(state\s*of\s*birth|birth\s*state)\b/i) && i.tag !== 'select',
    extract: (d) => d.birthDetails?.state
  },
  {
    category: 'state',
    test: (i) => testText(i, /\b(state|province|region)\b/i) && !testText(i, /\b(birth|previous)\b/i) && i.tag !== 'select',
    extract: (d) => (d.address ? d.address.state : '')
  },
  {
    category: 'postalCode',
    test: (i) => testText(i, /\b(postcode|postal\s*code|zip(\s*code)?)\b/i) && !testText(i, /\bprevious\b/i),
    extract: (d) => (d.address ? d.address.postalCode : '')
  },
  {
    category: 'birthCountry',
    test: (i) => testText(i, /\b(country\s*of\s*birth|birth\s*country)\b/i) && i.tag !== 'select',
    extract: (d) => d.birthDetails?.country
  },
  {
    category: 'country',
    test: (i) => testText(i, /\b(country)\b/i) && !testText(i, /\bbirth\b/i) && i.tag !== 'select',
    extract: (d) => (d.address ? d.address.country : '')
  },
  {
    category: 'title',
    test: (i) => testText(i, /\b(title|salutation)\b/i) && !testText(i, /\b(job|role|business|page)\b/i) && i.tag !== 'select',
    extract: (d) => d.title
  },
  { category: 'dateOfBirth', test: (i) => testText(i, /\b(date\s*of\s*birth|dob|birth\s*date)\b/i), extract: (d) => d.dateOfBirth },
  { category: 'gender', test: (i) => testText(i, /\b(gender|sex)\b/i) && i.tag !== 'select', extract: (d) => d.gender },
  { category: 'residedSince', test: (i) => testText(i, /\b(resided\s*since|moved\s*in\s*date)\b/i), extract: (d) => d.residedSince }
];

function testText(info: ScannedFormField, regex: RegExp): boolean {
  return regex.test([info.label, info.name, info.id, info.placeholder].join(' '));
}

function isTier1Eligible(info: ScannedFormField): boolean {
  return !(info.tag === 'textarea' || info.type === 'checkbox' || info.type === 'radio' || info.tag === 'select');
}

function normalizeLabelKey(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw.toLowerCase().replace(/[*:/()_-]+/g, ' ').replace(/\s+/g, ' ').trim();
}

function tryMatchCustomField(item: ScannedElementEntry, profileData: CompanyProfile): FillInstruction | null {
  const info = item.info;
  if (!info) return null;
  const candidates = [info.label, info.name, info.id]
    .map(normalizeLabelKey)
    .filter((c) => c.length >= 3);
  if (candidates.length === 0) return null;

  const customFields = Array.isArray(profileData.customFields) ? profileData.customFields : [];
  for (const cf of customFields) {
    if (!cf || typeof cf.key !== 'string' || typeof cf.value !== 'string' || !cf.value.trim()) continue;
    const cfKey = normalizeLabelKey(cf.key);
    if (cfKey.length >= 3 && candidates.some((c) => c === cfKey)) {
      return {
        uid: info.uid, value: cf.value.trim(), fieldInfo: info, element: item.element,
        tier: 'tier1', matchedCategory: `custom:${cf.key}`
      };
    }
  }

  const docs = Array.isArray(profileData.identityDocuments) ? profileData.identityDocuments : [];
  for (const doc of docs) {
    if (!doc || typeof doc.docType !== 'string' || typeof doc.docNumber !== 'string' || !doc.docNumber.trim()) continue;
    const docKey = normalizeLabelKey(doc.docType);
    if (docKey.length >= 3 && candidates.some((c) => c === docKey || c === `${docKey} number` || c === `${docKey} no`)) {
      return {
        uid: info.uid, value: doc.docNumber.trim(), fieldInfo: info, element: item.element,
        tier: 'tier1', matchedCategory: `doc:${doc.docType}`
      };
    }
  }
  return null;
}

function tryMatchPattern(item: ScannedElementEntry, profileData: CompanyProfile): FillInstruction | null {
  const info = item.info;
  for (const pattern of PATTERNS) {
    if (!pattern.test(info)) continue;
    const value = pattern.extract(profileData);
    if (typeof value === 'string' && value.trim()) {
      return {
        uid: info.uid, value: value.trim(), fieldInfo: info, element: item.element,
        tier: 'tier1', matchedCategory: pattern.category
      };
    }
  }
  return tryMatchCustomField(item, profileData);
}

export function runPatternMatcher(
  scannedFields: readonly ScannedElementEntry[],
  profileData?: CompanyProfile | null
): MatcherResult {
  if (!profileData) {
    return { matchedFills: [], remainingFields: [...scannedFields] };
  }

  const matchedFills: FillInstruction[] = [];
  const remainingFields: ScannedElementEntry[] = [];

  for (const item of scannedFields) {
    if (!isTier1Eligible(item.info)) {
      remainingFields.push(item);
      continue;
    }
    const matchedFill = tryMatchPattern(item, profileData);
    if (matchedFill) {
      matchedFills.push(matchedFill);
    } else {
      remainingFields.push(item);
    }
  }

  return { matchedFills, remainingFields };
}
