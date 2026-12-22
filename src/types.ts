import type { StyleProp, ViewStyle } from 'react-native';

export type Insets = {
  top: number;
  bottom: number;
  left: number;
  right: number;
};

export type ViewerErrorCode =
  | 'FILE_NOT_FOUND'
  | 'NOT_A_PDF'
  | 'CORRUPT'
  | 'PASSWORD_REQUIRED'
  | 'WRONG_PASSWORD'
  | 'UNSUPPORTED_FORMAT'
  | 'UNSUPPORTED_FEATURE'
  | 'OUT_OF_MEMORY'
  | 'ENGINE_UNAVAILABLE'
  | 'CANCELLED'
  | 'INTERNAL';

export const VIEWER_ERROR_CODES: readonly ViewerErrorCode[] = [
  'FILE_NOT_FOUND',
  'NOT_A_PDF',
  'CORRUPT',
  'PASSWORD_REQUIRED',
  'WRONG_PASSWORD',
  'UNSUPPORTED_FORMAT',
  'UNSUPPORTED_FEATURE',
  'OUT_OF_MEMORY',
  'ENGINE_UNAVAILABLE',
  'CANCELLED',
  'INTERNAL',
] as const;

/** What the file really is, read from its contents and not from its name. */
export type DocumentFormat = 'pdf' | 'image' | 'gif' | 'text' | 'csv' | 'rtf' | 'docx' | 'xlsx';

export type LoadEvent = {
  format: DocumentFormat;
  /** The file was too long to convert whole, so only the first part is shown. Never true for a PDF or a picture. */
  truncated: boolean;
  pageCount: number;
  hasTextLayer: boolean;
  hasOutline: boolean;
  isForm: boolean;
};

export type FirstPageRenderedEvent = {
  ms: number;
};

export type PageChangeEvent = {
  page: number;
  pageCount: number;
};

export type ScaleChangeEvent = {
  scale: number;
};

export type SearchResultEvent = {
  count: number;
  index: number;
  done: boolean;
};

export type SelectionChangeEvent = {
  hasSelection: boolean;
};

export type LinkPressEvent = {
  url?: string;
  page?: number;
};

export type ScrollIntentEvent = {
  /** Which way the reader is moving. `down` is towards the last page. */
  direction: 'up' | 'down';
  /** The view is at the very top of the document. */
  atTop: boolean;
  /** The view is at the very end of the document. */
  atEnd: boolean;
};

export type TapEvent = {
  /** Position in the view, in points (dp). */
  x: number;
  y: number;
};

export type ViewerErrorEvent = {
  code: ViewerErrorCode;
  message: string;
};

export type DocumentViewProps = {
  /** Local file:// URI of a PDF, picture, text, CSV, RTF, .docx or .xlsx file. */
  source: { uri: string };
  /** Zero-based initial page index. */
  initialPage?: number;
  /** Content insets so pages scroll under or clear of host chrome. */
  contentInsets?: Insets;
  /** Minimum zoom scale factor. */
  minScale?: number;
  /** Maximum zoom scale factor. */
  maxScale?: number;
  /** Travel, in points, before `onScrollIntent` reports a direction. Default `{ down: 24, up: 12 }`. */
  scrollIntentThresholds?: { down?: number; up?: number };
  /** Accessible label forwarded to the native viewer container. */
  accessibilityLabel?: string;
  /** Accessible hint forwarded to the native viewer container. */
  accessibilityHint?: string;
  /** Standard React Native style. */
  style?: StyleProp<ViewStyle>;

  onLoad?: (e: LoadEvent) => void;
  onFirstPageRendered?: (e: FirstPageRenderedEvent) => void;
  onPageChange?: (e: PageChangeEvent) => void;
  onScaleChange?: (e: ScaleChangeEvent) => void;
  onPasswordRequired?: () => void;
  onSearchResult?: (e: SearchResultEvent) => void;
  onSelectionChange?: (e: SelectionChangeEvent) => void;
  onLinkPress?: (e: LinkPressEvent) => void;
  /** The reader changed scroll direction, or reached the top or end. Never fires for `goToPage` or search. */
  onScrollIntent?: (e: ScrollIntentEvent) => void;
  /** A single tap on the page. Not links, double taps, long presses, or a tap that stops a scroll. */
  onTap?: (e: TapEvent) => void;
  onError?: (e: ViewerErrorEvent) => void;
};

export type OutlineItem = {
  title: string;
  page: number;
  children: OutlineItem[];
};

export interface DocumentViewHandle {
  goToPage(page: number, animated?: boolean): void;
  unlock(password: string): void;
  search(query: string, options?: { caseSensitive?: boolean }): void;
  nextMatch(): void;
  previousMatch(): void;
  clearSearch(): void;
  getSelectedText(): Promise<string | null>;
  getOutline(): Promise<OutlineItem[]>;
}

export type DocumentInfo = {
  pageCount: number;
  pageSizes: { w: number; h: number }[];
  hasTextLayer: boolean;
};

export type ThumbnailResult = {
  uri: string;
  width: number;
  height: number;
};

export class ViewerError extends Error {
  readonly code: ViewerErrorCode;

  constructor(code: ViewerErrorCode, message: string) {
    super(message);
    this.name = 'ViewerError';
    this.code = code;
  }
}

/** @internal Event envelope emitted by native code carrying the openId token. */
export type WithOpenId<T> = T & { openId?: number };
