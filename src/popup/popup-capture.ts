/**
 * SmartForm AI - Popup Capture, Review & Inline New Profile Controller
 */

import { PROFILE_TEMPLATES } from '../services/storage/storage-template.js';
import type { ProfileTemplateId } from '../types/domain.js';
import type { CapturedConflictPreview, CaptureSaveItemInput } from '../types/capture.js';
import type { ExtensionStatusData } from '../types/messages.js';
import {
  captureActiveTabFields,
  createProfileFromTemplate,
  previewCapturedFields,
  saveCapturedFields
} from './popup-ipc.js';
import { setReviewViewVisible, showPopupNotice, type PopupElements } from './popup-ui.js';
import { buildReviewRowElement, type ReviewRowState } from './popup-review-row.js';

let activeReviewRows: ReviewRowState[] = [];
let activeReviewTargetProfileId: string | undefined;

function formatSaveSummary(
  savedCount: number,
  skippedConflictCount: number,
  blockedDocCount: number
): { msg: string; variant: 'success' | 'warning' | 'info' } {
  const parts: string[] = [`Saved ${savedCount} field(s)`];
  if (skippedConflictCount > 0) {
    parts.push(`skipped ${skippedConflictCount} conflict(s) — use Review & Save to overwrite`);
  }
  if (blockedDocCount > 0) {
    parts.push(`${blockedDocCount} document ID(s) excluded (Vault unencrypted)`);
  }
  const variant = skippedConflictCount > 0 || blockedDocCount > 0 ? 'warning' : (savedCount > 0 ? 'success' : 'info');
  return { msg: parts.join(', '), variant };
}

export function initInlineNewProfileControls(
  els: PopupElements,
  onCreated: () => Promise<void>
): void {
  const tplSelect = els.inlineNewProfileTemplate;
  if (tplSelect) {
    tplSelect.replaceChildren();
    for (const tpl of PROFILE_TEMPLATES) {
      const opt = document.createElement('option');
      opt.value = tpl.id;
      opt.textContent = `${tpl.icon} ${tpl.name}`;
      tplSelect.appendChild(opt);
    }
    tplSelect.value = 'personal-general';
  }

  els.btnCancelInlineProfile?.addEventListener('click', async () => {
    els.inlineNewProfileBox?.classList.add('hidden');
    await onCreated();
  });

  els.btnConfirmInlineProfile?.addEventListener('click', async () => {
    const name = els.inlineNewProfileName?.value.trim() || '';
    const tplId = (els.inlineNewProfileTemplate?.value || 'personal-general') as ProfileTemplateId;
    if (!name) return showPopupNotice(els, 'Please enter a name for the new profile.', 'warning');

    const res = await createProfileFromTemplate(name, tplId);
    if (res?.success) {
      if (els.inlineNewProfileName) els.inlineNewProfileName.value = '';
      els.inlineNewProfileBox?.classList.add('hidden');
      showPopupNotice(els, `Created "${res.data?.profile?.name || name}"`, 'success');
      await onCreated();
    } else {
      showPopupNotice(els, res?.error || 'Could not create profile.', 'error');
    }
  });
}

export async function runDirectSaveFlow(
  els: PopupElements,
  targetProfileId: string | undefined
): Promise<void> {
  if (!els.btnDirectSave) return;
  els.btnDirectSave.disabled = true;
  try {
    const captured = await captureActiveTabFields();
    if (captured.items.length === 0) {
      const msg = captured.blockedDocumentIdsCount > 0
        ? `No non-sensitive fields captured (${captured.blockedDocumentIdsCount} document IDs blocked — enable Vault encryption).`
        : 'No filled form fields found on this page.';
      return showPopupNotice(els, msg, 'warning');
    }

    const saveItems: CaptureSaveItemInput[] = captured.items.map((item) => ({
      key: item.key, value: item.value, targetField: item.targetField,
      overwrite: false, controlKind: item.controlKind, isDocumentId: item.isDocumentId
    }));
    const res = await saveCapturedFields({ targetProfileId, items: saveItems });
    const data = res?.data;
    if (!res?.success || !data) return showPopupNotice(els, res?.error || 'Failed to save page data.', 'error');

    const summary = formatSaveSummary(data.savedCount, data.skippedConflictCount, data.blockedDocumentIdCount + captured.blockedDocumentIdsCount);
    showPopupNotice(els, `${summary.msg} (${data.profileName})`, summary.variant);
  } catch (err: unknown) {
    showPopupNotice(els, err instanceof Error ? err.message : String(err), 'error');
  } finally {
    els.btnDirectSave.disabled = false;
  }
}

