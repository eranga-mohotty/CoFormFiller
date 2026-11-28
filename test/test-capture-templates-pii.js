/**
 * Tests for Profile Templates, Manual Form Capture, Sensitivity Rules,
 * Tier 1 Personal/Custom Matching, and Cloud vs Local PII Filtering.
 */

import assert from 'node:assert/strict';
import {
  PROFILE_TEMPLATES,
  generateEmptyProfileTemplate,
  resolveProfileLayoutMode,
  isProfileFieldPii,
  createProfile,
  getProfiles,
  saveProfiles,
  saveSettings,
  computeCapturePreview,
  applyCapturedItemsToProfile,
  setupVaultEncryption,
  disableVaultEncryption
} from '../src/services/storage.js';
import { classifyFieldSensitivity, isLearnableField, isSensitiveField } from '../src/engine/scanner-rules.js';
import { captureFilledFormFields } from '../src/engine/field-capture.js';
import { runPatternMatcher } from '../src/engine/pattern-matcher.js';
import { callCustomEndpointApi, callOpenAiCompatibleApi } from '../src/engine/ai-agent.js';
import { isLocalAiEndpoint, sanitizeProfileForAiPrompt } from '../src/engine/ai/pii-filter.js';
import { buildPromptPayload } from '../src/engine/ai-agent.js';
import { routeMessage } from '../src/background/service-worker.js';
import { exportConfiguration, importConfiguration } from '../src/utils/importer.js';
import { buildReviewRowsFromPreviews } from '../src/popup/popup-capture.js';

function createMockFieldEl(opts = {}) {
  const tagName = (opts.tagName || 'INPUT').toUpperCase();
  const type = opts.type || (tagName === 'TEXTAREA' ? 'textarea' : (tagName === 'SELECT' ? 'select-one' : 'text'));
  const el = {
    tagName,
    type,
    name: opts.name || '',
    id: opts.id || '',
    value: opts.value ?? '',
    checked: Boolean(opts.checked),
    disabled: Boolean(opts.disabled),
    readOnly: false,
    isConnected: true,
    autocomplete: opts.autocomplete || '',
    placeholder: opts.placeholder || '',
    style: {},
    dataset: {},
    options: opts.options || [],
    selectedOptions: opts.selectedOptions || [],
    selectedIndex: opts.selectedIndex ?? 0,
    form: opts.form || null,
    getAttribute: (n) => opts[n] || null,
    getBoundingClientRect: () => ({ width: 120, height: 28 }),
    getClientRects: () => [{ width: 120, height: 28 }],
    closest: (sel) => (sel === 'fieldset' && opts.fieldsetLegend ? { querySelector: () => ({ textContent: opts.fieldsetLegend }) } : null)
  };
  return el;
}

console.log('--- TEST 1: Extensible Templates & Zero PII ---');
assert.strictEqual(PROFILE_TEMPLATES.length, 4);
const policeTpl = generateEmptyProfileTemplate('My Police Check', 'personal-au-police-check');
assert.strictEqual(policeTpl.profileType, 'personal');
assert.strictEqual(policeTpl.templateId, 'personal-au-police-check');
assert.strictEqual(policeTpl.data.firstName, '');
assert.strictEqual(policeTpl.data.dateOfBirth, '');
assert.ok(policeTpl.data.identityDocuments && policeTpl.data.identityDocuments.length === 3);
assert.ok(policeTpl.data.identityDocuments.every((d) => d.docNumber === ''));
assert.ok(policeTpl.data.customFields.every((cf) => cf.value === ''));
assert.strictEqual(resolveProfileLayoutMode({ id: 'legacy', name: 'Legacy', createdAt: 0, updatedAt: 0, data: policeTpl.data }), 'business');
assert.strictEqual(resolveProfileLayoutMode(policeTpl), 'personal');
assert.strictEqual(resolveProfileLayoutMode(generateEmptyProfileTemplate('Blank', 'blank')), 'blank');
console.log('✓ Verified 4 templates, layout mode resolution, and zero hardcoded PII');

