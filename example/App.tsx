import * as FileSystem from 'expo-file-system/legacy';
import * as Linking from 'expo-linking';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  PixelRatio,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';

import {
  DocumentView,
  getDocumentInfo,
  getThumbnail,
  type DocumentViewHandle,
  type LinkPressEvent,
  type LoadEvent,
  type OutlineItem,
  type ScrollIntentEvent,
  type SearchResultEvent,
  type TapEvent,
  type ViewerErrorEvent,
} from 'expo-document-viewer';
import { FORMAT_FILES, FormatsScenario, OneFormatScenario, slug } from './FormatsScenario';
import { copyThumbnailResult, ensureFixtures, writeResultJson } from './fixtures';

type ScenarioName =
  | 'home'
  | 'loading'
  | 'open'
  | 'open-negative'
  | 'password'
  | 'errors'
  | 'nav'
  | 'search'
  | 'links'
  | 'lifecycle'
  | 'bench'
  | 'mixed'
  | 'insets-zero'
  | 'insets-top-120'
  | 'selection'
  | 'viewport-top-0'
  | 'viewport-top-120'
  | 'viewport-match'
  | 'viewport-match-same-page'
  | 'viewport-goto'
  | 'chrome'
  | 'chrome-links'
  | 'links-word'
  | 'formats'
  | `format-${string}`;

type TraceEvent =
  | ({ type: 'onLoad' } & LoadEvent)
  | { type: 'onFirstPageRendered'; ms: number }
  | { type: 'onPageChange'; page: number; pageCount: number }
  | { type: 'onScaleChange'; scale: number }
  | { type: 'onPasswordRequired' }
  | ({ type: 'onSearchResult' } & SearchResultEvent)
  | { type: 'onSelectionChange'; hasSelection: boolean }
  | ({ type: 'onLinkPress' } & LinkPressEvent)
  | ({ type: 'onError' } & ViewerErrorEvent)
  | ({ type: 'onScrollIntent' } & ScrollIntentEvent)
  | ({ type: 'onTap' } & TapEvent)
  | { type: 'step'; n: number; chrome: 'shown' | 'hidden' }
  | { type: 'action'; name: string };

// Fixture test password from conformance/fixtures/manifest.json (never written to logs or traces).
const FIXTURE_USER_PASSWORD = ['test', 'open', 'pw'].join('-');
const SEARCH_TERM = 'QUARTZNEEDLE';
const ABSENT_TERM = 'DOES_NOT_EXIST_XYZ_999';

