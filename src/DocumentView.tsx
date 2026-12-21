import { requireNativeViewManager } from 'expo-modules-core';
import React, { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';

import { OpenEventGate, normalizeErrorCode, stripOpenId } from './eventFilter';
import type {
  DocumentViewHandle,
  DocumentViewProps,
  FirstPageRenderedEvent,
  LinkPressEvent,
  LoadEvent,
  OutlineItem,
  PageChangeEvent,
  ScaleChangeEvent,
  SearchResultEvent,
  SelectionChangeEvent,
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
      onError,
    } = props;

    const nativeRef = useRef<NativeViewRef | null>(null);
    const gateRef = useRef<OpenEventGate>(new OpenEventGate());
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
        accessibilityLabel={accessibilityLabel}
        accessibilityHint={accessibilityHint}
        style={style}
        onLoad={(e) => {
          if (gateRef.current.shouldEmit(e.nativeEvent.openId)) {
            onLoad?.(stripOpenId(e.nativeEvent));
          }
        }}
        onFirstPageRendered={(e) => {
          if (gateRef.current.shouldEmit(e.nativeEvent.openId)) {
            onFirstPageRendered?.(stripOpenId(e.nativeEvent));
          }
        }}
        onPageChange={(e) => {
          if (gateRef.current.shouldEmit(e.nativeEvent.openId)) {
            onPageChange?.(stripOpenId(e.nativeEvent));
          }
        }}
        onScaleChange={(e) => {
          if (gateRef.current.shouldEmit(e.nativeEvent.openId)) {
            onScaleChange?.(stripOpenId(e.nativeEvent));
          }
        }}
        onPasswordRequired={(e) => {
          if (gateRef.current.shouldEmit(e.nativeEvent.openId)) {
            onPasswordRequired?.();
          }
        }}
        onSearchResult={(e) => {
          if (gateRef.current.shouldEmit(e.nativeEvent.openId)) {
            onSearchResult?.(stripOpenId(e.nativeEvent));
          }
        }}
        onSelectionChange={(e) => {
          if (gateRef.current.shouldEmit(e.nativeEvent.openId)) {
            onSelectionChange?.(stripOpenId(e.nativeEvent));
          }
        }}
        onLinkPress={(e) => {
          if (gateRef.current.shouldEmit(e.nativeEvent.openId)) {
            onLinkPress?.(stripOpenId(e.nativeEvent));
          }
        }}
        onError={(e) => {
          if (gateRef.current.shouldEmit(e.nativeEvent.openId)) {
            const stripped = stripOpenId(e.nativeEvent);
            onError?.({
              code: normalizeErrorCode(stripped.code),
              message: stripped.message,
            });
          }
        }}
      />
    );
  }
);
