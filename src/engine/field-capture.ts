/**
 * Manual Form Field Capture Extractor
 * Extracts user-entered form values across standard controls, selects, radios, and checkboxes.
 */

import type { CapturedFormItem, CaptureControlKind, CapturePageResponseData } from '../types/capture.js';
import { collectFormElements, type SupportedFormElement } from './scanner.js';
import {
  classifyFieldSensitivity,
  extractFieldLabel,
  extractGroupContext,
  isElementVisible,
  isUtilityField
} from './scanner-rules.js';

interface TargetRule {
  readonly targetField: string;
  readonly defaultPii: boolean;
  readonly test: (text: string, fieldType: string) => boolean;
}

const TARGET_RULES: readonly TargetRule[] = [
  { targetField: 'email', defaultPii: true, test: (t, ft) => ft === 'email' || /\b(e[-_ ]?mail|emailaddress)\b/i.test(t) },
  { targetField: 'mobile', defaultPii: true, test: (t) => /\b(mobile|cell)\b/i.test(t) },
  { targetField: 'phone', defaultPii: true, test: (t, ft) => ft === 'tel' || /\b(phone|telephone|contact\s*(number|no))\b/i.test(t) },
  { targetField: 'title', defaultPii: false, test: (t) => /\b(title|salutation)\b/i.test(t) && !/\b(job|role|position|business|page)\b/i.test(t) },
  { targetField: 'middleName', defaultPii: true, test: (t) => /\b(middle\s*name|other\s*given\s*name)\b/i.test(t) },
  { targetField: 'firstName', defaultPii: false, test: (t) => /\b(first\s*name|given\s*name|fname)\b/i.test(t) && !/\bother\s*given\s*name\b/i.test(t) },
  { targetField: 'lastName', defaultPii: false, test: (t) => /\b(last\s*name|surname|family\s*name|lname)\b/i.test(t) },
  { targetField: 'contactName', defaultPii: false, test: (t) => /\b(your\s*name|full\s*name|contact\s*name|contact\s*person)\b/i.test(t) && !/\b(business|company|emergency)\b/i.test(t) },
  { targetField: 'dateOfBirth', defaultPii: true, test: (t) => /\b(date\s*of\s*birth|dob|birth\s*date)\b/i.test(t) },
  { targetField: 'gender', defaultPii: false, test: (t) => /\b(gender|sex)\b/i.test(t) },
  { targetField: 'businessName', defaultPii: false, test: (t) => /\b(business\s*name|company\s*name|trading\s*name|organi[sz]ation)\b/i.test(t) },
  { targetField: 'website', defaultPii: false, test: (t, ft) => ft === 'url' || /\b(website|portfolio|web\s*url|homepage)\b/i.test(t) },
  { targetField: 'birthCountry', defaultPii: false, test: (t) => /\b(country\s*of\s*birth|birth\s*country)\b/i.test(t) },
  { targetField: 'birthState', defaultPii: false, test: (t) => /\b(state\s*of\s*birth|birth\s*state)\b/i.test(t) },
  { targetField: 'birthCity', defaultPii: true, test: (t) => /\b(city\s*of\s*birth|town\s*of\s*birth|suburb\s*of\s*birth|place\s*of\s*birth|birth\s*place)\b/i.test(t) },
  { targetField: 'residedSince', defaultPii: true, test: (t) => /\b(resided\s*since|moved\s*in\s*date)\b/i.test(t) },
  { targetField: 'street', defaultPii: true, test: (t) => /\b(street\s*address|address\s*line\s*1|^address$)\b/i.test(t) && !/\bprevious\b/i.test(t) },
  { targetField: 'city', defaultPii: true, test: (t) => /\b(city|suburb|town)\b/i.test(t) && !/\b(birth|previous)\b/i.test(t) },
  { targetField: 'state', defaultPii: false, test: (t) => /\b(state|province|territory|region)\b/i.test(t) && !/\b(birth|previous|licen[cs]e|issue|issuing)\b/i.test(t) },
  { targetField: 'postalCode', defaultPii: true, test: (t) => /\b(postcode|postal\s*code|zip(\s*code)?)\b/i.test(t) && !/\bprevious\b/i.test(t) },
  { targetField: 'country', defaultPii: false, test: (t) => /\bcountry\b/i.test(t) && !/\b(birth|previous|issue|issuing)\b/i.test(t) }
];

function inferTarget(key: string, fieldType: string, el: SupportedFormElement): { targetField?: string; defaultPii: boolean } {
  const combined = [key, el.name || '', el.id || ''].join(' ').replace(/[-_]/g, ' ');
  for (const rule of TARGET_RULES) {
    if (rule.test(combined, fieldType)) {
      return { targetField: rule.targetField, defaultPii: rule.defaultPii };
    }
  }
  return { defaultPii: true };
}

function cleanCaptureKey(raw: string): string {
  return raw.split('|')[0]?.replace(/[*:]+/g, '').trim() || '';
}