console.log('\n--- TEST 2: Sensitivity Pin Bugfix & Document ID Classification ---');
assert.strictEqual(isSensitiveField({ name: 'shipping_address', id: 'shipping_address' }, 'Shipping Address'), false);
assert.strictEqual(isSensitiveField({ name: 'opinion_text', id: 'opinion' }, 'Your Opinion'), false);
assert.strictEqual(isSensitiveField({ name: 'user_pin', id: 'pin_code' }, 'ATM PIN'), true);
assert.strictEqual(classifyFieldSensitivity({ name: 'shipping_street' }, 'Shipping Street'), 'safe');
assert.strictEqual(classifyFieldSensitivity({ name: 'atm_pin' }, 'ATM PIN'), 'blocked');
assert.strictEqual(classifyFieldSensitivity({ name: 'licence_no' }, "Driver's Licence Number"), 'document-id');
assert.strictEqual(classifyFieldSensitivity({ name: 'medicare_num' }, 'Medicare Number'), 'document-id');
assert.strictEqual(classifyFieldSensitivity({ name: 'passport_no' }, 'Passport Number'), 'document-id');
console.log('✓ Fixed pin substring bug and verified blocked vs document-id classification');

console.log('\n--- TEST 3: Manual Form Capture (Select text, Radio, Checkbox booleans, Doc ID gating) ---');
const radioNo = createMockFieldEl({ type: 'radio', name: 'prev_names', id: 'prev_no', value: '0', checked: false, fieldsetLegend: 'Have you used previous names?' });
const radioYes = createMockFieldEl({ type: 'radio', name: 'prev_names', id: 'prev_yes', value: '1', checked: true, fieldsetLegend: 'Have you used previous names?' });
const selectState = createMockFieldEl({
  tagName: 'SELECT', name: 'state_id', id: 'state_id',
  selectedOptions: [{ value: '2', text: 'New South Wales', label: 'New South Wales' }]
});
const cbChecked = createMockFieldEl({ type: 'checkbox', name: 'au_citizen', id: 'au_citizen', checked: true });
const cbUnchecked = createMockFieldEl({ type: 'checkbox', name: 'has_convictions', id: 'has_convictions', checked: false });
const cbTerms = createMockFieldEl({ type: 'checkbox', name: 'agree_terms', id: 'agree_terms', checked: true });
const txtEmail = createMockFieldEl({ type: 'email', name: 'email', id: 'email', value: 'Jane.Doe@Example.com' });
const txtLicence = createMockFieldEl({ type: 'text', name: 'drivers_licence', id: 'drivers_licence', value: 'DL-998877' });
const txtPin = createMockFieldEl({ type: 'text', name: 'atm_pin', id: 'atm_pin', value: '1234' });

const labelMap = {
  'label[for="prev_no"]': 'No',
  'label[for="prev_yes"]': 'Yes',
  'label[for="state_id"]': 'State / Territory',
  'label[for="au_citizen"]': 'Australian Citizen',
  'label[for="has_convictions"]': 'Prior Convictions',
  'label[for="agree_terms"]': 'I agree to the Terms & Conditions',
  'label[for="email"]': 'Email Address',
  'label[for="drivers_licence"]': "Driver's Licence Number",
  'label[for="atm_pin"]': 'Security PIN'
};

const allMockEls = [radioNo, radioYes, selectState, cbChecked, cbUnchecked, cbTerms, txtEmail, txtLicence, txtPin];
const mockDoc = {
  querySelectorAll: (sel) => {
    if (sel.includes('input[type="radio"]')) return [radioNo, radioYes];
    if (sel.includes('input, textarea, select')) return allMockEls;
    return [];
  },
  querySelector: (sel) => (labelMap[sel] ? { textContent: labelMap[sel] } : null)
};
globalThis.document = mockDoc;
globalThis.CSS = { escape: (s) => s };
globalThis.window = { getComputedStyle: () => ({ display: 'block', visibility: 'visible', opacity: '1' }) };