export function buildReviewRowsFromPreviews(
  previews: readonly CapturedConflictPreview[]
): ReviewRowState[] {
  return previews.map((p) => ({
    included: !p.hasConflict && !(p.controlKind === 'checkbox' && p.newValue.trim().toLowerCase() === 'false'),
    key: p.key, value: p.newValue, targetField: p.targetField,
    isDocumentId: p.isDocumentId, isPii: p.defaultPii, hasConflict: p.hasConflict,
    existingValue: p.existingValue, controlKind: p.controlKind
  }));
}

export async function openReviewSaveFlow(
  els: PopupElements,
  status: ExtensionStatusData | null,
  targetProfileId: string | undefined
): Promise<void> {
  try {
    const captured = await captureActiveTabFields();
    if (captured.items.length === 0) {
      const msg = captured.blockedDocumentIdsCount > 0
        ? `No reviewable fields (${captured.blockedDocumentIdsCount} document IDs blocked — enable Vault encryption).`
        : 'No filled form fields found on this page.';
      return showPopupNotice(els, msg, 'warning');
    }

    const previewResp = await previewCapturedFields({ targetProfileId, items: captured.items });
    if (!previewResp?.success || !previewResp.data) {
      return showPopupNotice(els, previewResp?.error || 'Could not prepare review.', 'error');
    }

    activeReviewTargetProfileId = targetProfileId;
    activeReviewRows = buildReviewRowsFromPreviews(previewResp.data.previews);

    const targetName = status?.profiles?.find((p) => p.id === targetProfileId)?.name
      || status?.activeProfile?.name || 'Active Profile';
    if (els.reviewTargetLabel) els.reviewTargetLabel.textContent = `Target: ${targetName}`;
    if (els.reviewDocIdNotice) {
      const blocked = captured.blockedDocumentIdsCount;
      els.reviewDocIdNotice.textContent = blocked > 0
        ? `⚠️ ${blocked} identity document field(s) excluded because Vault encryption is off (override in Advanced Preferences).`
        : '';
      els.reviewDocIdNotice.classList.toggle('hidden', blocked === 0);
    }

    const showPii = Boolean(status?.settings?.advancedMode);
    els.reviewFieldsList?.replaceChildren(...activeReviewRows.map((row) => buildReviewRowElement(row, showPii)));
    setReviewViewVisible(els, true);
  } catch (err: unknown) {
    showPopupNotice(els, err instanceof Error ? err.message : String(err), 'error');
  }
}

export function cancelReviewSaveFlow(els: PopupElements): void {
  activeReviewTargetProfileId = undefined;
  activeReviewRows = [];
  setReviewViewVisible(els, false);
}

export async function confirmReviewSaveFlow(
  els: PopupElements,
  fallbackTargetProfileId: string | undefined
): Promise<void> {
  const targetProfileId = activeReviewTargetProfileId ?? fallbackTargetProfileId;
  const selected = activeReviewRows.filter((r) => r.included && r.key.trim());
  if (selected.length === 0) {
    setReviewViewVisible(els, false);
    return showPopupNotice(els, 'No fields selected to save.', 'info');
  }

  const items: CaptureSaveItemInput[] = selected.map((r) => ({
    key: r.key.trim(), value: r.value, targetField: r.targetField,
    overwrite: true, isPii: r.isPii, controlKind: r.controlKind, isDocumentId: r.isDocumentId
  }));
  const res = await saveCapturedFields({ targetProfileId, items });
  activeReviewTargetProfileId = undefined;
  setReviewViewVisible(els, false);
  if (!res?.success || !res.data) return showPopupNotice(els, res?.error || 'Could not save selected fields.', 'error');

  const summary = formatSaveSummary(res.data.savedCount, res.data.skippedConflictCount, res.data.blockedDocumentIdCount);
  showPopupNotice(els, `${summary.msg} (${res.data.profileName})`, summary.variant);
}
