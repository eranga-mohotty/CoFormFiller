/**
 * Options Dashboard - New Profile Template Picker Modal
 * Safe DOM creation without innerHTML.
 */

import { $, showToast } from './common.js';
import {
  PROFILE_TEMPLATES,
  createProfile,
  deleteProfile,
  duplicateProfile,
  generateEmptyProfileTemplate,
  getProfiles
} from '../../services/storage.js';
import type { Profile, ProfileTemplateId } from '../../types/domain.js';

let selectedTemplateId: ProfileTemplateId = 'personal-general';

function renderTemplateCards(grid: HTMLElement): void {
  grid.replaceChildren();
  for (const tpl of PROFILE_TEMPLATES) {
    const card = document.createElement('button');
    card.type = 'button';
    card.className = tpl.id === selectedTemplateId ? 'template-card selected' : 'template-card';
    card.setAttribute('data-template-id', tpl.id);

    const icon = document.createElement('div');
    icon.className = 'template-icon';
    icon.textContent = tpl.icon;

    const title = document.createElement('div');
    title.className = 'template-title';
    title.textContent = tpl.name;

    const desc = document.createElement('div');
    desc.className = 'template-desc';
    desc.textContent = tpl.description;

    card.append(icon, title, desc);
    card.addEventListener('click', () => {
      selectedTemplateId = tpl.id;
      const nameInput = $<HTMLInputElement>('newProfileNameInput');
      if (nameInput && !nameInput.value.trim()) nameInput.placeholder = tpl.defaultProfileName;
      grid.querySelectorAll('.template-card').forEach((el) => {
        el.classList.toggle('selected', el.getAttribute('data-template-id') === tpl.id);
      });
    });
    grid.appendChild(card);
  }
}

function openNewProfileModal(): boolean {
  const modal = $('newProfileModal');
  const grid = $('newProfileTemplateGrid');
  if (!modal || !grid) return false;

  selectedTemplateId = 'personal-general';
  const nameInput = $<HTMLInputElement>('newProfileNameInput');
  if (nameInput) {
    nameInput.value = '';
    nameInput.placeholder = 'e.g. Personal AU Police Check, Acme Corp';
  }
  renderTemplateCards(grid);
  modal.classList.remove('hidden');
  nameInput?.focus();
  return true;
}

function setupNewProfileModal(
  onCreate: (name: string, templateId: ProfileTemplateId) => Promise<void>
): void {
  const modal = $('newProfileModal');
  if (!modal) return;

  const close = () => modal.classList.add('hidden');
  $('btnCancelNewProfileModal')?.addEventListener('click', close);
  $('btnCloseNewProfileModal')?.addEventListener('click', close);

  $('btnConfirmNewProfileModal')?.addEventListener('click', async () => {
    const nameInput = $<HTMLInputElement>('newProfileNameInput');
    const rawName = nameInput?.value.trim() || '';
    const meta = PROFILE_TEMPLATES.find((t) => t.id === selectedTemplateId) || PROFILE_TEMPLATES[0]!;
    const finalName = rawName || meta.defaultProfileName;
    close();
    await onCreate(finalName, selectedTemplateId);
  });
}

async function handleDeleteProfile(opts: {
  getCurrentProfile: () => Profile | null;
  reloadDropdown: () => Promise<void>;
}): Promise<void> {
  const cur = opts.getCurrentProfile();
  if (!cur) return;
  const profiles = await getProfiles();
  if (profiles.length <= 1) return showToast('Cannot delete the only profile.', true);
  if (confirm(`Are you sure you want to delete "${cur.name}"?`)) {
    await deleteProfile(cur.id);
    await opts.reloadDropdown();
    showToast('Profile deleted');
  }
}

export function setupProfileMutations(opts: {
  getCurrentProfile: () => Profile | null;
  onSelectProfile: (p: Profile) => void;
  reloadDropdown: () => Promise<void>;
}): void {
  setupNewProfileModal(async (name, templateId) => {
    const created = await createProfile(name, {}, { templateId });
    await opts.reloadDropdown();
    opts.onSelectProfile(created);
    showToast(`Created "${created.name}"`);
  });

  $('btnNewProfile')?.addEventListener('click', async () => {
    if (openNewProfileModal()) return;
    const tpl = generateEmptyProfileTemplate('New Business Profile');
    const created = await createProfile(tpl.name, tpl.data);
    await opts.reloadDropdown();
    opts.onSelectProfile(created);
    showToast(`Created "${created.name}"`);
  });

  $('btnDuplicateProfile')?.addEventListener('click', async () => {
    const cur = opts.getCurrentProfile();
    if (!cur) return;
    const dup = await duplicateProfile(cur.id);
    if (dup) {
      await opts.reloadDropdown();
      opts.onSelectProfile(dup);
      showToast(`Duplicated to "${dup.name}"`);
    }
  });

  $('btnDeleteProfile')?.addEventListener('click', () => { void handleDeleteProfile(opts); });
}
