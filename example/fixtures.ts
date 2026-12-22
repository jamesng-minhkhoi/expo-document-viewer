import { Asset } from 'expo-asset';
import * as FileSystem from 'expo-file-system/legacy';

const FIXTURE_MODULES: Record<string, number> = {
  'single-page.pdf': require('./assets/fixtures/single-page.pdf'),
  'fifty-pages.pdf': require('./assets/fixtures/fifty-pages.pdf'),
  'hundred-pages.pdf': require('./assets/fixtures/hundred-pages.pdf'),
  'protected.pdf': require('./assets/fixtures/protected.pdf'),
  'links-and-outline.pdf': require('./assets/fixtures/links-and-outline.pdf'),
  'compressed-outline.pdf': require('./assets/fixtures/compressed-outline.pdf'),
  'mixed-sizes.pdf': require('./assets/fixtures/mixed-sizes.pdf'),
  'no-text.pdf': require('./assets/fixtures/no-text.pdf'),
  'corrupt.pdf': require('./assets/fixtures/corrupt.pdf'),
  'zero-byte.pdf': require('./assets/fixtures/zero-byte.pdf'),
  'not-a-pdf.pdf': require('./assets/fixtures/not-a-pdf.pdf'),
  'photo-rotated.jpg': require('./assets/fixtures/photo-rotated.jpg'),
  'clear.png': require('./assets/fixtures/clear.png'),
  'photo.heic': require('./assets/fixtures/photo.heic'),
  'photo.webp': require('./assets/fixtures/photo.webp'),
  'moving.gif': require('./assets/fixtures/moving.gif'),
  'notes.txt': require('./assets/fixtures/notes.txt'),
  'notes-utf16.txt': require('./assets/fixtures/notes-utf16.txt'),
  'notes-1252.txt': require('./assets/fixtures/notes-1252.txt'),
  'table.csv': require('./assets/fixtures/table.csv'),
  'letter.rtf': require('./assets/fixtures/letter.rtf'),
  'report.docx': require('./assets/fixtures/report.docx'),
  'sheet.xlsx': require('./assets/fixtures/sheet.xlsx'),
  'old-word.doc': require('./assets/fixtures/old-word.doc'),
  'slides.pptx': require('./assets/fixtures/slides.pptx'),
  'broken.docx': require('./assets/fixtures/broken.docx'),
  'unknown.bin': require('./assets/fixtures/unknown.bin'),
};

export const RESULTS_DIR = `${FileSystem.documentDirectory}edv-results/`;
export const FIXTURES_DIR = `${FileSystem.documentDirectory}fixtures/`;

let prepared = false;

export async function ensureFixtures(): Promise<Record<string, string>> {
  await FileSystem.makeDirectoryAsync(FIXTURES_DIR, { intermediates: true });
  await FileSystem.makeDirectoryAsync(RESULTS_DIR, { intermediates: true });

  const uris: Record<string, string> = {};
  for (const [name, mod] of Object.entries(FIXTURE_MODULES)) {
    const dest = `${FIXTURES_DIR}${name}`;
    if (!prepared) {
      const asset = Asset.fromModule(mod);
      await asset.downloadAsync();
      const sourceUri = asset.localUri ?? asset.uri;
      const existing = await FileSystem.getInfoAsync(dest);
      if (existing.exists) {
        await FileSystem.deleteAsync(dest, { idempotent: true });
      }
      await FileSystem.copyAsync({ from: sourceUri, to: dest });
    }
    uris[name] = dest;
  }
  prepared = true;
  // Intentionally non-existent file for FILE_NOT_FOUND test.
  uris['missing.pdf'] = `${FIXTURES_DIR}does-not-exist-404.pdf`;
  return uris;
}

export async function writeResultJson(name: string, payload: unknown): Promise<string> {
  await FileSystem.makeDirectoryAsync(RESULTS_DIR, { intermediates: true });
  const dest = `${RESULTS_DIR}${name}.json`;
  await FileSystem.writeAsStringAsync(dest, JSON.stringify(payload, null, 2));
  return dest;
}

export async function copyThumbnailResult(srcUri: string, filename = 'thumbnail.jpg'): Promise<string> {
  await FileSystem.makeDirectoryAsync(RESULTS_DIR, { intermediates: true });
  const dest = `${RESULTS_DIR}${filename}`;
  const info = await FileSystem.getInfoAsync(dest);
  if (info.exists) {
    await FileSystem.deleteAsync(dest, { idempotent: true });
  }
  await FileSystem.copyAsync({ from: srcUri, to: dest });
  return dest;
}