const capLocked = captureFilledFormFields(mockDoc, { allowDocumentIds: false });
assert.strictEqual(capLocked.strictlyBlockedCount, 1);
assert.strictEqual(capLocked.blockedDocumentIdsCount, 1);
assert.strictEqual(capLocked.items.find((i) => i.key === 'State / Territory')?.value, 'New South Wales');
assert.strictEqual(capLocked.items.find((i) => i.key === 'Have you used previous names?')?.value, 'Yes');
assert.strictEqual(capLocked.items.find((i) => i.key === 'Australian Citizen')?.value, 'true');
assert.strictEqual(capLocked.items.find((i) => i.key === 'Prior Convictions')?.value, 'false');
assert.strictEqual(capLocked.items.some((i) => i.key.includes('Terms')), false);
assert.strictEqual(capLocked.items.some((i) => i.key.includes('Licence')), false);

const capAllowed = captureFilledFormFields(mockDoc, { allowDocumentIds: true });
assert.strictEqual(capAllowed.blockedDocumentIdsCount, 0);
assert.strictEqual(capAllowed.items.find((i) => i.isDocumentId)?.value, 'DL-998877');
console.log('✓ Captured select labels, deduplicated radios, boolean checkboxes, and gated Document IDs');

console.log('\n--- TEST 4: Conflict Detection (Normalized Email) & Direct/Review Persistence ---');
await saveProfiles([]);
const personalProf = await createProfile('Jane Personal', {
  firstName: 'Jane',
  lastName: 'Doe',
  email: 'jane.doe@example.com',
  phone: '0400111222',
  middleName: 'Marie',
  dateOfBirth: '14/05/1992',
  gender: 'Female',
  birthDetails: { country: 'Australia', state: 'NSW', city: 'Sydney' },
  address: { street: '10 George St', city: 'Sydney', state: 'NSW', postalCode: '2000', country: 'Australia' },
  identityDocuments: [{ docType: "Driver's Licence", docNumber: 'NSW-12345', isPii: true }]
}, { templateId: 'personal-au-police-check' });

const previews = computeCapturePreview(personalProf, [
  { uid: '1', key: 'Email Address', value: 'Jane.Doe@Example.com', controlKind: 'text', fieldType: 'email', targetField: 'email', isDocumentId: false, defaultPii: true },
  { uid: '2', key: 'Primary Phone', value: '0499888777', controlKind: 'text', fieldType: 'tel', targetField: 'phone', isDocumentId: false, defaultPii: true },
  { uid: '3', key: 'Purpose of Check', value: 'Employment', controlKind: 'text', fieldType: 'text', isDocumentId: false, defaultPii: false }
]);
assert.strictEqual(previews[0].hasConflict, false, 'Normalized email difference must not trigger conflict');
assert.strictEqual(previews[1].hasConflict, true, 'Different phone must trigger conflict');
assert.strictEqual(previews[2].hasConflict, false);

const directRes = applyCapturedItemsToProfile(personalProf, [
  { key: 'Primary Phone', value: '0499888777', targetField: 'phone', overwrite: false },
  { key: 'Purpose of Check', value: 'Employment', overwrite: false, isPii: false },
  { key: "Driver's Licence Number", value: 'DL-999', overwrite: false, isDocumentId: true }
], { allowDocumentIds: false });
assert.strictEqual(directRes.savedCount, 1);
assert.strictEqual(directRes.skippedConflictCount, 1);
assert.strictEqual(directRes.blockedDocumentIdCount, 1);
assert.strictEqual(directRes.updatedProfile.data.phone, '0400111222');
console.log('✓ Verified normalized email conflict suppression and Direct Save conflict/vault rules');

