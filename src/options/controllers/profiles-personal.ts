/**
 * Options Dashboard - Personal Layout, Option B Repeatables & PII Toggles
 */

import { $ } from './common.js';
import { isProfileFieldPii, resolveProfileLayoutMode } from '../../services/storage.js';
import type {
  CompanyProfile,
  IdentityDocument,
  PreviousAddress,
  Profile,
  ProfileLayoutMode,
  ProfilePiiKey
} from '../../types/domain.js';

const PERSONAL_INPUT_IDS: ReadonlyArray<[string, keyof CompanyProfile]> = [
  ['profTitle', 'title'],
  ['profMiddleName', 'middleName'],
  ['profDateOfBirth', 'dateOfBirth'],
  ['profGender', 'gender'],
  ['profResidedSince', 'residedSince']
];

const ALL_PII_KEYS: readonly ProfilePiiKey[] = [
  'middleName', 'dateOfBirth', 'gender', 'email', 'phone', 'mobile',
  'street', 'city', 'state', 'postalCode', 'country', 'residedSince',
  'birthCity', 'birthState', 'birthCountry',
  'previousAddresses', 'identityDocuments', 'descriptions', 'faqs'
];

export function applyProfileLayoutMode(profile: Profile | null): ProfileLayoutMode {
  const mode = resolveProfileLayoutMode(profile);
  const editor = $('visualEditorView');
  if (editor) editor.setAttribute('data-layout', mode);

  const badge = $('profileLayoutBadge');
  if (badge) {
    badge.textContent = mode.toUpperCase();
    badge.className = `badge layout-badge layout-${mode}`;
  }

  const descTitle = $('descCardTitle');
  if (descTitle) {
    descTitle.textContent = mode === 'personal' ? 'Personal Summary & Additional Notes' : 'Business Descriptions & Copy';
  }
  return mode;
}

export function populatePersonalAndPiiInputs(profile: Profile | null): void {
  const d = profile?.data || ({} as CompanyProfile);
  for (const [id, prop] of PERSONAL_INPUT_IDS) {
    const el = $<HTMLInputElement>(id);
    if (el) el.value = typeof d[prop] === 'string' ? (d[prop] as string) : '';
  }

  const bd = d.birthDetails || {};
  const setVal = (id: string, val?: string) => {
    const el = $<HTMLInputElement>(id);
    if (el) el.value = val || '';
  };
  setVal('profBirthCountry', bd.country);
  setVal('profBirthState', bd.state);
  setVal('profBirthCity', bd.city);

  for (const key of ALL_PII_KEYS) {
    const toggle = $<HTMLInputElement>(`piiToggle_${key}`);
    if (toggle) toggle.checked = isProfileFieldPii(profile, key);
  }
}

export function collectPersonalAndPiiData(): Partial<CompanyProfile> {
  const getVal = (id: string) => ($<HTMLInputElement>(id)?.value || '').trim();
  const piiSettings: Partial<Record<ProfilePiiKey, boolean>> = {};
  for (const key of ALL_PII_KEYS) {
    const toggle = $<HTMLInputElement>(`piiToggle_${key}`);
    if (toggle) piiSettings[key] = toggle.checked;
  }

  return {
    title: getVal('profTitle'),
    middleName: getVal('profMiddleName'),
    dateOfBirth: getVal('profDateOfBirth'),
    gender: getVal('profGender'),
    residedSince: getVal('profResidedSince'),
    birthDetails: {
      country: getVal('profBirthCountry'),
      state: getVal('profBirthState'),
      city: getVal('profBirthCity')
    },
    piiSettings
  };
}

function makeLabeledField(label: string, val: string, placeholder: string, onChange: (v: string) => void): HTMLDivElement {
  const grp = document.createElement('div');
  grp.className = 'field-group';
  const lbl = document.createElement('label');
  lbl.textContent = label;
  const input = document.createElement('input');
  input.type = 'text';
  input.className = 'text-input';
  input.value = val;
  input.placeholder = placeholder;
  input.addEventListener('input', () => onChange(input.value));
  grp.append(lbl, input);
  return grp;
}

export function renderPreviousAddresses(container: HTMLElement, list: PreviousAddress[], onUpdate?: () => void): void {
  container.replaceChildren();
  list.forEach((item, index) => {
    const card = document.createElement('div');
    card.className = 'faq-item';
    const rm = document.createElement('button');
    rm.className = 'item-remove-btn';
    rm.textContent = '×';
    rm.addEventListener('click', () => {
      list.splice(index, 1);
      renderPreviousAddresses(container, list, onUpdate);
      if (onUpdate) onUpdate();
    });
    const grid = document.createElement('div');
    grid.className = 'grid-3';
    grid.append(
      makeLabeledField('Street Address', item.street || '', '123 Old Street', (v) => { item.street = v; onUpdate?.(); }),
      makeLabeledField('Suburb / City', item.city || '', 'Melbourne', (v) => { item.city = v; onUpdate?.(); }),
      makeLabeledField('State / Territory', item.state || '', 'VIC', (v) => { item.state = v; onUpdate?.(); }),
      makeLabeledField('Postcode', item.postalCode || '', '3000', (v) => { item.postalCode = v; onUpdate?.(); }),
      makeLabeledField('Country', item.country || '', 'Australia', (v) => { item.country = v; onUpdate?.(); }),
      makeLabeledField('From – To Dates', [item.fromDate, item.toDate].filter(Boolean).join(' to '), 'MM/YYYY - MM/YYYY', (v) => {
        const parts = v.split(/\s+(?:to|-)\s+/i);
        item.fromDate = (parts[0] || '').trim();
        item.toDate = (parts[1] || '').trim();
        onUpdate?.();
      })
    );
    card.append(rm, grid);
    container.appendChild(card);
  });
}

export function renderIdentityDocuments(container: HTMLElement, list: IdentityDocument[], onUpdate?: () => void): void {
  container.replaceChildren();
  list.forEach((doc, index) => {
    const card = document.createElement('div');
    card.className = 'faq-item';
    const rm = document.createElement('button');
    rm.className = 'item-remove-btn';
    rm.textContent = '×';
    rm.addEventListener('click', () => {
      list.splice(index, 1);
      renderIdentityDocuments(container, list, onUpdate);
      if (onUpdate) onUpdate();
    });
    const grid = document.createElement('div');
    grid.className = 'grid-3';
    grid.append(
      makeLabeledField('Document Type', doc.docType || '', "e.g. Driver's Licence, Passport, Medicare", (v) => { doc.docType = v; onUpdate?.(); }),
      makeLabeledField('Document Number', doc.docNumber || '', 'Card / ID number', (v) => { doc.docNumber = v; onUpdate?.(); }),
      makeLabeledField('Issuing State / Country', doc.issuingAuthority || '', 'e.g. NSW, Australia', (v) => { doc.issuingAuthority = v; onUpdate?.(); }),
      makeLabeledField('Expiry Date', doc.expiryDate || '', 'DD/MM/YYYY', (v) => { doc.expiryDate = v; onUpdate?.(); }),
      makeLabeledField('Card / Ref / IRN #', doc.referenceNumber || '', 'Optional back-of-card / IRN', (v) => { doc.referenceNumber = v; onUpdate?.(); })
    );
    card.append(rm, grid);
    container.appendChild(card);
  });
}