function extractSelectText(selectEl: HTMLSelectElement): string {
  const opt = selectEl.selectedOptions?.[0] ?? selectEl.options?.[selectEl.selectedIndex];
  if (!opt) return '';
  const text = (opt.text || opt.label || opt.value || '').trim();
  const lower = text.toLowerCase();
  if (!text || lower.startsWith('select ') || lower.startsWith('choose ') || lower === '--' || text === '-') {
    return '';
  }
  return text;
}

const formScopeIds = new WeakMap<object, number>();
let nextFormScopeId = 1;

function getFormScopeKey(form: object | null | undefined): string {
  if (!form || typeof form !== 'object') return 'root';
  let id = formScopeIds.get(form);
  if (!id) {
    id = nextFormScopeId++;
    formScopeIds.set(form, id);
  }
  return `form_${id}`;
}

function extractRadioSelection(
  el: HTMLInputElement,
  root: ParentNode,
  seenRadioGroups: Set<string>
): { key: string; value: string; skip: boolean } {
  const formScopeKey = getFormScopeKey(el.form);
  const groupKey = el.name ? `${formScopeKey}:radio:${el.name}` : `${formScopeKey}:radio:${el.id || Math.random()}`;
  if (seenRadioGroups.has(groupKey)) return { key: '', value: '', skip: true };
  seenRadioGroups.add(groupKey);

  const scope = el.form || root;
  let siblings: HTMLInputElement[] = [el];
  if (el.name) {
    try {
      const esc = typeof CSS !== 'undefined' && typeof CSS.escape === 'function' ? CSS.escape(el.name) : el.name;
      siblings = Array.from(scope.querySelectorAll<HTMLInputElement>(`input[type="radio"][name="${esc}"]`));
    } catch (_e) {
      siblings = [el];
    }
  }
  const checked = siblings.find((r) => r.checked);
  if (!checked) return { key: '', value: '', skip: true };

  const groupLabel = cleanCaptureKey(extractGroupContext(checked)) || cleanCaptureKey(el.name.replace(/[-_]/g, ' '));
  const choiceLabel = cleanCaptureKey(extractFieldLabel(checked)) || checked.value;
  return { key: groupLabel || 'Selected Option', value: choiceLabel, skip: !choiceLabel };
}

function resolveElementCapture(
  el: SupportedFormElement,
  root: ParentNode,
  seenRadioGroups: Set<string>
): { key: string; value: string; controlKind: CaptureControlKind; fieldType: string } | null {
  const tag = el.tagName.toLowerCase();
  const fieldType = (el.type || (tag === 'textarea' ? 'textarea' : 'text')).toLowerCase();
  if (['submit', 'reset', 'button', 'image', 'file', 'hidden', 'password'].includes(fieldType)) return null;

  if (fieldType === 'radio') {
    const radio = extractRadioSelection(el as HTMLInputElement, root, seenRadioGroups);
    if (radio.skip) return null;
    return { key: radio.key, value: radio.value, controlKind: 'radio', fieldType };
  }

  const label = cleanCaptureKey(extractFieldLabel(el));
  if (label.length < 2) return null;

  if (tag === 'select') {
    const val = extractSelectText(el as HTMLSelectElement);
    return val ? { key: label, value: val, controlKind: 'select', fieldType } : null;
  }
  if (fieldType === 'checkbox') {
    return { key: label, value: (el as HTMLInputElement).checked ? 'true' : 'false', controlKind: 'checkbox', fieldType };
  }
  const rawVal = ('value' in el && typeof el.value === 'string') ? el.value.trim() : '';
  if (!rawVal || rawVal.length > 2000) return null;
  return { key: label, value: rawVal, controlKind: tag === 'textarea' ? 'textarea' : 'text', fieldType };
}

export function captureFilledFormFields(
  root: ParentNode = document,
  options: { allowDocumentIds?: boolean } = {}
): CapturePageResponseData {
  const allowDocumentIds = Boolean(options.allowDocumentIds);
  const elements = collectFormElements(root);
  const seenRadioGroups = new Set<string>();
  const items: CapturedFormItem[] = [];
  let blockedDocumentIdsCount = 0;
  let strictlyBlockedCount = 0;

  for (let i = 0; i < elements.length; i++) {
    const el = elements[i]!;
    if (!isElementVisible(el) || el.disabled) continue;

    const extracted = resolveElementCapture(el, root, seenRadioGroups);
    if (!extracted) continue;
    if (isUtilityField({ label: extracted.key, name: el.name, id: el.id }, el)) continue;

    const sensitivity = classifyFieldSensitivity(el, `${extracted.key} ${extractGroupContext(el)}`);
    if (sensitivity === 'blocked') {
      strictlyBlockedCount++;
      continue;
    }
    if (sensitivity === 'document-id' && !allowDocumentIds) {
      blockedDocumentIdsCount++;
      continue;
    }

    const mapped = inferTarget(extracted.key, extracted.fieldType, el);
    items.push({
      uid: `cap_${i}_${Math.random().toString(36).substring(2, 6)}`,
      key: extracted.key,
      value: extracted.value,
      controlKind: extracted.controlKind,
      fieldType: extracted.fieldType,
      targetField: mapped.targetField,
      isDocumentId: sensitivity === 'document-id',
      defaultPii: mapped.defaultPii
    });
  }

  return { items, blockedDocumentIdsCount, strictlyBlockedCount };
}
