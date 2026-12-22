import { requireNativeViewManager } from 'expo-modules-core';
import React, { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';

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
  onLoad?: (e: NativeEvent<LoadEvent>) => void;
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

    useEffect(() => {
      const gate = gateRef.current;
      return () => {
        gate.unmount();
      };
    }, []);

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

    const NativeView = getNativeDocumentView();

    return (
      <NativeView
        ref={nativeRef}
        sourceUri={source.uri}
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
              pageCount: e.nativeEvent.pageCount,
              hasTextLayer: e.nativeEvent.hasTextLayer,
              hasOutline: e.nativeEvent.hasOutline,
              isForm: e.nativeEvent.isForm,
            });
          }
        }}
        onFirstPageRendered={(e) => {
          if (gateRef.current.shouldEmit(e.nativeEvent.openId)) {
            onFirstPageRendered?.({ ms: e.nativeEvent.ms });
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
