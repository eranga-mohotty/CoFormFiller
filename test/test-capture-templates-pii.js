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
import { classifyFieldSensitivity, isSensitiveField } from '../src/engine/scanner-rules.js';
import { captureFilledFormFields } from '../src/engine/field-capture.js';
import { runPatternMatcher } from '../src/engine/pattern-matcher.js';
import { isLocalAiEndpoint, sanitizeProfileForAiPrompt } from '../src/engine/ai/pii-filter.js';
import { buildPromptPayload } from '../src/engine/ai-agent.js';
import { routeMessage } from '../src/background/service-worker.js';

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

console.log('\n✅ ALL CAPTURE, TEMPLATE & PII PRIVACY TESTS PASSED!\n');