console.log('\n--- TEST 5: Tier 1 Personal & Custom Field Extension ---');
const t1Result = runPatternMatcher([
  { info: { uid: 'm1', tag: 'input', type: 'text', label: 'Middle Name', name: 'middle_name', id: 'm1', placeholder: '', required: false, maxLength: null, currentValue: '' } },
  { info: { uid: 'm2', tag: 'input', type: 'text', label: 'Date of Birth', name: 'dob', id: 'm2', placeholder: '', required: false, maxLength: null, currentValue: '' } },
  { info: { uid: 'm3', tag: 'input', type: 'text', label: 'City of Birth', name: 'birth_city', id: 'm3', placeholder: '', required: false, maxLength: null, currentValue: '' } },
  { info: { uid: 'm4', tag: 'input', type: 'text', label: 'Purpose of Check', name: 'purpose', id: 'm4', placeholder: '', required: false, maxLength: null, currentValue: '' } },
  { info: { uid: 'm5', tag: 'input', type: 'text', label: "Driver's Licence Number", name: 'dl', id: 'm5', placeholder: '', required: false, maxLength: null, currentValue: '' } }
], directRes.updatedProfile.data);
assert.strictEqual(t1Result.matchedFills.length, 5);
assert.strictEqual(t1Result.matchedFills[0].value, 'Marie');
assert.strictEqual(t1Result.matchedFills[1].value, '14/05/1992');
assert.strictEqual(t1Result.matchedFills[2].value, 'Sydney');
assert.strictEqual(t1Result.matchedFills[3].value, 'Employment');
assert.strictEqual(t1Result.matchedFills[4].value, 'NSW-12345');
console.log('✓ Tier 1 matched personal fields, customFields, and identityDocuments locally');

console.log('\n--- TEST 6: Cloud vs Local AI PII Filtering & Empty Stripping ---');
assert.strictEqual(isLocalAiEndpoint({ aiProvider: 'gemini' }), false);
assert.strictEqual(isLocalAiEndpoint({ aiProvider: 'openai-compatible', openaiBaseUrl: 'http://localhost:11434/api/chat' }), true);
assert.strictEqual(isLocalAiEndpoint({ aiProvider: 'openai-compatible', openaiBaseUrl: 'http://127.0.0.1:1234/v1/chat/completions' }), true);
assert.strictEqual(isLocalAiEndpoint({ aiProvider: 'openai-compatible', openaiBaseUrl: 'https://api.openai.com/v1/chat/completions' }), false);
assert.strictEqual(isLocalAiEndpoint({ aiProvider: 'custom', customEndpointUrl: 'http://[::1]:8080/v1' }), true);
assert.strictEqual(isLocalAiEndpoint({ aiProvider: 'custom', customEndpointUrl: 'https://proxy.example.com/ai' }), false);

const cloudDenied = sanitizeProfileForAiPrompt(directRes.updatedProfile, { aiProvider: 'gemini', allowPiiToCloudAi: false });
assert.ok(cloudDenied.withheldPiiCount > 0);
assert.strictEqual(cloudDenied.sanitizedData.firstName, 'Jane');
assert.strictEqual(cloudDenied.sanitizedData.gender, 'Female');
assert.strictEqual(cloudDenied.sanitizedData.middleName, undefined);
assert.strictEqual(cloudDenied.sanitizedData.dateOfBirth, undefined);
assert.strictEqual(cloudDenied.sanitizedData.email, undefined);
assert.strictEqual(cloudDenied.sanitizedData.identityDocuments, undefined);
assert.strictEqual((cloudDenied.sanitizedData.address).state, 'NSW');
assert.strictEqual((cloudDenied.sanitizedData.address).street, undefined);
assert.strictEqual((cloudDenied.sanitizedData.customFields).length, 1, 'Empty template customFields must be stripped and Purpose kept');
assert.strictEqual((cloudDenied.sanitizedData.customFields)[0].value, 'Employment');

const localAllowed = sanitizeProfileForAiPrompt(directRes.updatedProfile, {
  aiProvider: 'openai-compatible',
  openaiBaseUrl: 'http://localhost:11434/api/chat',
  allowPiiToCloudAi: false
});
assert.strictEqual(localAllowed.withheldPiiCount, 0);
assert.strictEqual(localAllowed.isLocalEndpoint, true);
assert.strictEqual(localAllowed.sanitizedData.dateOfBirth, '14/05/1992');

const cloudAllowed = buildPromptPayload([], directRes.updatedProfile, { aiProvider: 'gemini', allowPiiToCloudAi: true });
assert.strictEqual(cloudAllowed.withheldPiiCount, 0);
assert.ok(cloudAllowed.systemInstruction.includes('14/05/1992'));

