/**
 * Capture, Field Sensitivity & Template Creation Contracts for SmartForm AI
 */

import type { ProfileLayoutMode, ProfileTemplateId } from './domain.js';

export type FieldSensitivity = 'safe' | 'document-id' | 'blocked';
export type CaptureControlKind = 'text' | 'select' | 'radio' | 'checkbox' | 'textarea';

export interface CapturedFormItem {
  readonly uid: string;
  readonly key: string;
  readonly value: string;
  readonly controlKind: CaptureControlKind;
  readonly fieldType: string;
  readonly targetField?: string;
  readonly isDocumentId: boolean;
  readonly defaultPii: boolean;
}

export interface CapturePageResponseData {
  readonly items: readonly CapturedFormItem[];
  readonly blockedDocumentIdsCount: number;
  readonly strictlyBlockedCount: number;
}

export interface CaptureSaveItemInput {
  readonly key: string;
  readonly value: string;
  readonly targetField?: string;
  readonly overwrite: boolean;
  readonly isPii?: boolean;
  readonly controlKind?: CaptureControlKind;
  readonly isDocumentId?: boolean;
}

export interface CapturedConflictPreview {
  readonly uid: string;
  readonly key: string;
  readonly newValue: string;
  readonly existingValue?: string;
  readonly hasConflict: boolean;
  readonly targetField?: string;
  readonly isDocumentId: boolean;
  readonly defaultPii: boolean;
  readonly controlKind: CaptureControlKind;
}

export interface SaveCapturedFieldsPayload {
  readonly targetProfileId?: string;
  readonly newProfile?: {
    readonly name: string;
    readonly templateId: ProfileTemplateId;
  };
  readonly items: readonly CaptureSaveItemInput[];
}

export interface SaveCapturedFieldsResponseData {
  readonly profileId: string;
  readonly profileName: string;
  readonly profileType: ProfileLayoutMode;
  readonly savedCount: number;
  readonly skippedConflictCount: number;
  readonly blockedDocumentIdCount: number;
}

export interface CreateProfilePayload {
  readonly name: string;
  readonly templateId: ProfileTemplateId;
}

export interface PreviewCapturedFieldsPayload {
  readonly targetProfileId?: string;
  readonly items: readonly CapturedFormItem[];
}

export interface PreviewCapturedFieldsResponseData {
  readonly previews: readonly CapturedConflictPreview[];
  readonly isVaultEncrypted: boolean;
  readonly allowDocumentIdsWithoutVault: boolean;
}

export interface CreateProfileMessage { readonly action: 'CREATE_PROFILE'; readonly payload: CreateProfilePayload; readonly type?: string; }
export interface CapturePageFieldsMessage { readonly action: 'CAPTURE_PAGE_FIELDS'; readonly payload?: undefined; readonly type?: string; }
export interface PreviewCapturedFieldsMessage { readonly action: 'PREVIEW_CAPTURED_FIELDS'; readonly payload: PreviewCapturedFieldsPayload; readonly type?: string; }
export interface SaveCapturedFieldsMessage { readonly action: 'SAVE_CAPTURED_FIELDS'; readonly payload: SaveCapturedFieldsPayload; readonly type?: string; }
