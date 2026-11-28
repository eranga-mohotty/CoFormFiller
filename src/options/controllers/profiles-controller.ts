/**
 * Profiles Manager Controller for Options Dashboard
 */

import { $, showToast } from './common.js';
import {
  getProfiles,
  getActiveProfileId,
  setActiveProfileId,
  createProfile,
  updateProfile,
  generateEmptyProfileTemplate,
  resolveProfileLayoutMode
} from '../../services/storage.js';
import type { Profile, FaqItem, CustomField, PreviousAddress, IdentityDocument } from '../../types/domain.js';
import { renderServices, renderFaqs, renderCustomFields } from './profiles-collections.js';
import { populateProfileInputs, collectProfileFormData } from './profiles-form.js';
import { syncJsonTextarea, setupJsonViewHandlers } from './profiles-json.js';
import {
  applyProfileLayoutMode,
  renderIdentityDocuments,
  renderPreviousAddresses
} from './profiles-personal.js';
import { setupProfileMutations } from './profiles-template-modal.js';

let currentProfile: Profile | null = null;
let currentServices: string[] = [];
let currentFaqs: FaqItem[] = [];
let currentCustomFields: CustomField[] = [];
let currentPreviousAddresses: PreviousAddress[] = [];
let currentIdentityDocuments: IdentityDocument[] = [];

function syncFormToJson(): void {
  if (!currentProfile) return;
  const data = collectProfileFormData(
    currentServices, currentFaqs, currentCustomFields, currentPreviousAddresses, currentIdentityDocuments
  );
  syncJsonTextarea(currentProfile, data);
}

function populateProfile(profile: Profile | null): void {
  if (!profile) return;
  currentProfile = profile;
  const d = profile.data || {};
  applyProfileLayoutMode(profile);
  populateProfileInputs(profile);

  currentServices = Array.isArray(d.services) ? [...d.services] : [];
  const sList = $('serviceTagsList');
  if (sList) renderServices(sList, currentServices, syncFormToJson);

  currentFaqs = Array.isArray(d.faqs) ? JSON.parse(JSON.stringify(d.faqs)) : [];
  const fList = $('faqList');
  if (fList) renderFaqs(fList, currentFaqs, syncFormToJson);

  const isPersonal = resolveProfileLayoutMode(profile) === 'personal';
  const rawCf = Array.isArray(d.customFields) ? JSON.parse(JSON.stringify(d.customFields)) as CustomField[] : [];
  currentCustomFields = rawCf.map((cf) => (typeof cf.isPii === 'boolean' ? cf : { ...cf, isPii: isPersonal }));
  const cfList = $('customFieldsList');
  if (cfList) renderCustomFields(cfList, currentCustomFields, syncFormToJson);

  currentPreviousAddresses = Array.isArray(d.previousAddresses) ? JSON.parse(JSON.stringify(d.previousAddresses)) : [];
  const prevList = $('previousAddressesList');
  if (prevList) renderPreviousAddresses(prevList, currentPreviousAddresses, syncFormToJson);

  currentIdentityDocuments = Array.isArray(d.identityDocuments) ? JSON.parse(JSON.stringify(d.identityDocuments)) : [];
  const docList = $('identityDocumentsList');
  if (docList) renderIdentityDocuments(docList, currentIdentityDocuments, syncFormToJson);

  syncFormToJson();
}

export async function loadProfilesDropdown(): Promise<void> {
  const dropdown = $<HTMLSelectElement>('activeProfileDropdown');
  if (!dropdown) return;
  dropdown.replaceChildren();

  const profiles = await getProfiles();
  const activeId = await getActiveProfileId();

  if (profiles.length === 0) {
    const initial = await createProfile('My First Profile', generateEmptyProfileTemplate().data);
    profiles.push(initial);
  }

  profiles.forEach((p) => {
    const opt = document.createElement('option');
    opt.value = p.id;
    opt.textContent = p.name;
    if (p.id === activeId || (!activeId && p === profiles[0])) opt.selected = true;
    dropdown.appendChild(opt);
  });

  const selectedId = dropdown.value;
  const target = profiles.find((p) => p.id === selectedId) || profiles[0] || null;
  populateProfile(target);
}