// Business profile defaults nothing to PII
const bizProf = generateEmptyProfileTemplate('Biz', 'business');
bizProf.data.email = 'hello@biz.example';
bizProf.data.address.street = '99 Trade Ave';
assert.strictEqual(isProfileFieldPii(bizProf, 'email'), false);
const bizCloud = sanitizeProfileForAiPrompt(bizProf, { aiProvider: 'gemini', allowPiiToCloudAi: false });
assert.strictEqual(bizCloud.withheldPiiCount, 0);
assert.strictEqual(bizCloud.sanitizedData.email, 'hello@biz.example');
console.log('✓ Cloud AI withheld personal PII, local Ollama received PII, business profile unaffected');

console.log('\n--- TEST 7: Background IPC & Vault-Gated Document ID Save ---');
await saveSettings({ allowPiiToCloudAi: false, allowDocumentIdsWithoutVault: false });
const createResp = await routeMessage({ action: 'CREATE_PROFILE', payload: { name: 'Blank IPC', templateId: 'blank' } }, {});
assert.strictEqual(createResp.success, true);
assert.strictEqual(createResp.data.profile.profileType, 'blank');

const saveBlockedResp = await routeMessage({
  action: 'SAVE_CAPTURED_FIELDS',
  payload: {
    targetProfileId: personalProf.id,
    items: [{ key: 'Passport Number', value: 'P123456', overwrite: true, isDocumentId: true }]
  }
}, {});
assert.strictEqual(saveBlockedResp.success, true);
assert.strictEqual(saveBlockedResp.data.blockedDocumentIdCount, 1);
assert.strictEqual(saveBlockedResp.data.savedCount, 0);

// Enable Vault -> Document ID save succeeds!
await setupVaultEncryption('test-pin-1234');
const saveVaultResp = await routeMessage({
  action: 'SAVE_CAPTURED_FIELDS',
  payload: {
    targetProfileId: personalProf.id,
    items: [{ key: 'Passport Number', value: 'P123456', overwrite: true, isDocumentId: true }]
  }
}, {});
assert.strictEqual(saveVaultResp.success, true);
assert.strictEqual(saveVaultResp.data.savedCount, 1);
assert.strictEqual(saveVaultResp.data.blockedDocumentIdCount, 0);
await disableVaultEncryption('test-pin-1234');

assert.strictEqual((await getProfiles()).length, 2);
console.log('✓ Verified IPC CREATE_PROFILE, SAVE_CAPTURED_FIELDS, and Vault Document ID gating');

console.log('\n--- TEST 8: CodeRabbit Review Regressions (Security, Concurrency, Precedence & PII Metadata) ---');
// 8.1 autocomplete="one-time-code" blocked
const otpEl = createMockFieldEl({ type: 'text', name: 'code', id: 'code', autocomplete: 'one-time-code', value: '882910' });
assert.strictEqual(isSensitiveField(otpEl, 'Verification Code'), true);
assert.strictEqual(classifyFieldSensitivity(otpEl, 'Verification Code'), 'blocked');
assert.strictEqual(isLearnableField({ label: 'Security Token', type: 'text' }, otpEl), false);

// 8.2 Non-string numeric profile values withheld from Cloud AI
const numericPiiProfile = {
  id: 'num_prof',
  name: 'Numeric PII',
  profileType: 'personal',
  createdAt: 0,
  updatedAt: 0,
  data: {
    firstName: 'Sam',
    phone: 61412345678,
    address: { postalCode: 3000, state: 'VIC' },
    birthDetails: { city: 999 },
    piiSettings: { phone: true, postalCode: true, birthCity: true }
  }
};
const numericSanitized = sanitizeProfileForAiPrompt(numericPiiProfile, { aiProvider: 'gemini', allowPiiToCloudAi: false });
assert.strictEqual(numericSanitized.sanitizedData.phone, undefined);
assert.strictEqual(numericSanitized.sanitizedData.address.postalCode, undefined);
assert.strictEqual(numericSanitized.sanitizedData.address.state, 'VIC');
assert.strictEqual(numericSanitized.sanitizedData.birthDetails, undefined);
assert.strictEqual(numericSanitized.withheldPiiCount, 3);

