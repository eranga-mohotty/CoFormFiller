/**
 * SmartForm AI - Action Popup UI & DOM View Module
 * Clean DOM bindings, safe DOM rendering, zero unsanitized HTML.
 */

import type { StatusProfileSummary } from '../types/messages.js';

export const NEW_PROFILE_SENTINEL = '__NEW_PROFILE__';

export interface PopupElements {
  readonly mainView: HTMLElement | null;
  readonly reviewView: HTMLElement | null;
  readonly profileSelect: HTMLSelectElement;
  readonly noProfilesNotice: HTMLElement;
  readonly apiStatusIndicator: HTMLElement;
  readonly apiStatusText: HTMLElement;
  readonly fieldsCountBadge: HTMLElement;
  readonly btnFillPage: HTMLButtonElement;
  readonly btnFillText: HTMLElement;
  readonly btnDirectSave: HTMLButtonElement | null;
  readonly btnReviewSave: HTMLButtonElement | null;
  readonly popupActionNotice: HTMLElement | null;
  readonly inlineNewProfileBox: HTMLElement | null;
  readonly inlineNewProfileName: HTMLInputElement | null;
  readonly inlineNewProfileTemplate: HTMLSelectElement | null;
  readonly btnConfirmInlineProfile: HTMLButtonElement | null;
  readonly btnCancelInlineProfile: HTMLButtonElement | null;
  readonly reviewTargetLabel: HTMLElement | null;
  readonly reviewDocIdNotice: HTMLElement | null;
  readonly reviewFieldsList: HTMLElement | null;
  readonly btnReviewBack: HTMLButtonElement | null;
  readonly btnReviewCancel: HTMLButtonElement | null;
  readonly btnReviewConfirmSave: HTMLButtonElement | null;
  readonly btnOpenOptions: HTMLButtonElement;
  readonly btnManageProfiles: HTMLElement | null;
  readonly btnOpenDocs: HTMLElement | null;
  readonly linkSetupProfile: HTMLElement | null;
  readonly btnPopupLockVault: HTMLButtonElement | null;
  readonly popupVaultLockedCard: HTMLElement | null;
  readonly popupVaultPinInput: HTMLInputElement | null;
  readonly btnPopupUnlock: HTMLButtonElement | null;
  readonly popupVaultError: HTMLElement | null;
}

export function getPopupElements(): PopupElements {
  const byId = (id: string) => document.getElementById(id);
  return {
    mainView: byId('popupMainView'),
    reviewView: byId('popupReviewView'),
    profileSelect: byId('profileSelect') as HTMLSelectElement,
    noProfilesNotice: byId('noProfilesNotice') as HTMLElement,
    apiStatusIndicator: byId('apiStatusIndicator') as HTMLElement,
    apiStatusText: byId('apiStatusText') as HTMLElement,
    fieldsCountBadge: byId('fieldsCountBadge') as HTMLElement,
    btnFillPage: byId('btnFillPage') as HTMLButtonElement,
    btnFillText: byId('btnFillText') as HTMLElement,
    btnDirectSave: byId('btnDirectSave') as HTMLButtonElement | null,
    btnReviewSave: byId('btnReviewSave') as HTMLButtonElement | null,
    popupActionNotice: byId('popupActionNotice'),
    inlineNewProfileBox: byId('inlineNewProfileBox'),
    inlineNewProfileName: byId('inlineNewProfileName') as HTMLInputElement | null,
    inlineNewProfileTemplate: byId('inlineNewProfileTemplate') as HTMLSelectElement | null,
    btnConfirmInlineProfile: byId('btnConfirmInlineProfile') as HTMLButtonElement | null,
    btnCancelInlineProfile: byId('btnCancelInlineProfile') as HTMLButtonElement | null,
    reviewTargetLabel: byId('reviewTargetLabel'),
    reviewDocIdNotice: byId('reviewDocIdNotice'),
    reviewFieldsList: byId('reviewFieldsList'),
    btnReviewBack: byId('btnReviewBack') as HTMLButtonElement | null,
    btnReviewCancel: byId('btnReviewCancel') as HTMLButtonElement | null,
    btnReviewConfirmSave: byId('btnReviewConfirmSave') as HTMLButtonElement | null,
    btnOpenOptions: byId('btnOpenOptions') as HTMLButtonElement,
    btnManageProfiles: byId('btnManageProfiles'),
    btnOpenDocs: byId('btnOpenDocs'),
    linkSetupProfile: byId('linkSetupProfile'),
    btnPopupLockVault: byId('btnPopupLockVault') as HTMLButtonElement | null,
    popupVaultLockedCard: byId('popupVaultLockedCard'),
    popupVaultPinInput: byId('popupVaultPinInput') as HTMLInputElement | null,
    btnPopupUnlock: byId('btnPopupUnlock') as HTMLButtonElement | null,
    popupVaultError: byId('popupVaultError')
  };
}