function setupProfileCrudHandlers(): void {
  $('activeProfileDropdown')?.addEventListener('change', async () => {
    const dropdown = $<HTMLSelectElement>('activeProfileDropdown');
    const selectedId = dropdown?.value || '';
    await setActiveProfileId(selectedId);
    const profiles = await getProfiles();
    const target = profiles.find((p) => p.id === selectedId) || null;
    if (target) populateProfile(target);
  });

  $('btnSaveProfile')?.addEventListener('click', async () => {
    if (!currentProfile) return;
    const data = collectProfileFormData(
      currentServices, currentFaqs, currentCustomFields, currentPreviousAddresses, currentIdentityDocuments
    );
    const nameInput = $<HTMLInputElement>('profProfileName');
    const updated = await updateProfile(currentProfile.id, {
      name: nameInput?.value.trim() || currentProfile.name,
      data
    });
    if (updated) {
      currentProfile = updated;
      await loadProfilesDropdown();
      showToast(`Saved profile "${updated.name}"!`);
    }
  });

  setupProfileMutations({
    getCurrentProfile: () => currentProfile,
    onSelectProfile: (p) => populateProfile(p),
    reloadDropdown: loadProfilesDropdown
  });
}

function bindClickIds(ids: readonly string[], handler: () => void): void {
  for (const id of ids) $(id)?.addEventListener('click', handler);
}

function setupCollectionAddButtons(): void {
  const addTag = () => {
    const input = $<HTMLInputElement>('serviceTagInput');
    const val = input?.value.trim() || '';
    if (val && !currentServices.includes(val)) {
      currentServices.push(val);
      const sList = $('serviceTagsList');
      if (sList) renderServices(sList, currentServices, syncFormToJson);
      if (input) input.value = '';
    }
  };
  $('btnAddServiceTag')?.addEventListener('click', addTag);
  $('serviceTagInput')?.addEventListener('keydown', (e: KeyboardEvent) => {
    if (e.key === 'Enter') { e.preventDefault(); addTag(); }
  });
  bindClickIds(['btnAddFaq', 'btnAddFaqBottom'], () => {
    currentFaqs.push({ q: '', a: '' });
    const fList = $('faqList');
    if (fList) renderFaqs(fList, currentFaqs, syncFormToJson);
  });
  bindClickIds(['btnAddCustomField', 'btnAddCustomFieldBottom'], () => {
    const isPersonal = resolveProfileLayoutMode(currentProfile) === 'personal';
    currentCustomFields.push({ key: '', value: '', isPii: isPersonal });
    const cfList = $('customFieldsList');
    if (cfList) renderCustomFields(cfList, currentCustomFields, syncFormToJson);
  });
  bindClickIds(['btnAddPrevAddress', 'btnAddPrevAddressBottom'], () => {
    currentPreviousAddresses.push({ street: '', city: '', state: '', postalCode: '', country: '' });
    const prevList = $('previousAddressesList');
    if (prevList) renderPreviousAddresses(prevList, currentPreviousAddresses, syncFormToJson);
  });
  bindClickIds(['btnAddIdentityDoc', 'btnAddIdentityDocBottom'], () => {
    currentIdentityDocuments.push({ docType: '', docNumber: '', issuingAuthority: '', expiryDate: '', referenceNumber: '', isPii: true });
    const docList = $('identityDocumentsList');
    if (docList) renderIdentityDocuments(docList, currentIdentityDocuments, syncFormToJson);
  });
}

export function initProfilesController(): void {
  setupJsonViewHandlers({
    getCurrentProfile: () => currentProfile,
    onApplyProfile: async (updated) => {
      populateProfile(updated);
      await updateProfile(updated.id, updated);
      await loadProfilesDropdown();
    },
    syncFormToJson
  });
  setupProfileCrudHandlers();
  $('profDescShort')?.addEventListener('input', () => {
    const text = $<HTMLTextAreaElement>('profDescShort')?.value || '';
    const charCount = $('shortCharCount');
    if (charCount) charCount.textContent = `${text.length} chars`;
  });
  setupCollectionAddButtons();
}