// 8.3 "Other given name" & birth fields do not fall back to generic rules + multi-form radios
const formA = { id: 'fA' };
const formB = { id: 'fB' };
const rA = createMockFieldEl({ type: 'radio', name: 'shared_choice', id: 'ra1', checked: true, form: formA, fieldsetLegend: 'Choice A' });
const rB = createMockFieldEl({ type: 'radio', name: 'shared_choice', id: 'rb1', checked: true, form: formB, fieldsetLegend: 'Choice B' });
const otherGiven = createMockFieldEl({ type: 'text', name: 'other_given', id: 'og', value: 'Lee' });
formA.querySelectorAll = () => [rA];
formB.querySelectorAll = () => [rB];
const multiFormDoc = {
  querySelectorAll: (sel) => (sel.includes('input, textarea, select') ? [rA, rB, otherGiven] : []),
  querySelector: (sel) => ({
    'label[for="ra1"]': { textContent: 'Alpha' },
    'label[for="rb1"]': { textContent: 'Beta' },
    'label[for="og"]': { textContent: 'Other given name' }
  }[sel] || null)
};
globalThis.document = multiFormDoc;
const multiCap = captureFilledFormFields(multiFormDoc, { allowDocumentIds: false });
assert.strictEqual(multiCap.items.find((i) => i.key === 'Choice A')?.value, 'Alpha');
assert.strictEqual(multiCap.items.find((i) => i.key === 'Choice B')?.value, 'Beta');
assert.strictEqual(multiCap.items.find((i) => i.key === 'Other given name')?.targetField, 'middleName');

const emptyBirthMatcher = runPatternMatcher([
  { info: { uid: 'b1', tag: 'input', type: 'text', label: 'City of Birth', name: 'birth_city', id: 'b1', placeholder: '', required: false, maxLength: null, currentValue: '' } },
  { info: { uid: 'b2', tag: 'input', type: 'text', label: 'State of Birth', name: 'birth_state', id: 'b2', placeholder: '', required: false, maxLength: null, currentValue: '' } },
  { info: { uid: 'b3', tag: 'input', type: 'text', label: 'Other Given Name', name: 'other_given', id: 'b3', placeholder: '', required: false, maxLength: null, currentValue: '' } }
], {
  firstName: 'Pat',
  middleName: '',
  address: { street: '1 Main', city: 'Melbourne', state: 'VIC', postalCode: '3000', country: 'Australia' },
  birthDetails: { city: '', state: '', country: '' }
});
assert.strictEqual(emptyBirthMatcher.matchedFills.length, 0, 'Empty birth/middle fields must not fall back to current city/state/firstName');

// 8.4 Business/blank explicit PII override preservation + unchanged-value PII toggle update
const bizOverrideProf = generateEmptyProfileTemplate('Biz Override', 'business');
bizOverrideProf.data.email = 'ops@biz.example';
bizOverrideProf.data.piiSettings = { email: true };
bizOverrideProf.data.customFields = [{ key: 'Internal Token Ref', value: 'REF-1', isPii: true }];

const bizPreview = computeCapturePreview(bizOverrideProf, [
  { uid: 'e1', key: 'Email', value: 'ops@biz.example', controlKind: 'text', fieldType: 'email', targetField: 'email', isDocumentId: false, defaultPii: true },
  { uid: 'c1', key: 'Internal Token Ref', value: 'REF-2', controlKind: 'text', fieldType: 'text', isDocumentId: false, defaultPii: true }
]);
assert.strictEqual(bizPreview[0].defaultPii, true, 'Must preserve explicit business piiSettings.email=true');
assert.strictEqual(bizPreview[1].defaultPii, true, 'Must preserve explicit business customField.isPii=true');

const preserveCf = applyCapturedItemsToProfile(bizOverrideProf, [
  { key: 'Internal Token Ref', value: 'REF-2', overwrite: true }
], { allowDocumentIds: false });
assert.strictEqual(preserveCf.updatedProfile.data.customFields[0].isPii, true, 'Omitted isPii must preserve stored isPii');

const piiToggleOnly = applyCapturedItemsToProfile(bizOverrideProf, [
  { key: 'Email', value: 'ops@biz.example', targetField: 'email', overwrite: true, isPii: false }
], { allowDocumentIds: false });
assert.strictEqual(piiToggleOnly.savedCount, 1);
assert.strictEqual(piiToggleOnly.updatedProfile.data.piiSettings.email, false);

