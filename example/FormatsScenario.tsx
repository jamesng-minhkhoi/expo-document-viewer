import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Platform, StyleSheet, Text, View } from 'react-native';

import { DocumentView, clearConvertedFiles, getDocumentInfo, getThumbnail, type DocumentViewHandle, type LoadEvent } from 'expo-document-viewer';
import { copyThumbnailResult, writeResultJson } from './fixtures';

export const FORMAT_FILES = [
  'photo-rotated.jpg', 'clear.png', 'photo.heic', 'photo.webp', 'moving.gif', 'notes.txt', 'notes-utf16.txt', 'notes-1252.txt', 'table.csv',
  'letter.rtf', 'report.docx', 'sheet.xlsx', 'old-word.doc', 'slides.pptx', 'broken.docx', 'unknown.bin',
];
/** A second open of the same file must come from the saved copy. */
const RUNS = [...FORMAT_FILES, 'report.docx#again'];
export const slug = (file: string) => file.replace(/\W/g, '-');

type Case = { load?: LoadEvent; firstPageMs?: number; count?: number; error?: string; info?: unknown; thumbnail?: { width: number; height: number } | string };

/** Opens every non-PDF fixture in one mounted view, as a host that swaps its source would. */
export function FormatsScenario({ fixtures }: { fixtures: Record<string, string> }) {
  const ref = useRef<DocumentViewHandle>(null);
  // Copies saved by an earlier run would hide a broken conversion.
  const [index, setIndex] = useState(-1);
  useEffect(() => { void clearConvertedFiles().then(() => setIndex(0)); }, []);
  const cases = useRef<Record<string, Case>>({});
  const name = RUNS[index];
  const uri = name && fixtures[name.replace('#again', '')];

  const finish = useCallback(async (result: Case) => {
    if (cases.current[name]?.load && result.error) return;
    cases.current[name] = { ...cases.current[name], ...result };
    try {
      cases.current[name].info = await getDocumentInfo(uri);
      const { uri: thumb, width, height } = await getThumbnail(uri, 0, 200);
      cases.current[name].thumbnail = { width, height };
      await copyThumbnailResult(thumb, `${slug(name)}.jpg`);
    } catch (e) {
      cases.current[name].thumbnail = (e as { code: string }).code;
    }
    await writeResultJson(index + 1 < RUNS.length ? 'formats-partial' : 'formats', { scenario: 'formats', platform: Platform.OS, cases: cases.current });
    setIndex(index + 1);
  }, [index, name, uri]);

  return (
    <View style={styles.full}>
      <Text accessibilityLabel="edv-scenario-status">{name ?? (index < 0 ? 'CLEARING' : 'DONE')}</Text>
      {uri ? (
        <DocumentView
          ref={ref}
          source={{ uri }}
          style={styles.full}
          onLoad={(load) => { cases.current[name] = { load }; }}
          onFirstPageRendered={({ ms }) => {
            cases.current[name] = { ...cases.current[name], firstPageMs: ms };
            ref.current?.search('QUARTZNEEDLE');
          }}
          onSearchResult={(e) => { if (e.done) void finish({ count: e.count }); }}
          onError={(e) => void finish({ error: e.code })}
        />
      ) : null}
    </View>
  );
}

/** One file on its own, for screenshots. */
export function OneFormatScenario({ uri, name }: { uri: string; name: string }) {
  return (
    <View style={styles.full}>
      <DocumentView
        source={{ uri }}
        style={styles.full}
        contentInsets={{ top: 60, bottom: 0, left: 0, right: 0 }}
        onFirstPageRendered={(e) => void writeResultJson(name, { scenario: name, ...e })}
        onError={(e) => void writeResultJson(name, { scenario: name, ...e })}
      />
    </View>
  );
}

const styles = StyleSheet.create({ full: { flex: 1, backgroundColor: '#fff' } });
