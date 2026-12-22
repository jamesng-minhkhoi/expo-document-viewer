import { requireNativeViewManager } from 'expo-modules-core';
import React, { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';

import { prepareDocument } from './ExpoDocumentViewerModule';
import type { PreparedDocument } from './convert';
import { OpenEventGate, normalizeErrorCode } from './eventFilter';
import type {
  DocumentViewHandle,
  DocumentViewProps,
  FirstPageRenderedEvent,
  LinkPressEvent,
  LoadEvent,
  OutlineItem,
  PageChangeEvent,
  ScaleChangeEvent,
  ScrollIntentEvent,
  SearchResultEvent,
  SelectionChangeEvent,
  TapEvent,
  ViewerErrorEvent,
  WithOpenId,
} from './types';

interface NativeViewRef {
  goToPage(page: number, animated: boolean): void;
  unlock(password: string): void;
  search(query: string, caseSensitive: boolean): void;
  nextMatch(): void;
  previousMatch(): void;
  clearSearch(): void;
  getSelectedText(): Promise<string | null>;
  getOutline(): Promise<OutlineItem[]>;
}

type NativeEvent<T> = { nativeEvent: WithOpenId<T> };

interface NativeDocumentViewProps {
  sourceUri: string;
  initialPage?: number;
  contentInsets?: { top: number; bottom: number; left: number; right: number };
  minScale?: number;
  maxScale?: number;
  scrollIntentThresholds?: DocumentViewProps['scrollIntentThresholds'];
  accessibilityLabel?: string;
  accessibilityHint?: string;
  style?: DocumentViewProps['style'];
  onLoad?: (e: NativeEvent<Omit<LoadEvent, 'format' | 'truncated'>>) => void;
  onFirstPageRendered?: (e: NativeEvent<FirstPageRenderedEvent>) => void;
  onPageChange?: (e: NativeEvent<PageChangeEvent>) => void;
  onScaleChange?: (e: NativeEvent<ScaleChangeEvent>) => void;
  onPasswordRequired?: (e: NativeEvent<Record<string, never>>) => void;
  onSearchResult?: (e: NativeEvent<SearchResultEvent>) => void;
  onSelectionChange?: (e: NativeEvent<SelectionChangeEvent>) => void;
  onLinkPress?: (e: NativeEvent<LinkPressEvent>) => void;
  onScrollIntent?: (e: NativeEvent<ScrollIntentEvent>) => void;
  onTap?: (e: NativeEvent<TapEvent>) => void;
  onError?: (e: NativeEvent<ViewerErrorEvent>) => void;
  ref?: React.Ref<NativeViewRef>;
}

interface NativeGifViewProps {
  sourceUri: string;
  contentInsets?: NativeDocumentViewProps['contentInsets'];
  maxScale?: number;
  accessibilityLabel?: string;
  accessibilityHint?: string;
  style?: DocumentViewProps['style'];
  onReady?: (e: { nativeEvent: { uri: string; ms: number } }) => void;
  onScaleChange?: (e: { nativeEvent: ScaleChangeEvent }) => void;
  onTap?: (e: { nativeEvent: TapEvent }) => void;
  onFail?: (e: { nativeEvent: ViewerErrorEvent }) => void;
}

let cachedNativeView: React.ComponentType<NativeDocumentViewProps> | undefined;

function getNativeDocumentView(): React.ComponentType<NativeDocumentViewProps> {
  if (!cachedNativeView) {
    cachedNativeView = requireNativeViewManager<NativeDocumentViewProps>(
      'ExpoDocumentViewer',
      'DocumentView'
    );
  }
  return cachedNativeView;
}

let cachedGifView: React.ComponentType<NativeGifViewProps> | undefined;

/** A GIF has to move, so it does not go through the PDF engine. */
function getNativeGifView(): React.ComponentType<NativeGifViewProps> {
  cachedGifView ??= requireNativeViewManager<NativeGifViewProps>('ExpoDocumentViewer', 'GifView');
  return cachedGifView;
}

export const DocumentView = forwardRef<DocumentViewHandle, DocumentViewProps>(
  function DocumentView(props, ref) {
    const {
      source,
      initialPage,
      contentInsets,
      minScale,
      maxScale,
      scrollIntentThresholds,
      accessibilityLabel,
      accessibilityHint,
      style,
      onLoad,
      onFirstPageRendered,
      onPageChange,
      onScaleChange,
      onPasswordRequired,
      onSearchResult,
      onSelectionChange,
      onLinkPress,
      onScrollIntent,
      onTap,
      onError,
    } = props;

    const nativeRef = useRef<NativeViewRef | null>(null);
    // Native openId counters start at 1 on both iOS and Android.
    const gateRef = useRef<OpenEventGate>(new OpenEventGate(1));
    const lastUriRef = useRef<string>(source.uri);

    if (lastUriRef.current !== source.uri) {
      lastUriRef.current = source.uri;
      gateRef.current.markSourceChanged();
    }

    // Set once the engine has said the file is not a PDF. Ignored as soon as the source changes.
    const [converted, setConverted] = useState<(PreparedDocument & { from: string; ms: number }) | null>(null);
    const ready = converted?.from === source.uri ? converted : null;
    const format = ready?.format ?? 'pdf';
    const mountedRef = useRef(true);

    useEffect(() => {
      mountedRef.current = true;
      return () => {
        mountedRef.current = false;
        gateRef.current.unmount();
      };
    }, []);

    const onErrorRef = useRef(onError);
    onErrorRef.current = onError;

    const convert = async (from: string) => {
      const started = Date.now();
      const isCurrent = () => mountedRef.current && lastUriRef.current === from;
      try {
        const result = await prepareDocument(from);
        if (isCurrent()) setConverted({ ...result, from, ms: Date.now() - started });
      } catch (err) {
        if (isCurrent()) {
          const { code, message } = err as ViewerErrorEvent;
          onErrorRef.current?.({ code: normalizeErrorCode(code), message });
        }
      }
    };

    // A GIF has one page and no text: only search needs an answer.
    const isGifRef = useRef(false);
    if (isGifRef.current !== (format === 'gif')) {
      isGifRef.current = format === 'gif';
      // The PDF view is mounted anew after a GIF, and a new native view counts its opens from 1 again.
      gateRef.current = new OpenEventGate(1);
    }
    const onSearchResultRef = useRef(onSearchResult);
    onSearchResultRef.current = onSearchResult;

    useImperativeHandle(
      ref,
      () => ({
        goToPage(page: number, animated = true) {
          nativeRef.current?.goToPage(page, animated);
        },
        unlock(password: string) {
          nativeRef.current?.unlock(password);
        },
        search(query: string, options?: { caseSensitive?: boolean }) {
          if (isGifRef.current) {
            onSearchResultRef.current?.({ count: 0, index: -1, done: true });
            return;
          }
          nativeRef.current?.search(query, Boolean(options?.caseSensitive));
        },
        nextMatch() {
          nativeRef.current?.nextMatch();
        },
        previousMatch() {
          nativeRef.current?.previousMatch();
        },
        clearSearch() {
          nativeRef.current?.clearSearch();
        },
        async getSelectedText() {
          if (!nativeRef.current) {
            return null;
          }
          return nativeRef.current.getSelectedText();
        },
        async getOutline() {
          if (!nativeRef.current) {
            return [];
          }
          return nativeRef.current.getOutline();
        },
      }),
      []
    );

    if (ready && format === 'gif') {
      const GifView = getNativeGifView();
      return (
        <GifView
          sourceUri={source.uri}
          contentInsets={contentInsets}
          maxScale={maxScale}
          accessibilityLabel={accessibilityLabel}
          accessibilityHint={accessibilityHint}
          style={style}
          onReady={(e) => {
            if (e.nativeEvent.uri !== source.uri) return;
            onLoad?.({ format, truncated: false, pageCount: 1, hasTextLayer: false, hasOutline: false, isForm: false });
            onFirstPageRendered?.({ ms: ready.ms + e.nativeEvent.ms });
            onPageChange?.({ page: 0, pageCount: 1 });
          }}
          onScaleChange={(e) => onScaleChange?.({ scale: e.nativeEvent.scale })}
          onTap={(e) => onTap?.({ x: e.nativeEvent.x, y: e.nativeEvent.y })}
          onFail={(e) => onError?.({ code: normalizeErrorCode(e.nativeEvent.code), message: e.nativeEvent.message })}
        />
      );
    }

    const NativeView = getNativeDocumentView();

    return (
      <NativeView
        ref={nativeRef}
        sourceUri={ready?.uri ?? source.uri}
        initialPage={initialPage}
        contentInsets={contentInsets}
        minScale={minScale}
        maxScale={maxScale}
        scrollIntentThresholds={scrollIntentThresholds}
        accessibilityLabel={accessibilityLabel}
        accessibilityHint={accessibilityHint}
        style={style}
        onLoad={(e) => {
          if (gateRef.current.shouldEmit(e.nativeEvent.openId)) {
            onLoad?.({
              format,
              truncated: ready?.truncated ?? false,
              pageCount: e.nativeEvent.pageCount,
              hasTextLayer: e.nativeEvent.hasTextLayer,
              hasOutline: e.nativeEvent.hasOutline,
              isForm: e.nativeEvent.isForm,
            });
          }
        }}
        onFirstPageRendered={(e) => {
          if (gateRef.current.shouldEmit(e.nativeEvent.openId)) {
            onFirstPageRendered?.({ ms: e.nativeEvent.ms + (ready?.ms ?? 0) });
          }
        }}
        onPageChange={(e) => {
          if (gateRef.current.shouldEmit(e.nativeEvent.openId)) {
            onPageChange?.({
              page: e.nativeEvent.page,
              pageCount: e.nativeEvent.pageCount,
            });
          }
        }}
        onScaleChange={(e) => {
          if (gateRef.current.shouldEmit(e.nativeEvent.openId)) {
            onScaleChange?.({ scale: e.nativeEvent.scale });
          }
        }}
        onPasswordRequired={(e) => {
          if (gateRef.current.shouldEmit(e.nativeEvent.openId)) {
            onPasswordRequired?.();
          }
        }}
        onSearchResult={(e) => {
          if (gateRef.current.shouldEmit(e.nativeEvent.openId)) {
            onSearchResult?.({
              count: e.nativeEvent.count,
              index: e.nativeEvent.index,
              done: e.nativeEvent.done,
            });
          }
        }}
        onSelectionChange={(e) => {
          if (gateRef.current.shouldEmit(e.nativeEvent.openId)) {
            onSelectionChange?.({ hasSelection: e.nativeEvent.hasSelection });
          }
        }}
        onLinkPress={(e) => {
          if (gateRef.current.shouldEmit(e.nativeEvent.openId)) {
            const payload: LinkPressEvent = {};
            if (e.nativeEvent.url !== undefined) payload.url = e.nativeEvent.url;
            if (e.nativeEvent.page !== undefined) payload.page = e.nativeEvent.page;
            onLinkPress?.(payload);
          }
        }}
        onScrollIntent={(e) => {
          if (gateRef.current.shouldEmit(e.nativeEvent.openId)) {
            const { direction, atTop, atEnd } = e.nativeEvent;
            onScrollIntent?.({ direction, atTop, atEnd });
          }
        }}
        onTap={(e) => {
          if (gateRef.current.shouldEmit(e.nativeEvent.openId)) {
            onTap?.({ x: e.nativeEvent.x, y: e.nativeEvent.y });
          }
        }}
        onError={(e) => {
          if (gateRef.current.shouldEmit(e.nativeEvent.openId)) {
            if (e.nativeEvent.code === 'NOT_A_PDF' && !ready) {
              convert(source.uri);
              return;
            }
            onError?.({
              code: normalizeErrorCode(e.nativeEvent.code),
              message: e.nativeEvent.message,
            });
          }
        }}
      />
    );
  }
);