// 8.5 Concurrent SAVE_CAPTURED_FIELDS across SAME and DIFFERENT profiles serialize cleanly
const secondProf = await createProfile('Second Target', { firstName: 'Alex' }, { templateId: 'personal-general' });
await Promise.all([
  routeMessage({ action: 'SAVE_CAPTURED_FIELDS', payload: { targetProfileId: personalProf.id, items: [{ key: 'Concurrent A', value: 'ValA', overwrite: true }] } }, {}),
  routeMessage({ action: 'SAVE_CAPTURED_FIELDS', payload: { targetProfileId: personalProf.id, items: [{ key: 'Concurrent B', value: 'ValB', overwrite: true }] } }, {}),
  routeMessage({ action: 'SAVE_CAPTURED_FIELDS', payload: { targetProfileId: secondProf.id, items: [{ key: 'Concurrent C', value: 'ValC', overwrite: true }] } }, {})
]);
const allAfterConc = await getProfiles();
const afterConc = allAfterConc.find((p) => p.id === personalProf.id);
const secondAfterConc = allAfterConc.find((p) => p.id === secondProf.id);
assert.strictEqual(afterConc.data.customFields.find((c) => c.key === 'Concurrent A')?.value, 'ValA');
assert.strictEqual(afterConc.data.customFields.find((c) => c.key === 'Concurrent B')?.value, 'ValB');
assert.strictEqual(secondAfterConc.data.customFields.find((c) => c.key === 'Concurrent C')?.value, 'ValC');

// 8.5b Unchanged firstName PII toggle persists and withholds firstName from Cloud AI
const fnPiiToggle = applyCapturedItemsToProfile(secondAfterConc, [
  { key: 'First Name', value: 'Alex', targetField: 'firstName', overwrite: true, isPii: true }
], { allowDocumentIds: false });
assert.strictEqual(fnPiiToggle.savedCount, 1);
assert.strictEqual(fnPiiToggle.updatedProfile.data.piiSettings.firstName, true);
const fnSanitized = sanitizeProfileForAiPrompt(fnPiiToggle.updatedProfile, { aiProvider: 'gemini', allowPiiToCloudAi: false });
assert.strictEqual(fnSanitized.sanitizedData.firstName, undefined, 'firstName marked PII must be withheld from Cloud AI');

// 8.6 Localhost endpoints block redirects to avoid external PII leakage
const origFetch = globalThis.fetch;
try {
  let seenRedirectOpt = null;
  globalThis.fetch = async (_url, opts) => {
    seenRedirectOpt = opts?.redirect;
    return { ok: false, status: 307, type: 'opaqueredirect' };
  };
  await assert.rejects(
    async () => callOpenAiCompatibleApi({ systemInstruction: 'S', userPrompt: 'U' }, { openaiBaseUrl: 'http://localhost:11434/api/chat' }),
    /Blocked redirect/
  );
  assert.strictEqual(seenRedirectOpt, 'manual');
  await assert.rejects(
    async () => callCustomEndpointApi({ systemInstruction: 'S', userPrompt: 'U' }, { customEndpointUrl: 'http://127.0.0.1:8080/api' }),
    /Blocked redirect/
  );
} finally {
  globalThis.fetch = origFetch;
}

// 8.7 Export/Import round-trip preserves profileType and templateId
const exportedPolice = await createProfile('Export Police', { firstName: 'Jane' }, { templateId: 'personal-au-police-check' });
await saveProfiles([exportedPolice]);
const exportedPayload = await exportConfiguration();
const rtNative = await importConfiguration(exportedPayload, 'replace');
assert.strictEqual(rtNative.success, true);
const rtNativeProf = (await getProfiles())[0];
assert.strictEqual(rtNativeProf.profileType, 'personal');
assert.strictEqual(rtNativeProf.templateId, 'personal-au-police-check');
assert.strictEqual(resolveProfileLayoutMode(rtNativeProf), 'personal');