export function updateVaultLockUi(els: PopupElements, isEncrypted: boolean, isLocked: boolean): void {
  const locked = Boolean(isEncrypted && isLocked);
  els.popupVaultLockedCard?.classList.toggle('hidden', !locked);
  els.btnPopupLockVault?.classList.toggle('hidden', !isEncrypted || locked);
  els.profileSelect.disabled = locked;
  els.btnFillPage.disabled = locked;
  if (els.btnDirectSave) els.btnDirectSave.disabled = locked;
  if (els.btnReviewSave) els.btnReviewSave.disabled = locked;
  els.btnFillText.textContent = locked ? '🔒 Unlock to Fill' : 'Fill Form on Page';
}

export function renderProfileOptions(
  els: PopupElements,
  profiles?: readonly StatusProfileSummary[],
  activeProfileId?: string,
  isLocked?: boolean
): void {
  els.profileSelect.replaceChildren();
  if (profiles && profiles.length > 0) {
    for (const p of profiles) {
      const opt = document.createElement('option');
      opt.value = p.id;
      opt.textContent = p.name;
      if (activeProfileId === p.id) opt.selected = true;
      els.profileSelect.appendChild(opt);
    }
    els.noProfilesNotice.classList.add('hidden');
  } else {
    const opt = document.createElement('option');
    opt.value = '';
    opt.textContent = isLocked ? 'Vault Locked' : 'No Profiles Available';
    els.profileSelect.appendChild(opt);
    if (!isLocked) els.noProfilesNotice.classList.remove('hidden');
  }

  if (!isLocked) {
    const newOpt = document.createElement('option');
    newOpt.value = NEW_PROFILE_SENTINEL;
    newOpt.textContent = '➕ + Make New Profile...';
    els.profileSelect.appendChild(newOpt);
  }
}

export function renderApiStatus(
  els: PopupElements,
  isLocked: boolean,
  hasApiKey: boolean,
  provider?: string,
  model?: string
): void {
  if (isLocked) {
    els.apiStatusIndicator.className = 'status-indicator missing';
    els.apiStatusText.textContent = 'Storage Locked';
  } else if (hasApiKey) {
    els.apiStatusIndicator.className = 'status-indicator ready';
    els.apiStatusText.textContent = `${provider || 'AI'} Ready (${model || 'AI Model'})`;
  } else {
    els.apiStatusIndicator.className = 'status-indicator missing';
    els.apiStatusText.textContent = 'API Key Needed';
  }
}

export function setVaultErrorMessage(els: PopupElements, message?: string): void {
  if (!els.popupVaultError) return;
  els.popupVaultError.textContent = message || '';
  els.popupVaultError.classList.toggle('hidden', !message);
}

export function setServiceOfflineUi(els: PopupElements): void {
  els.apiStatusIndicator.className = 'status-indicator missing';
  els.apiStatusText.textContent = 'Service Offline';
}

export function showPopupNotice(
  els: PopupElements,
  message: string,
  variant: 'info' | 'success' | 'warning' | 'error' = 'info'
): void {
  if (!els.popupActionNotice) return;
  els.popupActionNotice.textContent = message;
  els.popupActionNotice.className = message ? `action-notice ${variant}` : 'action-notice hidden';
}

export function setReviewViewVisible(els: PopupElements, visible: boolean): void {
  els.mainView?.classList.toggle('hidden', visible);
  els.reviewView?.classList.toggle('hidden', !visible);
  document.body?.classList.toggle('review-mode', visible);
}
