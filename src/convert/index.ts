import { docxToHtml } from './docx';
import { wrapHtml, type HtmlPages, type PageSetup } from './html';
import { rtfToHtml } from './rtf';
import { csvToHtml, textToHtml } from './text';
import { xlsxToHtml } from './xlsx';
import type { DocumentFormat } from '../types';

export type PreparedDocument = { uri: string; format: DocumentFormat; truncated: boolean };

/** What native reports about a file after reading its first bytes. */
export type Identified = {
  format: DocumentFormat;
  /** Names this version of this file in the cache. */
  key: string;
  /** The PDF from an earlier open, when it is still there. */
  pdfUri?: string | null;
  truncated?: boolean;
};

export interface NativeConverter {
  identify(uri: string): Promise<Identified>;
  imageToPdf(uri: string, key: string): Promise<string>;
  /** RTF comes back as one character per byte. */
  readText(uri: string, format: string): Promise<{ text: string; truncated: boolean }>;
  /** The XML parts by path. Pictures go to a working folder named by `key`. */
  unpack(uri: string, key: string): Promise<Record<string, string>>;
  htmlToPdf(html: string, key: string, page: PageSetup, truncated: boolean): Promise<string>;
}

async function toHtml(native: NativeConverter, uri: string, { format, key }: Identified): Promise<HtmlPages> {
  if (format === 'docx' || format === 'xlsx') {
    const files = await native.unpack(uri, key);
    return format === 'docx' ? docxToHtml(files) : xlsxToHtml(files);
  }
  const { text, truncated } = await native.readText(uri, format);
  const pages = format === 'rtf' ? rtfToHtml(text) : format === 'csv' ? csvToHtml(text) : textToHtml(text);
  return { ...pages, truncated: pages.truncated || truncated };
}

const running = new Map<string, Promise<PreparedDocument>>();

/** Returns a PDF the engine can open. Callers asking for the same file at once share one conversion. */
export function preparePdf(native: NativeConverter, uri: string): Promise<PreparedDocument> {
  const current = running.get(uri);
  if (current) return current;
  const job = (async (): Promise<PreparedDocument> => {
    const file = await native.identify(uri);
    const { format, key } = file;
    if (format === 'pdf') return { uri, format, truncated: false };
    if (file.pdfUri) return { uri: file.pdfUri, format, truncated: !!file.truncated };
    if (format === 'image' || format === 'gif') return { uri: await native.imageToPdf(uri, key), format, truncated: false };
    const { body, page, truncated } = await toHtml(native, uri, file);
    return { uri: await native.htmlToPdf(wrapHtml(body), key, page, truncated), format, truncated };
  })();
  running.set(uri, job);
  const done = () => running.delete(uri);
  job.then(done, done);
  return job;
}