const rtArray = await importConfiguration([
  { id: 'arr_blank', name: 'Array Blank', profileType: 'blank', templateId: 'blank', data: {} },
  { id: 'arr_personal', name: 'Array Personal', profileType: 'personal', templateId: 'personal-general', data: { firstName: 'Sam' } }
], 'replace');
assert.strictEqual(rtArray.success, true);
const arrProfs = await getProfiles();
assert.strictEqual(arrProfs[0].profileType, 'blank');
assert.strictEqual(arrProfs[0].templateId, 'blank');
assert.strictEqual(arrProfs[1].profileType, 'personal');
assert.strictEqual(arrProfs[1].templateId, 'personal-general');

// 8.8 Direct Save skips new false checkboxes, detects conflicts on existing true->false, Review keeps false unchecked by default
const cbProf = await createProfile('Checkbox Policy', {}, { templateId: 'personal-general' });
const directCbSave = applyCapturedItemsToProfile(cbProf, [
  { key: 'Australian Citizen', value: 'true', controlKind: 'checkbox', overwrite: false },
  { key: 'Pet Grooming', value: 'false', controlKind: 'checkbox', overwrite: false },
  { key: 'Solar Panel Installation', value: 'false', controlKind: 'checkbox', overwrite: false }
], { allowDocumentIds: false });
assert.strictEqual(directCbSave.savedCount, 1, 'Direct Save must skip new false checkboxes');
assert.strictEqual(directCbSave.skippedConflictCount, 0);
assert.strictEqual(directCbSave.updatedProfile.data.customFields.some((c) => c.key === 'Pet Grooming'), false);
assert.strictEqual(directCbSave.updatedProfile.data.customFields.find((c) => c.key === 'Australian Citizen')?.value, 'true');

const conflictFalseCb = applyCapturedItemsToProfile(directCbSave.updatedProfile, [
  { key: 'Australian Citizen', value: 'false', controlKind: 'checkbox', overwrite: false }
], { allowDocumentIds: false });
assert.strictEqual(conflictFalseCb.savedCount, 0);
assert.strictEqual(conflictFalseCb.skippedConflictCount, 1, 'Direct Save must flag existing true->false as conflict');
assert.strictEqual(conflictFalseCb.updatedProfile.data.customFields.find((c) => c.key === 'Australian Citizen')?.value, 'true');

const cbPreviews = computeCapturePreview(directCbSave.updatedProfile, [
  { uid: 'cb1', key: 'Has Dual Citizenship', value: 'true', controlKind: 'checkbox', fieldType: 'checkbox', isDocumentId: false, defaultPii: true },
  { uid: 'cb2', key: 'Prior Convictions', value: 'false', controlKind: 'checkbox', fieldType: 'checkbox', isDocumentId: false, defaultPii: true },
  { uid: 'cb3', key: 'Australian Citizen', value: 'false', controlKind: 'checkbox', fieldType: 'checkbox', isDocumentId: false, defaultPii: true }
]);
const reviewRows = buildReviewRowsFromPreviews(cbPreviews);
assert.strictEqual(reviewRows[0].included, true, 'New true checkbox checked by default in Review');
assert.strictEqual(reviewRows[1].included, false, 'New false checkbox deselected by default in Review');
assert.strictEqual(reviewRows[2].included, false, 'Conflicting false checkbox deselected by default in Review');

const explicitReviewSave = applyCapturedItemsToProfile(directCbSave.updatedProfile, [
  { key: 'Prior Convictions', value: 'false', controlKind: 'checkbox', overwrite: true },
  { key: 'Australian Citizen', value: 'false', controlKind: 'checkbox', overwrite: true }
], { allowDocumentIds: false });
assert.strictEqual(explicitReviewSave.savedCount, 2, 'Explicit Review & Save opt-in must save false checkboxes');
assert.strictEqual(explicitReviewSave.updatedProfile.data.customFields.find((c) => c.key === 'Prior Convictions')?.value, 'false');
assert.strictEqual(explicitReviewSave.updatedProfile.data.customFields.find((c) => c.key === 'Australian Citizen')?.value, 'false');

console.log('✓ All CodeRabbit regression checks passed');

console.log('\n✅ ALL CAPTURE, TEMPLATE & PII PRIVACY TESTS PASSED!\n');
