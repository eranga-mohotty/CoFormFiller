/**
 * Popup Review Row DOM Builder (Safe DOM APIs, zero innerHTML)
 */

import type { CapturedConflictPreview } from '../types/capture.js';

export interface ReviewRowState {
  included: boolean;
  key: string;
  value: string;
  targetField?: string;
  isDocumentId: boolean;
  isPii: boolean;
  hasConflict: boolean;
  existingValue?: string;
  controlKind: CapturedConflictPreview['controlKind'];
}

function createPiiToggleBtn(row: ReviewRowState): HTMLButtonElement {
  const piiBtn = document.createElement('button');
  piiBtn.type = 'button';
  const sync = () => {
    piiBtn.className = row.isPii ? 'pii-chip-btn active' : 'pii-chip-btn';
    piiBtn.textContent = row.isPii ? '🔒 PII' : 'PII';
  };
  sync();
  piiBtn.title = 'Toggle whether this field is treated as PII for Cloud AI';
  piiBtn.addEventListener('click', () => {
    row.isPii = !row.isPii;
    sync();
  });
  return piiBtn;
}

export function buildReviewRowElement(row: ReviewRowState, showPiiToggle: boolean): HTMLDivElement {
  const card = document.createElement('div');
  card.className = row.hasConflict ? 'review-item has-conflict' : 'review-item';

  const top = document.createElement('div');
  top.className = 'review-item-top';

  const cb = document.createElement('input');
  cb.type = 'checkbox';
  cb.checked = row.included;
  const isOptionalFalseCb = !row.hasConflict && row.controlKind === 'checkbox' && row.value.trim().toLowerCase() === 'false';
  cb.title = row.hasConflict
    ? 'Check to overwrite existing profile value'
    : (isOptionalFalseCb ? 'Unchecked checkbox — check to explicitly save as false' : 'Include this field');
  cb.addEventListener('change', () => { row.included = cb.checked; });

  const keyInput = document.createElement('input');
  keyInput.type = 'text';
  keyInput.className = 'review-key-input';
  keyInput.value = row.key;
  keyInput.addEventListener('input', () => { row.key = keyInput.value; });

  top.append(cb, keyInput);
  if (showPiiToggle) top.appendChild(createPiiToggleBtn(row));

  const valRow = document.createElement('div');
  valRow.className = 'review-val-row';
  const displayVal = row.controlKind === 'checkbox'
    ? (row.value === 'true' ? 'Checked (true)' : 'Unchecked (false)')
    : row.value;
  valRow.textContent = `Value: ${displayVal}`;
  card.append(top, valRow);

  if (row.hasConflict && row.existingValue) {
    const confRow = document.createElement('div');
    confRow.className = 'review-conflict-row';
    confRow.textContent = `Conflict — currently "${row.existingValue}" (check box above to overwrite)`;
    card.appendChild(confRow);
  }
  return card;
}
