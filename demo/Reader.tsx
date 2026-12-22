// Demo reader: every control here is ordinary React Native drawn by the app.
// The only thing expo-document-viewer draws is the document itself.
import { Asset } from 'expo-asset';
import * as FileSystem from 'expo-file-system/legacy';
import * as Linking from 'expo-linking';
import { DocumentView, getThumbnail, type DocumentViewHandle, type OutlineItem } from 'expo-document-viewer';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Animated, Easing, Image, Platform, Pressable, StatusBar, StyleSheet, Text, TextInput, View } from 'react-native';

const FILES = {
  open: require('./night-sky.pdf'),
  locked: require('./night-sky-locked.pdf'),
};
const TOP = Platform.OS === 'ios' ? 59 : (StatusBar.currentHeight ?? 32);
const HEADER = TOP + 52;
const FOOTER = 132;

/** Header and footer share one value, so they always move together. `hold` keeps them on screen. */
function useBars(hold: boolean) {
  const [wanted, setWanted] = useState(true);
  const [screenReader, setScreenReader] = useState(false);
  const [reduceMotion, setReduceMotion] = useState(false);
  const shown = wanted || hold || screenReader;
  const value = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    void AccessibilityInfo.isScreenReaderEnabled().then(setScreenReader);
    void AccessibilityInfo.isReduceMotionEnabled().then(setReduceMotion);
    const subs = [
      AccessibilityInfo.addEventListener('screenReaderChanged', setScreenReader),
      AccessibilityInfo.addEventListener('reduceMotionChanged', setReduceMotion),
    ];
    return () => subs.forEach((sub) => sub.remove());
  }, []);

  useEffect(() => {
    Animated.timing(value, { toValue: shown ? 1 : 0, duration: 300, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();
  }, [shown, value]);

  /** Slides by `distance`, or fades when the reader has asked for less motion. */
  const style = (distance: number) =>
    reduceMotion
      ? { opacity: value }
      : { transform: [{ translateY: value.interpolate({ inputRange: [0, 1], outputRange: [distance, 0] }) }] };
  return { shown, setWanted, style };
}

async function localCopy(mod: number, name: string) {
  const asset = Asset.fromModule(mod);
  await asset.downloadAsync();
  const to = `${FileSystem.cacheDirectory}${name}`;
  await FileSystem.deleteAsync(to, { idempotent: true });
  await FileSystem.copyAsync({ from: asset.localUri ?? asset.uri, to });
  return to;
}

export default function Reader() {
  const viewer = useRef<DocumentViewHandle>(null);
  const [uri, setUri] = useState<string>();
  const [run, setRun] = useState(0);
  const [page, setPage] = useState(0);
  const [pageCount, setPageCount] = useState(0);
  const [ready, setReady] = useState(false);
  const [thumbs, setThumbs] = useState<string[]>([]);
  const [outline, setOutline] = useState<OutlineItem[]>([]);
  const [sheet, setSheet] = useState(false);
  const [query, setQuery] = useState<string | null>(null);
  const [match, setMatch] = useState({ count: 0, index: 0 });
  const [locked, setLocked] = useState(false);
  const [password, setPassword] = useState('');
  const [wrong, setWrong] = useState(false);
  const slide = useRef(new Animated.Value(0)).current;
  const bars = useBars(query !== null || sheet || locked);

  useEffect(() => {
    Animated.spring(slide, { toValue: sheet ? 1 : 0, useNativeDriver: true, bounciness: 2 }).start();
  }, [sheet, slide]);

  const open = useCallback(async (kind: keyof typeof FILES) => {
    setReady(false);
    setLocked(false);
    setPassword('');
    setWrong(false);
    setSheet(false);
    setQuery(null);
    bars.setWanted(true);
    setPage(0);
    setUri(await localCopy(FILES[kind], `night-sky-${kind}.pdf`));
    setRun((n) => n + 1);
  }, []);

  const search = useCallback((text: string) => {
    setQuery(text);
    if (text.length > 1) viewer.current?.search(text);
    else viewer.current?.clearSearch();
  }, []);

  // edvexample://locked opens the password-protected copy.
  useEffect(() => {
    const go = (url: string | null) => void open(url?.includes('locked') ? 'locked' : 'open');
    void Linking.getInitialURL().then(go);
    const sub = Linking.addEventListener('url', (e) => go(e.url));
    return () => sub.remove();
  }, [open]);

  const onLoad = async (count: number) => {
    setPageCount(count);
    setLocked(false);
    setReady(true);
    setOutline((await viewer.current?.getOutline()) ?? []);
    const pw = uri?.includes('locked') ? 'stars' : undefined;
    const list: string[] = [];
    for (let i = 0; i < count; i++) {
      list.push((await getThumbnail(uri!, i, 120, pw)).uri);
      setThumbs([...list]);
    }
  };

  return (
    <View style={s.root}>
      <StatusBar barStyle="dark-content" />
      {uri ? (
        <DocumentView
          key={run}
          ref={viewer}
          style={s.document}
          source={{ uri }}
          contentInsets={{ top: HEADER, bottom: FOOTER, left: 0, right: 0 }}
          onLoad={(e) => void onLoad(e.pageCount)}
          onPageChange={(e) => setPage(e.page)}
          onScrollIntent={(e) => bars.setWanted(e.direction === 'up' || e.atEnd)}
          onTap={() => bars.setWanted(!bars.shown)}
          onPasswordRequired={() => setLocked(true)}
          onSearchResult={(e) => setMatch({ count: e.count, index: e.index })}
          onError={(e) => setWrong(e.code === 'WRONG_PASSWORD')}
        />
      ) : null}

      <Animated.View testID="header" pointerEvents={bars.shown ? 'auto' : 'none'} style={[s.header, bars.style(-HEADER)]}>
        {query === null ? (
          <>
            <Pressable testID="contents" hitSlop={12} onPress={() => setSheet(true)}><Text style={s.action}>Contents</Text></Pressable>
            <Text style={s.title}>Stargazing</Text>
            <Pressable testID="search" hitSlop={12} onPress={() => setQuery('')}><Text style={[s.action, s.right]}>Search</Text></Pressable>
          </>
        ) : (
          <>
            <View style={s.field}>
              <TextInput autoFocus autoCorrect={false} autoCapitalize="none" defaultValue={query} onChangeText={search} placeholder="Search this document" placeholderTextColor="#8389a0" style={s.input} />
              {query.length > 1 && match.count > 0 ? <Text style={s.count}>{match.index + 1} of {match.count}</Text> : null}
            </View>
            <Pressable testID="next" hitSlop={12} onPress={() => viewer.current?.nextMatch()}><Text style={s.action2}>Next</Text></Pressable>
            <Pressable testID="done" hitSlop={12} onPress={() => { search(''); setQuery(null); }}><Text style={s.action2}>Done</Text></Pressable>
          </>
        )}
      </Animated.View>

      {ready ? (
        <Animated.View pointerEvents={bars.shown ? 'box-none' : 'none'} style={[s.footer, bars.style(FOOTER + 40)]}>
          <View style={s.pill}><Text style={s.pillText}>{page + 1} / {pageCount}</Text></View>
          <View style={s.strip}>
            {thumbs.map((t, i) => (
              <Pressable key={t} onPress={() => viewer.current?.goToPage(i)} style={[s.thumb, i === page && s.thumbOn]}>
                <Image source={{ uri: t }} style={s.thumbImage} />
              </Pressable>
            ))}
          </View>
        </Animated.View>
      ) : null}

      {locked ? (
        <View style={s.lock}>
          <Text style={s.lockTitle}>This document is locked</Text>
          <Text style={s.lockBody}>Enter its password to open it. The password stays on this device.</Text>
          <TextInput testID="password" value={password} onChangeText={setPassword} secureTextEntry placeholder="Password" placeholderTextColor="#8389a0" style={s.lockField} />
          {wrong ? <Text style={s.lockError}>That password didn't work. Try again.</Text> : null}
          <Pressable testID="unlock" style={s.lockButton} onPress={() => viewer.current?.unlock(password)}><Text style={s.lockButtonText}>Open document</Text></Pressable>
        </View>
      ) : null}

      <Animated.View pointerEvents={sheet ? 'auto' : 'none'} style={[s.scrim, { opacity: slide }]}>
        <Pressable style={s.viewer} onPress={() => setSheet(false)} />
      </Animated.View>
      <Animated.View style={[s.sheet, { transform: [{ translateY: slide.interpolate({ inputRange: [0, 1], outputRange: [560, 0] }) }] }]}>
        <Text style={s.sheetTitle}>Contents</Text>
        {outline.map((o) => (
          <Pressable key={o.title} testID={`contents-${o.page + 1}`} style={({ pressed }) => [s.row, pressed && s.rowOn]} onPress={() => { setSheet(false); viewer.current?.goToPage(o.page); }}>
            <Text style={s.rowText}>{o.title}</Text>
            <Text style={s.rowPage}>{o.page + 1}</Text>
          </Pressable>
        ))}
      </Animated.View>
    </View>
  );
}

const INK = '#1d2440';
const BLUE = '#2b4fb8';
const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#e6e8ef' },
  viewer: { flex: 1 },
  document: { flex: 1 },
  header: { position: 'absolute', top: 0, left: 0, right: 0, height: HEADER, paddingTop: TOP, paddingHorizontal: 18, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 14, backgroundColor: '#fff' },
  title: { fontSize: 17, fontWeight: '600', color: INK },
  action: { fontSize: 16, color: BLUE, width: 76 },
  action2: { fontSize: 16, color: BLUE },
  right: { textAlign: 'right' },
  field: { flex: 1, flexDirection: 'row', alignItems: 'center', height: 38, borderRadius: 10, paddingHorizontal: 12, backgroundColor: '#e9ebf2' },
  input: { flex: 1, fontSize: 16, color: INK, padding: 0 },
  count: { fontSize: 14, color: '#5a617c', fontVariant: ['tabular-nums'] },
  footer: { position: 'absolute', left: 0, right: 0, bottom: 0, alignItems: 'center', paddingBottom: 30 },
  pill: { backgroundColor: 'rgba(29,36,64,0.86)', borderRadius: 14, paddingHorizontal: 12, paddingVertical: 5, marginBottom: 10 },
  pillText: { color: '#fff', fontSize: 14, fontWeight: '600', fontVariant: ['tabular-nums'] },
  strip: { flexDirection: 'row', gap: 6, padding: 8, borderRadius: 16, minHeight: 74, backgroundColor: '#fff' },
  thumb: { borderRadius: 6, borderWidth: 2, borderColor: 'transparent', padding: 1 },
  thumbOn: { borderColor: BLUE },
  thumbImage: { width: 40, height: 52, borderRadius: 3 },
  scrim: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, backgroundColor: 'rgba(16,27,59,0.4)' },
  sheet: { position: 'absolute', left: 0, right: 0, bottom: 0, paddingTop: 22, paddingBottom: 44, backgroundColor: '#fff', borderTopLeftRadius: 24, borderTopRightRadius: 24 },
  sheetTitle: { fontSize: 22, fontWeight: '700', color: INK, paddingHorizontal: 24, marginBottom: 8 },
  row: { flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: 24, paddingVertical: 14 },
  rowOn: { backgroundColor: '#e4e9f8' },
  rowText: { fontSize: 17, color: INK },
  rowPage: { fontSize: 17, color: '#5a617c', fontVariant: ['tabular-nums'] },
  lock: { position: 'absolute', left: 0, right: 0, top: HEADER, bottom: 0,  backgroundColor: '#fff', paddingHorizontal: 28, paddingTop: 150 },
  lockTitle: { fontSize: 26, fontWeight: '700', color: INK, marginBottom: 8 },
  lockBody: { fontSize: 16, lineHeight: 23, color: '#5a617c', marginBottom: 22 },
  lockField: { height: 50, borderRadius: 12, paddingHorizontal: 16, fontSize: 17, color: INK, backgroundColor: '#e9ebf2' },
  lockError: { color: '#b3261e', fontSize: 15, marginTop: 10 },
  lockButton: { height: 50, borderRadius: 12, marginTop: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: BLUE },
  lockButtonText: { color: '#fff', fontSize: 17, fontWeight: '600' },
});