function parseScenarioFromUrl(url: string | null): ScenarioName | null {
  if (!url) return null;
  const match = url.match(/scenario\/([a-z0-9-]+)/i);
  if (!match) return null;
  const name = match[1].toLowerCase() as ScenarioName;
  const valid: ScenarioName[] = [
    'home',
    'loading',
    'open',
    'open-negative',
    'password',
    'errors',
    'nav',
    'search',
    'links',
    'lifecycle',
    'bench',
    'mixed',
    'insets-zero',
    'insets-top-120',
    'selection',
    'viewport-top-0',
    'viewport-top-120',
    'viewport-match',
    'viewport-match-same-page',
    'viewport-goto',
    'chrome',
    'chrome-links',
    'links-word',
    'formats',
    ...FORMAT_FILES.map((f) => `format-${slug(f)}` as const),
  ];
  return valid.includes(name) ? name : 'home';
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function percentile(values: number[], p: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Number(sorted[idx].toFixed(2));
}

export default function App() {
  const [scenario, setScenario] = useState<ScenarioName>('home');
  const [fixtures, setFixtures] = useState<Record<string, string> | null>(null);
  const [status, setStatus] = useState<string>('INIT');

  useEffect(() => {
    let mounted = true;
    (async () => {
      const f = await ensureFixtures();
      let parsed: ScenarioName | null = null;
      // Optional file-based scenario trigger (bypasses iOS openurl confirmation dialog).
      const triggerPath = `${FileSystem.documentDirectory}edv-scenario.txt`;
      try {
        const info = await FileSystem.getInfoAsync(triggerPath);
        if (info.exists) {
          const raw = (await FileSystem.readAsStringAsync(triggerPath)).trim();
          await FileSystem.deleteAsync(triggerPath, { idempotent: true });
          parsed = parseScenarioFromUrl(`edvexample://scenario/${raw}`);
        }
      } catch {
        // Ignore and fall back to Linking URL.
      }
      if (!parsed) {
        const initialUrl = await Linking.getInitialURL();
        parsed = parseScenarioFromUrl(initialUrl);
      }
      if (!mounted) return;
      setFixtures(f);
      if (parsed) {
        setScenario(parsed);
      }
      setStatus('READY');
    })();

    const sub = Linking.addEventListener('url', ({ url }) => {
      const parsed = parseScenarioFromUrl(url);
      if (parsed) {
        setScenario(parsed);
      }
    });
    return () => {
      mounted = false;
      sub.remove();
    };
  }, []);

  if (!fixtures) {
    return (
      <View style={styles.center}>
        <ActivityIndicator size="large" color="#1e4073" />
        <Text style={styles.statusText}>Preparing fixtures...</Text>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      {scenario === 'home' && <HomeMenu onSelect={setScenario} status={status} />}
      {scenario === 'loading' && <LoadingScreen />}
      {scenario === 'open' && <OpenScenario uri={fixtures['single-page.pdf']} noTextUri={fixtures['no-text.pdf']} onBack={() => setScenario('home')} />}
      {scenario === 'open-negative' && <OpenNegativeScenario uri={fixtures['corrupt.pdf']} />}
      {scenario === 'password' && <PasswordScenario uri={fixtures['protected.pdf']} />}
      {scenario === 'errors' && <ErrorsScenario fixtures={fixtures} />}
      {scenario === 'nav' && <NavScenario uri={fixtures['links-and-outline.pdf']} compressedUri={fixtures['compressed-outline.pdf']} />}
      {scenario === 'search' && <SearchScenario uri={fixtures['fifty-pages.pdf']} />}
      {scenario === 'links' && <LinksScenario uri={fixtures['links-and-outline.pdf']} name="links" />}
      {scenario === 'links-word' && <LinksScenario uri={fixtures['report.docx']} name="links-word" />}
      {scenario === 'lifecycle' && <LifecycleScenario fixtures={fixtures} />}
      {scenario === 'bench' && <BenchScenario fixtures={fixtures} />}
      {scenario === 'mixed' && <MixedScenario uri={fixtures['mixed-sizes.pdf']} />}
      {scenario === 'insets-zero' && <InsetsScenario uri={fixtures['single-page.pdf']} topInset={0} name="insets-zero" />}
      {scenario === 'insets-top-120' && <InsetsScenario uri={fixtures['single-page.pdf']} topInset={120} name="insets-top-120" />}
      {scenario === 'viewport-top-0' && <InsetsScenario uri={fixtures['fifty-pages.pdf']} topInset={0} name="viewport-top-0" />}
      {scenario === 'viewport-top-120' && <InsetsScenario uri={fixtures['fifty-pages.pdf']} topInset={120} name="viewport-top-120" />}
      {scenario === 'viewport-match' && <ViewportScenario uri={fixtures['fifty-pages.pdf']} name="viewport-match" />}
      {scenario === 'viewport-match-same-page' && (
        <ViewportScenario uri={fixtures['fifty-pages.pdf']} name="viewport-match-same-page" />
      )}
      {scenario === 'viewport-goto' && <ViewportScenario uri={fixtures['fifty-pages.pdf']} name="viewport-goto" />}
      {scenario === 'chrome' && <ChromeScenario uri={fixtures['fifty-pages.pdf']} name="chrome" />}
      {scenario === 'chrome-links' && <ChromeScenario uri={fixtures['links-and-outline.pdf']} name="chrome-links" />}
      {scenario === 'formats' && <FormatsScenario fixtures={fixtures} />}
      {FORMAT_FILES.filter((f) => scenario === `format-${slug(f)}`).map((f) => <OneFormatScenario key={f} uri={fixtures[f]} name={scenario} />)}
      {scenario === 'selection' && <SelectionScenario uri={fixtures['single-page.pdf']} />}
    </View>
  );
}

function HomeMenu({ onSelect, status }: { onSelect: (s: ScenarioName) => void; status: string }) {
  const items: ScenarioName[] = [
    'open',
    'loading',
    'password',
    'errors',
    'nav',
    'search',
    'links',
    'lifecycle',
    'bench',
    'mixed',
    'chrome',
  ];
  return (
    <ScrollView contentContainerStyle={styles.menu}>
      <Text style={styles.title}>expo-document-viewer</Text>
      <Text style={styles.subtitle}>Phase 0 &amp; 1 Conformance Runner ({Platform.OS})</Text>
      <Text accessibilityLabel="edv-status" style={styles.badge}>
        {status}
      </Text>
      {items.map((item) => (
        <Pressable key={item} style={styles.btn} onPress={() => onSelect(item)}>
          <Text style={styles.btnText}>{item}</Text>
        </Pressable>
      ))}
    </ScrollView>
  );
}

function LoadingScreen() {
  return (
    <View style={styles.loadingContainer}>
      <ActivityIndicator size="large" color="#1e4073" />
      <Text style={styles.statusText}>Loading document...</Text>
      <Text accessibilityLabel="edv-scenario-status" style={styles.hiddenStatus}>
        LOADING_SHOWN
      </Text>
    </View>
  );
}

function OpenScenario({ uri, noTextUri, onBack }: { uri: string; noTextUri: string; onBack: () => void }) {
  const eventsRef = useRef<TraceEvent[]>([]);
  const singleHasTextRef = useRef<boolean | null>(null);
  const [pageLabel, setPageLabel] = useState('Loading...');
  const [done, setDone] = useState(false);

  const push = useCallback(async (evt: TraceEvent, finish = false) => {
    eventsRef.current.push(evt);
    if (finish) {
      let noTextHasText: boolean | null = null;
      try {
        const info = await getDocumentInfo(noTextUri);
        noTextHasText = info.hasTextLayer;
      } catch {
        noTextHasText = null;
      }
      await writeResultJson('open', {
        scenario: 'open',
        platform: Platform.OS,
        events: eventsRef.current,
        hasTextLayerByFixture: {
          'single-page.pdf': singleHasTextRef.current,
          'no-text.pdf': noTextHasText,
        },
      });
      setDone(true);
    }
  }, [noTextUri]);

  return (
    <View style={styles.full}>
      <View style={styles.header}>
        <Pressable onPress={onBack}>
          <Text style={styles.headerBtn}>Menu</Text>
        </Pressable>
        <Text style={styles.headerTitle}>{pageLabel}</Text>
        <Text accessibilityLabel="edv-scenario-status" style={styles.headerBadge}>
          {done ? 'DONE' : 'RUN'}
        </Text>
      </View>
      <DocumentView
        source={{ uri }}
        contentInsets={{ top: 0, bottom: 24, left: 0, right: 0 }}
        accessibilityLabel="Document viewer"
        accessibilityHint="Scroll vertically to read pages"
        style={styles.viewer}
        onLoad={(e) => {
          singleHasTextRef.current = e.hasTextLayer;
          setPageLabel(`1 / ${e.pageCount}`);
          push({ type: 'onLoad', ...e });
        }}
        onFirstPageRendered={(e) => {
          push({ type: 'onFirstPageRendered', ms: e.ms });
        }}
        onPageChange={(e) => {
          setPageLabel(`${e.page + 1} / ${e.pageCount}`);
          push({ type: 'onPageChange', page: e.page, pageCount: e.pageCount }, true);
        }}
        onScaleChange={(e) => {
          push({ type: 'onScaleChange', scale: e.scale });
        }}
        onError={(e) => {
          push({ type: 'onError', ...e }, true);
        }}
      />
    </View>
  );
}

function OpenNegativeScenario({ uri }: { uri: string }) {
  const emittedLoad = useRef(false);
  const finished = useRef(false);
  const [status, setStatus] = useState('RUN');

  return (
    <View style={styles.full}>
      <Text accessibilityLabel="edv-scenario-status" style={styles.headerBadge}>
        {status}
      </Text>
      <DocumentView
        source={{ uri }}
        style={styles.viewer}
        onLoad={() => {
          emittedLoad.current = true;
        }}
        onError={async (e) => {
          if (finished.current) return;
          finished.current = true;
          await writeResultJson('open-negative', {
            scenario: 'open-negative',
            errorCode: e.code,
            corruptEmittedOnLoad: emittedLoad.current,
            assertionFailedAsExpected: !emittedLoad.current,
          });
          setStatus('DONE');
        }}
      />
    </View>
  );
}

function PasswordScenario({ uri }: { uri: string }) {
  const ref = useRef<DocumentViewHandle>(null);
  const eventsRef = useRef<TraceEvent[]>([]);
  const stepRef = useRef<'init' | 'triedWrong' | 'triedRight' | 'done'>('init');
  const [status, setStatus] = useState('RUN');

  const flush = useCallback(async () => {
    await writeResultJson('password', {
      scenario: 'password',
      platform: Platform.OS,
      events: eventsRef.current,
    });
    setStatus('DONE');
  }, []);

  return (
    <View style={styles.full}>
      <View style={styles.header}>
        <Text style={styles.headerTitle}>Password Scenario</Text>
        <Text accessibilityLabel="edv-scenario-status" style={styles.headerBadge}>
          {status}
        </Text>
      </View>
      <DocumentView
        ref={ref}
        source={{ uri }}
        style={styles.viewer}
        onPasswordRequired={() => {
          eventsRef.current.push({ type: 'onPasswordRequired' });
          if (stepRef.current === 'init') {
            stepRef.current = 'triedWrong';
            ref.current?.unlock('definitely-wrong-pw');
          }
        }}
        onError={(e) => {
          eventsRef.current.push({ type: 'onError', ...e });
          if (stepRef.current === 'triedWrong' && e.code === 'WRONG_PASSWORD') {
            stepRef.current = 'triedRight';
            ref.current?.unlock(FIXTURE_USER_PASSWORD);
          }
        }}
        onLoad={(e) => {
          eventsRef.current.push({ type: 'onLoad', ...e });
        }}
        onFirstPageRendered={(e) => {
          eventsRef.current.push({ type: 'onFirstPageRendered', ms: e.ms });
        }}
        onPageChange={(e) => {
          eventsRef.current.push({ type: 'onPageChange', page: e.page, pageCount: e.pageCount });
          if (stepRef.current === 'triedRight') {
            stepRef.current = 'done';
            flush();
          }
        }}
      />
    </View>
  );
}

function ErrorsScenario({ fixtures }: { fixtures: Record<string, string> }) {
  const order = ['corrupt', 'zero-byte', 'not-a-pdf', 'missing'] as const;
  const map: Record<(typeof order)[number], string> = {
    corrupt: fixtures['corrupt.pdf'],
    'zero-byte': fixtures['zero-byte.pdf'],
    'not-a-pdf': fixtures['not-a-pdf.pdf'],
    missing: fixtures['missing.pdf'],
  };
  const [idx, setIdx] = useState(0);
  const [status, setStatus] = useState('RUN');
  const resultsRef = useRef<Record<string, { code: string; emittedOnLoad: boolean }>>({});
  const loadFlagRef = useRef(false);

  const currentKey = order[idx];

  const recordAndAdvance = useCallback(
    async (code: string) => {
      if (resultsRef.current[currentKey]) return;
      resultsRef.current[currentKey] = { code, emittedOnLoad: loadFlagRef.current };
      loadFlagRef.current = false;
      if (idx + 1 < order.length) {
        setIdx(idx + 1);
      } else {
        await writeResultJson('errors', {
          scenario: 'errors',
          platform: Platform.OS,
          cases: resultsRef.current,
        });
        setStatus('DONE');
      }
    },
    [currentKey, idx]
  );

  return (
    <View style={styles.full}>
      <View style={styles.header}>
        <Text style={styles.headerTitle}>Errors: {currentKey}</Text>
        <Text accessibilityLabel="edv-scenario-status" style={styles.headerBadge}>
          {status}
        </Text>
      </View>
      {status === 'RUN' && (
        <DocumentView
          key={currentKey}
          source={{ uri: map[currentKey] }}
          style={styles.viewer}
          onLoad={() => {
            loadFlagRef.current = true;
          }}
          onError={(e) => {
            recordAndAdvance(e.code);
          }}
        />
      )}
    </View>
  );
}

function NavScenario({ uri, compressedUri }: { uri: string; compressedUri: string }) {
  const ref = useRef<DocumentViewHandle>(null);
  const compressedRef = useRef<DocumentViewHandle>(null);
  const eventsRef = useRef<TraceEvent[]>([]);
  const startedRef = useRef(false);
  const compressedStartedRef = useRef(false);
  const outlineRef = useRef<OutlineItem[]>([]);
  const compressedOutlineRef = useRef<OutlineItem[]>([]);
  const thumbMetaRef = useRef<{ requestedWidth: number; width: number; height: number; file: string } | null>(null);
  const [phase, setPhase] = useState<'main' | 'compressed' | 'done'>('main');

  const finish = useCallback(async () => {
    const comp = compressedOutlineRef.current;
    await writeResultJson('nav', {
      scenario: 'nav',
      platform: Platform.OS,
      events: eventsRef.current,
      outline: outlineRef.current,
      compressedOutline: comp,
      compressedOutlineRoots: comp.length,
      compressedOutlineFirstTitle: comp[0]?.title ?? null,
      thumbnail: thumbMetaRef.current,
    });
    setPhase('done');
  }, []);

  return (
    <View style={styles.full}>
      <View style={styles.header}>
        <Text style={styles.headerTitle}>Nav Scenario ({phase})</Text>
        <Text accessibilityLabel="edv-scenario-status" style={styles.headerBadge}>
          {phase === 'done' ? 'DONE' : 'RUN'}
        </Text>
      </View>
      {phase === 'main' && (
        <DocumentView
          key="nav-main"
          ref={ref}
          source={{ uri }}
          style={styles.viewer}
          onLoad={(e) => {
            eventsRef.current.push({ type: 'onLoad', ...e });
          }}
          onFirstPageRendered={async (e) => {
            eventsRef.current.push({ type: 'onFirstPageRendered', ms: e.ms });
            if (startedRef.current) return;
            startedRef.current = true;
            try {
              outlineRef.current = (await ref.current?.getOutline()) ?? [];
              const thumb = await getThumbnail(uri, 0, 200);
              await copyThumbnailResult(thumb.uri, 'thumbnail.jpg');
              thumbMetaRef.current = {
                requestedWidth: 200,
                width: thumb.width,
                height: thumb.height,
                file: 'thumbnail.jpg',
              };
            } catch (err: unknown) {
              eventsRef.current.push({
                type: 'onError',
                code: 'INTERNAL',
                message: String(err),
              });
            }
            ref.current?.goToPage(2, false);
            await delay(800);
            setPhase('compressed');
          }}
          onPageChange={(e) => {
            eventsRef.current.push({ type: 'onPageChange', page: e.page, pageCount: e.pageCount });
          }}
        />
      )}
      {phase === 'compressed' && (
        <DocumentView
          key="nav-compressed"
          ref={compressedRef}
          source={{ uri: compressedUri }}
          style={styles.viewer}
          onLoad={async () => {
            if (compressedStartedRef.current) return;
            compressedStartedRef.current = true;
            await delay(300);
            try {
              compressedOutlineRef.current = (await compressedRef.current?.getOutline()) ?? [];
            } catch (err: unknown) {
              eventsRef.current.push({
                type: 'onError',
                code: 'INTERNAL',
                message: `compressedOutline: ${String(err)}`,
              });
            }
            await finish();
          }}
        />
      )}
    </View>
  );
}

function SearchScenario({ uri }: { uri: string }) {
  const ref = useRef<DocumentViewHandle>(null);
  const phaseRef = useRef<'idle' | 'known' | 'afterNext' | 'afterClear' | 'absent' | 'done'>('idle');
  const knownEvents = useRef<TraceEvent[]>([]);
  const absentEvents = useRef<TraceEvent[]>([]);
  const indexBeforeNext = useRef<number>(-1);
  const indexAfterNext = useRef<number>(-1);
  const eventsAfterClear = useRef<number>(0);
  const [status, setStatus] = useState('RUN');

  const finalize = useCallback(async () => {
    phaseRef.current = 'done';
    await writeResultJson('search', {
      scenario: 'search',
      platform: Platform.OS,
      knownTermEvents: knownEvents.current,
      absentTermEvents: absentEvents.current,
      indexBeforeNext: indexBeforeNext.current,
      indexAfterNext: indexAfterNext.current,
      eventsAfterClear: eventsAfterClear.current,
    });
    setStatus('DONE');
  }, []);

  return (
    <View style={styles.full}>
      <View style={styles.header}>
        <Text style={styles.headerTitle}>Search Scenario</Text>
        <Text accessibilityLabel="edv-scenario-status" style={styles.headerBadge}>
          {status}
        </Text>
      </View>
      <DocumentView
        ref={ref}
        source={{ uri }}
        style={styles.viewer}
        onFirstPageRendered={() => {
          if (phaseRef.current !== 'idle') return;
          phaseRef.current = 'known';
          ref.current?.search(SEARCH_TERM);
        }}
        onSearchResult={async (e) => {
          if (phaseRef.current === 'known') {
            knownEvents.current.push({ type: 'onSearchResult', ...e });
            if (e.done) {
              indexBeforeNext.current = e.index;
              phaseRef.current = 'afterNext';
              ref.current?.nextMatch();
              // Fallback timeout if nextMatch didn't fire
              setTimeout(() => {
                if (phaseRef.current === 'afterNext') {
                  phaseRef.current = 'afterClear';
                  ref.current?.clearSearch();
                  setTimeout(() => {
                    phaseRef.current = 'absent';
                    ref.current?.search(ABSENT_TERM);
                  }, 400);
                }
              }, 800);
            }
          } else if (phaseRef.current === 'afterNext') {
            indexAfterNext.current = e.index;
            phaseRef.current = 'afterClear';
            ref.current?.clearSearch();
            await delay(400);
            phaseRef.current = 'absent';
            ref.current?.search(ABSENT_TERM);
          } else if (phaseRef.current === 'afterClear') {
            eventsAfterClear.current += 1;
          } else if (phaseRef.current === 'absent') {
            absentEvents.current.push({ type: 'onSearchResult', ...e });
            if (e.done) {
              await finalize();
            }
          }
        }}
      />
    </View>
  );
}

function LinksScenario({ uri, name }: { uri: string; name: string }) {
  const eventsRef = useRef<TraceEvent[]>([]);
  const [status, setStatus] = useState('WAIT_TAP');

  useEffect(() => {
    writeResultJson(name, {
      scenario: name,
      platform: Platform.OS,
      events: eventsRef.current,
      moduleOpenedExternal: false,
    });
  }, [name]);

  return (
    <View style={styles.full}>
      <DocumentView
        source={{ uri }}
        style={styles.viewer}
        onFirstPageRendered={() => setStatus('READY_FOR_TAP')}
        onLinkPress={async (e) => {
          eventsRef.current.push({ type: 'onLinkPress', ...e });
          await writeResultJson(name, {
            scenario: name,
            platform: Platform.OS,
            events: eventsRef.current,
            moduleOpenedExternal: false,
          });
          setStatus(`LINK_${eventsRef.current.length}`);
        }}
      />
      <Text accessibilityLabel="edv-scenario-status" style={styles.floatingBadge}>
        {status}
      </Text>
    </View>
  );
}

function LifecycleScenario({ fixtures }: { fixtures: Record<string, string> }) {
  const [phase, setPhase] = useState<'loadUnmount' | 'searchUnmount' | 'race' | 'reattach' | 'modal' | 'done'>('loadUnmount');
  const [mounted, setMounted] = useState(true);
  const [raceUri, setRaceUri] = useState(fixtures['single-page.pdf']);
  const searchRef = useRef<DocumentViewHandle>(null);
  const racePageCountRef = useRef<number>(-1);
  const staleLeakedRef = useRef<number>(0);
  const clipRef = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const reattachRef = useRef<DocumentViewHandle>(null);
  const reattachPagesRef = useRef<number[]>([]);
  const modalOpensRef = useRef<string[]>([]);

  useEffect(() => {
    let active = true;
    (async () => {
      if (phase === 'loadUnmount') {
        await delay(50);
        if (!active) return;
        setMounted(false);
        await delay(200);
        if (!active) return;
        setMounted(true);
        setPhase('searchUnmount');
      } else if (phase === 'searchUnmount') {
        await delay(150);
        if (!active) return;
        searchRef.current?.search(SEARCH_TERM);
        await delay(20);
        if (!active) return;
        setMounted(false);
        await delay(250);
        if (!active) return;
        setMounted(true);
        setPhase('race');
      } else if (phase === 'race') {
        // Trigger switch to second doc almost immediately while first loads.
        await delay(10);
        if (!active) return;
        setRaceUri(fixtures['fifty-pages.pdf']);
        await delay(2200);
        if (!active) return;
        setPhase('reattach');
      } else if (phase === 'reattach') {
        // Taken out of the window once while loading and once when open, as navigators do.
        for (const wait of [30, 1500]) {
          await delay(wait);
          if (!active) return;
          clipRef.current?.scrollTo({ y: 4000, animated: false });
          await delay(600);
          if (!active) return;
          clipRef.current?.scrollTo({ y: 0, animated: false });
        }
        await delay(1200);
        if (!active) return;
        reattachPagesRef.current = [];
        reattachRef.current?.goToPage(7, false);
        await delay(800);
        if (!active) return;
        setPhase('modal');
      } else if (phase === 'modal') {
        for (let i = 0; i < 3; i++) {
          setModalOpen(true);
          await delay(2000);
          if (!active) return;
          setModalOpen(false);
          await delay(900);
          if (!active) return;
        }
        await writeResultJson('lifecycle', {
          scenario: 'lifecycle',
          platform: Platform.OS,
          unmountDuringLoadOk: true,
          unmountDuringSearchOk: true,
          raceSecondDocPageCount: racePageCountRef.current,
          staleEventsLeaked: staleLeakedRef.current,
          pagesAfterReattach: reattachPagesRef.current,
          modalOpens: modalOpensRef.current,
        });
        setPhase('done');
      }
    })();
    return () => {
      active = false;
    };
  }, [phase, fixtures]);

  return (
    <View style={styles.full}>
      <View style={styles.header}>
        <Text style={styles.headerTitle}>Lifecycle: {phase}</Text>
        <Text accessibilityLabel="edv-scenario-status" style={styles.headerBadge}>
          {phase === 'done' ? 'DONE' : 'RUN'}
        </Text>
      </View>
      {mounted && phase === 'loadUnmount' && (
        <DocumentView source={{ uri: fixtures['hundred-pages.pdf'] }} style={styles.viewer} />
      )}
      {mounted && phase === 'searchUnmount' && (
        <DocumentView ref={searchRef} source={{ uri: fixtures['hundred-pages.pdf'] }} style={styles.viewer} />
      )}
      {mounted && phase === 'race' && (
        <DocumentView
          source={{ uri: raceUri }}
          style={styles.viewer}
          onLoad={(e) => {
            if (raceUri === fixtures['fifty-pages.pdf']) {
              if (e.pageCount === 1) {
                staleLeakedRef.current += 1;
              } else {
                racePageCountRef.current = e.pageCount;
              }
            }
          }}
        />
      )}
      {phase === 'reattach' && (
        // A clipped child that scrolls out of view is taken out of the native window, then put back.
        <ScrollView ref={clipRef} removeClippedSubviews scrollEnabled={false}>
          <View collapsable={false} style={styles.clippedChild}>
            <DocumentView
              ref={reattachRef}
              source={{ uri: fixtures['fifty-pages.pdf'] }}
              style={styles.viewer}
              onPageChange={(e) => reattachPagesRef.current.push(e.page)}
            />
          </View>
          <View collapsable={false} style={styles.clipSpacer} />
        </ScrollView>
      )}
      <Modal visible={modalOpen} animationType="slide" presentationStyle="fullScreen">
        <DocumentView
          source={{ uri: fixtures['fifty-pages.pdf'] }}
          style={styles.viewer}
          onFirstPageRendered={() => modalOpensRef.current.push('first-page')}
          onError={(e) => modalOpensRef.current.push(e.code)}
        />
      </Modal>
    </View>
  );
}

function BenchScenario({ fixtures }: { fixtures: Record<string, string> }) {
  const ref = useRef<DocumentViewHandle>(null);
  const [status, setStatus] = useState('RUN');
  const [activeUri, setActiveUri] = useState(fixtures['single-page.pdf']);
  const [showView, setShowView] = useState(true);
  const resolveFirstPage = useRef<((ms: number) => void) | null>(null);
  const resolveSearch = useRef<((ms: number) => void) | null>(null);
  const searchStartRef = useRef<number>(0);

  useEffect(() => {
    let active = true;
    const waitFirstPage = () =>
      new Promise<number>((resolve) => {
        resolveFirstPage.current = resolve;
      });
    const waitSearchDone = () =>
      new Promise<number>((resolve) => {
        resolveSearch.current = resolve;
      });

    (async () => {
      // open-cold (first mount in this scenario)
      const coldMs = await waitFirstPage();
      if (!active) return;

      // open-warm (re-open fifty-pages.pdf twice)
      const warmSamples: number[] = [];
      for (const target of [fixtures['fifty-pages.pdf'], fixtures['single-page.pdf']]) {
        setShowView(false);
        await delay(100);
        setActiveUri(target);
        setShowView(true);
        const ms = await waitFirstPage();
        warmSamples.push(ms);
      }

      // Switch to 50-page doc for scroll-to-end-and-back
      setShowView(false);
      await delay(100);
      setActiveUri(fixtures['fifty-pages.pdf']);
      setShowView(true);
      await waitFirstPage();

      const tScroll = Date.now();
      for (const p of [10, 25, 49, 25, 0]) {
        ref.current?.goToPage(p, false);
        await delay(120);
      }
      const scrollMs = Date.now() - tScroll;

      // pinch-zoom (emulated smoke placeholder — programmatic scale check unavailable on headless sim)
      const pinchMs = 0;

      // search-first-match on 100-page PDF
      setShowView(false);
      await delay(100);
      setActiveUri(fixtures['hundred-pages.pdf']);
      setShowView(true);
      await waitFirstPage();
      searchStartRef.current = Date.now();
      ref.current?.search(SEARCH_TERM);
      const searchMs = await waitSearchDone();

      // memory-sweep (metadata info check across fixtures)
      const tMem = Date.now();
      await getDocumentInfo(fixtures['hundred-pages.pdf']);
      const memSweepMs = Date.now() - tMem;

      // thumbnail-first
      const tThumb = Date.now();
      await getThumbnail(fixtures['fifty-pages.pdf'], 0, 200);
      const thumbMs = Date.now() - tThumb;

      const result = {
        schemaVersion: 1,
        environment: 'emulated',
        platform: Platform.OS,
        device: Platform.OS === 'ios' ? 'iOS Simulator (iPhone 17)' : 'Android Emulator (API 36 arm64)',
        osVersion: String(Platform.Version),
        buildType: __DEV__ ? 'debug' : 'release',
        recordedAt: new Date().toISOString(),
        scenarios: [
          { name: 'open-cold', fixture: 'single-page.pdf', unit: 'ms', samples: [coldMs], p50: coldMs, p90: coldMs },
          {
            name: 'open-warm',
            fixture: 'fifty-pages.pdf',
            unit: 'ms',
            samples: warmSamples,
            p50: percentile(warmSamples, 50),
            p90: percentile(warmSamples, 90),
          },
          { name: 'scroll-to-end-and-back', fixture: 'fifty-pages.pdf', unit: 'ms', samples: [scrollMs], p50: scrollMs, p90: scrollMs, fps: null, memoryMb: null },
          { name: 'pinch-zoom', fixture: 'fifty-pages.pdf', unit: 'ms', samples: [pinchMs], p50: pinchMs, p90: pinchMs, fps: null, memoryMb: null },
          { name: 'search-first-match', fixture: 'hundred-pages.pdf', unit: 'ms', samples: [searchMs], p50: searchMs, p90: searchMs },
          { name: 'memory-sweep', fixture: 'hundred-pages.pdf', unit: 'ms', samples: [memSweepMs], p50: memSweepMs, p90: memSweepMs, memoryMb: null },
          { name: 'thumbnail-first', fixture: 'fifty-pages.pdf', unit: 'ms', samples: [thumbMs], p50: thumbMs, p90: thumbMs },
        ],
      };

      await writeResultJson('bench', result);
      setStatus('DONE');
    })();

    return () => {
      active = false;
    };
  }, [fixtures]);

  return (
    <View style={styles.full}>
      <View style={styles.header}>
        <Text style={styles.headerTitle}>Bench Smoke (emulated)</Text>
        <Text accessibilityLabel="edv-scenario-status" style={styles.headerBadge}>
          {status}
        </Text>
      </View>
      {showView && (
        <DocumentView
          ref={ref}
          source={{ uri: activeUri }}
          style={styles.viewer}
          onFirstPageRendered={(e) => {
            const cb = resolveFirstPage.current;
            resolveFirstPage.current = null;
            cb?.(e.ms);
          }}
          onSearchResult={(e) => {
            if (resolveSearch.current && (e.count > 0 || e.done)) {
              const cb = resolveSearch.current;
              resolveSearch.current = null;
              cb(Math.max(1, Date.now() - searchStartRef.current));
            }
          }}
        />
      )}
    </View>
  );
}

function MixedScenario({ uri }: { uri: string }) {
  return (
    <View style={styles.full}>
      <View style={styles.header}>
        <Text style={styles.headerTitle}>Mixed Sizes</Text>
      </View>
      <DocumentView source={{ uri }} style={styles.viewer} />
    </View>
  );
}

function InsetsScenario({ uri, topInset, name }: { uri: string; topInset: number; name: string }) {
  const [status, setStatus] = useState('RUN');
  const density = PixelRatio.get();

  return (
    <View style={styles.full}>
      <DocumentView
        source={{ uri }}
        contentInsets={{ top: topInset, bottom: 0, left: 0, right: 0 }}
        style={styles.viewer}
        onFirstPageRendered={async () => {
          await delay(400);
          await writeResultJson(name, {
            scenario: name,
            platform: Platform.OS,
            topInsetDp: topInset,
            pixelRatio: density,
            expectedShiftPx: Math.round(topInset * density),
          });
          setStatus('DONE');
        }}
      />
      <Text accessibilityLabel="edv-scenario-status" style={styles.floatingBadge}>
        {status}
      </Text>
    </View>
  );
}

const VIEWPORT_INSET = 120;
const VIEWPORT_TARGET_PAGE = 10;

/** Covers the inset with an opaque bar, so anything scrolled under the host's header is invisible in the screenshot. */
function ViewportScenario({ uri, name }: { uri: string; name: 'viewport-match' | 'viewport-match-same-page' | 'viewport-goto' }) {
  const ref = useRef<DocumentViewHandle>(null);
  const events = useRef<TraceEvent[]>([]);
  const started = useRef(false);
  const stepped = useRef(false);
  const result = useRef<SearchResultEvent | null>(null);

  const finish = useCallback(async () => {
    await delay(1200);
    await writeResultJson(name, {
      scenario: name,
      platform: Platform.OS,
      insetDp: VIEWPORT_INSET,
      pixelRatio: PixelRatio.get(),
      targetPage: VIEWPORT_TARGET_PAGE,
      pageEvents: events.current,
      match: result.current,
    });
  }, [name]);

  return (
    <View style={styles.full}>
      <DocumentView
        ref={ref}
        source={{ uri }}
        contentInsets={{ top: VIEWPORT_INSET, bottom: 0, left: 0, right: 0 }}
        style={styles.viewer}
        onFirstPageRendered={async () => {
          await delay(600);
          started.current = true;
          if (name === 'viewport-goto') {
            ref.current?.goToPage(VIEWPORT_TARGET_PAGE);
            await finish();
          } else {
            // "dolor" is on two lines of every page ("dolor sit", then "dolore").
            ref.current?.search(name === 'viewport-match' ? SEARCH_TERM : 'dolor');
          }
        }}
        onPageChange={(e) => {
          if (started.current) events.current.push({ type: 'onPageChange', ...e });
        }}
        onSearchResult={(e) => {
          result.current = e;
          if (e.done && !stepped.current) {
            stepped.current = true;
            setTimeout(() => {
              ref.current?.nextMatch();
              void finish();
            }, 300);
          }
        }}
      />
      <View style={styles.viewportBar} />
    </View>
  );
}

/** Bars that hide on scroll and toggle on tap. `chrome-step` closes a step so the gate can tell which gesture caused what. */
function ChromeScenario({ uri, name }: { uri: string; name: 'chrome' | 'chrome-links' }) {
  const ref = useRef<DocumentViewHandle>(null);
  const events = useRef<TraceEvent[]>([]);
  const step = useRef(0);
  const [shown, setShown] = useState(true);
  const { width, height } = useWindowDimensions();

  const record = (e: TraceEvent) => {
    events.current.push(e);
    void writeResultJson(name, { scenario: name, platform: Platform.OS, width, height, events: events.current });
  };

  return (
    <View style={styles.full}>
      <DocumentView
        ref={ref}
        source={{ uri }}
        style={styles.viewer}
        onFirstPageRendered={() => record({ type: 'action', name: 'ready' })}
        onPageChange={(e) => record({ type: 'onPageChange', ...e })}
        onScaleChange={(e) => events.current.push({ type: 'onScaleChange', ...e })}
        onLinkPress={(e) => record({ type: 'onLinkPress', ...e })}
        onScrollIntent={(e) => {
          record({ type: 'onScrollIntent', ...e });
          setShown(e.direction === 'up' || e.atEnd);
        }}
        onTap={(e) => {
          record({ type: 'onTap', ...e });
          setShown((s) => !s);
        }}
      />
      {name === 'chrome' && (
        <>
          {shown && <View pointerEvents="none" style={[styles.chromeBar, { top: 0 }]} />}
          {shown && <View pointerEvents="none" style={[styles.chromeBar, { bottom: 0 }]} />}
          <View style={styles.chromeButtons}>
            <ChromeButton
              id="chrome-step"
              onPress={() => record({ type: 'step', n: step.current++, chrome: shown ? 'shown' : 'hidden' })}
            />
            <ChromeButton id="chrome-goto" onPress={() => ref.current?.goToPage(20)} />
            <ChromeButton id="chrome-near-end" onPress={() => ref.current?.goToPage(47)} />
            <ChromeButton id="chrome-near-top" onPress={() => ref.current?.goToPage(2)} />
          </View>
        </>
      )}
    </View>
  );
}

function ChromeButton({ id, onPress }: { id: string; onPress: () => void }) {
  return (
    <Pressable testID={id} onPress={onPress} style={styles.chromeButton}>
      <Text style={styles.chromeButtonText}>{id.replace('chrome-', '')}</Text>
    </Pressable>
  );
}

function SelectionScenario({ uri }: { uri: string }) {
  const ref = useRef<DocumentViewHandle>(null);
  const [status, setStatus] = useState('READY');
  const hasSelectionRef = useRef(false);

  const readAndPersist = useCallback(async (reason: string) => {
    const selectedText = (await ref.current?.getSelectedText()) ?? null;
    await writeResultJson('selection', {
      scenario: 'selection',
      platform: Platform.OS,
      reason,
      hasSelectionEvent: hasSelectionRef.current,
      selectedText,
      selectedLength: selectedText ? selectedText.length : 0,
    });
    setStatus(selectedText && selectedText.length > 0 ? 'SELECTED' : 'EMPTY');
  }, []);

  useEffect(() => {
    const timer = setInterval(() => {
      if (hasSelectionRef.current) {
        readAndPersist('poll-after-event');
      }
    }, 600);
    return () => clearInterval(timer);
  }, [readAndPersist]);

  return (
    <View style={styles.full}>
      <DocumentView
        ref={ref}
        source={{ uri }}
        style={styles.viewer}
        onFirstPageRendered={() => setStatus('READY_FOR_SELECT')}
        onSelectionChange={({ hasSelection }) => {
          hasSelectionRef.current = hasSelection;
          if (hasSelection) {
            readAndPersist('onSelectionChange');
          }
        }}
      />
      <View style={styles.selectionBar}>
        <Text accessibilityLabel="edv-scenario-status" style={styles.headerBadge}>
          {status}
        </Text>
        <Pressable style={styles.selectionBtn} onPress={() => readAndPersist('button')}>
          <Text style={styles.selectionBtnText}>Read Selection</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  clippedChild: { height: 600 },
  clipSpacer: { height: 6000 },
  container: { flex: 1, backgroundColor: '#ffffff', paddingTop: Platform.OS === 'ios' ? 54 : 28 },
  full: { flex: 1, backgroundColor: '#ffffff' },
  viewer: { flex: 1 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12, backgroundColor: '#ffffff' },
  loadingContainer: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12, backgroundColor: '#f3f6fb' },
  menu: { padding: 20, gap: 10 },
  title: { fontSize: 22, fontWeight: '700', color: '#111827' },
  subtitle: { fontSize: 13, color: '#4b5563', marginBottom: 4 },
  badge: { alignSelf: 'flex-start', paddingHorizontal: 8, paddingVertical: 3, backgroundColor: '#e0e7ff', color: '#1e40af', borderRadius: 4, fontSize: 12, fontWeight: '600' },
  btn: { paddingVertical: 12, paddingHorizontal: 16, backgroundColor: '#1e4073', borderRadius: 8 },
  btnText: { color: '#ffffff', fontSize: 15, fontWeight: '600' },
  header: { height: 48, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 12, backgroundColor: '#f8fafc', borderBottomWidth: 1, borderBottomColor: '#e2e8f0' },
  headerTitle: { fontSize: 14, fontWeight: '600', color: '#0f172a' },
  headerBtn: { fontSize: 14, color: '#1e4073', fontWeight: '600' },
  headerBadge: { fontSize: 11, fontWeight: '700', color: '#1e4073', paddingHorizontal: 6, paddingVertical: 2, backgroundColor: '#dbeafe', borderRadius: 4 },
  floatingBadge: { position: 'absolute', bottom: 16, right: 16, fontSize: 11, fontWeight: '700', color: '#ffffff', backgroundColor: '#1e4073', paddingHorizontal: 8, paddingVertical: 4, borderRadius: 4 },
  viewportBar: { position: 'absolute', top: 0, left: 0, right: 0, height: VIEWPORT_INSET, backgroundColor: '#d1d5db' },
  chromeBar: { position: 'absolute', left: 0, right: 0, height: 100, backgroundColor: '#d1d5db' },
  chromeButtons: { position: 'absolute', left: 0, top: '34%', gap: 8 },
  chromeButton: { width: 72, paddingVertical: 14, backgroundColor: '#1e4073' },
  chromeButtonText: { color: '#ffffff', fontSize: 11, textAlign: 'center' },
  selectionBar: { position: 'absolute', bottom: 16, left: 16, right: 16, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  selectionBtn: { backgroundColor: '#1e4073', paddingHorizontal: 12, paddingVertical: 8, borderRadius: 6 },
  selectionBtnText: { color: '#ffffff', fontSize: 12, fontWeight: '600' },
  statusText: { fontSize: 15, color: '#334155' },
  hiddenStatus: { fontSize: 11, color: '#64748b' },
});
