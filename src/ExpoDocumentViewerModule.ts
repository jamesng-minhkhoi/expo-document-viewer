import { requireOptionalNativeModule } from 'expo-modules-core';

import { normalizeErrorCode } from './eventFilter';
import {
  ViewerError,
  type DocumentInfo,
  type ThumbnailResult,
} from './types';

interface NativeExpoDocumentViewerModule {
  getDocumentInfo(uri: string, password?: string | null): Promise<DocumentInfo>;
  getThumbnail(
    uri: string,
    page: number,
    width: number,
    password?: string | null
  ): Promise<ThumbnailResult>;
}

let cachedModule: NativeExpoDocumentViewerModule | null | undefined;

/**
 * Lazily resolves the native module on first call so importing this package
 * performs zero native initialization (spec A11.8, A12.3).
 */
function getNativeModule(): NativeExpoDocumentViewerModule {
  if (cachedModule === undefined) {
    cachedModule = requireOptionalNativeModule<NativeExpoDocumentViewerModule>(
      'ExpoDocumentViewer'
    );
  }
  if (!cachedModule) {
    throw new ViewerError(
      'ENGINE_UNAVAILABLE',
      'ExpoDocumentViewer native module is not available in this runtime (development build required).'
    );
  }
  return cachedModule;
}

/** @internal Used only in unit tests to inject a fake module. */
export function _setNativeModuleForTesting(mod: NativeExpoDocumentViewerModule | null | undefined): void {
  cachedModule = mod;
}

function wrapNativeError(err: unknown): ViewerError {
  if (err instanceof ViewerError) {
    return err;
  }
  const maybeObj = err as { code?: unknown; message?: unknown } | null;
  const code = normalizeErrorCode(maybeObj?.code);
  const message =
    typeof maybeObj?.message === 'string' && maybeObj.message.length > 0
      ? maybeObj.message
      : 'Document operation failed';
  return new ViewerError(code, message);
}

export async function getDocumentInfo(
  uri: string,
  password?: string
): Promise<DocumentInfo> {
  if (!uri || typeof uri !== 'string') {
    throw new ViewerError('FILE_NOT_FOUND', 'A local file:// URI is required.');
  }
  try {
    return await getNativeModule().getDocumentInfo(uri, password ?? null);
  } catch (err) {
    throw wrapNativeError(err);
  }
}

export async function getThumbnail(
  uri: string,
  page: number,
  width: number,
  password?: string
): Promise<ThumbnailResult> {
  if (!uri || typeof uri !== 'string') {
    throw new ViewerError('FILE_NOT_FOUND', 'A local file:// URI is required.');
  }
  if (!Number.isInteger(page) || page < 0) {
    throw new ViewerError('INTERNAL', 'Page index must be a non-negative integer.');
  }
  if (!Number.isFinite(width) || width <= 0) {
    throw new ViewerError('INTERNAL', 'Thumbnail width must be a positive number.');
  }
  try {
    return await getNativeModule().getThumbnail(uri, page, Math.round(width), password ?? null);
  } catch (err) {
    throw wrapNativeError(err);
  }
}
