import {
  _setNativeModuleForTesting,
  getDocumentInfo,
  getThumbnail,
} from '../ExpoDocumentViewerModule';
import { ViewerError } from '../types';

const converter = { identify: jest.fn(), imageToPdf: jest.fn(), readText: jest.fn(), unpack: jest.fn(), htmlToPdf: jest.fn(), clearConvertedFiles: jest.fn() };

describe('module-level API', () => {
  afterEach(() => {
    _setNativeModuleForTesting(undefined);
  });

  it('passes arguments to native getDocumentInfo and returns result', async () => {
    const mockInfo = { pageCount: 2, pageSizes: [{ w: 612, h: 792 }, { w: 612, h: 792 }], hasTextLayer: true };
    const fn = jest.fn().mockResolvedValue(mockInfo);
    _setNativeModuleForTesting({ ...converter, getDocumentInfo: fn, getThumbnail: jest.fn() });

    const res = await getDocumentInfo('file:///tmp/a.pdf', 'pw');
    expect(fn).toHaveBeenCalledWith('file:///tmp/a.pdf', 'pw');
    expect(res).toEqual(mockInfo);
  });

  it('rejects empty URI with FILE_NOT_FOUND without touching native', async () => {
    const fn = jest.fn();
    _setNativeModuleForTesting({ ...converter, getDocumentInfo: fn, getThumbnail: fn });
    await expect(getDocumentInfo('')).rejects.toMatchObject({ code: 'FILE_NOT_FOUND' });
    expect(fn).not.toHaveBeenCalled();
  });

  it('wraps native errors into ViewerError preserving closed-set code', async () => {
    const err = Object.assign(new Error('Invalid PDF'), { code: 'NOT_A_PDF' });
    _setNativeModuleForTesting({
      ...converter,
      identify: jest.fn().mockRejectedValue(err),
      getDocumentInfo: jest.fn().mockRejectedValue(err),
      getThumbnail: jest.fn(),
    });
    await expect(getDocumentInfo('file:///tmp/bad.pdf')).rejects.toBeInstanceOf(ViewerError);
    await expect(getDocumentInfo('file:///tmp/bad.pdf')).rejects.toMatchObject({
      code: 'NOT_A_PDF',
      message: 'Invalid PDF',
    });
  });

  it('validates thumbnail page and width and rounds width', async () => {
    const thumbFn = jest.fn().mockResolvedValue({ uri: 'file:///cache/t.jpg', width: 200, height: 259 });
    _setNativeModuleForTesting({ ...converter, getDocumentInfo: jest.fn(), getThumbnail: thumbFn });

    await expect(getThumbnail('file:///a.pdf', -1, 200)).rejects.toMatchObject({ code: 'INTERNAL' });
    await expect(getThumbnail('file:///a.pdf', 0, 0)).rejects.toMatchObject({ code: 'INTERNAL' });

    const out = await getThumbnail('file:///a.pdf', 0, 199.6);
    expect(thumbFn).toHaveBeenCalledWith('file:///a.pdf', 0, 200, null);
    expect(out.width).toBe(200);
  });

  it('reads other file types through their converted copy, and PDFs directly', async () => {
    const info = { pageCount: 1, pageSizes: [], hasTextLayer: false };
    const notPdf = Object.assign(new Error('x'), { code: 'NOT_A_PDF' });
    const fn = jest.fn((uri: string) => (uri.endsWith('.pdf') ? Promise.resolve(info) : Promise.reject(notPdf)));
    const identify = jest.fn().mockResolvedValue({ format: 'image', key: 'k', pdfUri: 'file:///cache/k.pdf' });
    _setNativeModuleForTesting({ ...converter, identify, getDocumentInfo: fn, getThumbnail: jest.fn() });

    await expect(getDocumentInfo('file:///a.pdf')).resolves.toEqual(info);
    expect(identify).not.toHaveBeenCalled();
    await expect(getDocumentInfo('file:///a.jpg')).resolves.toEqual(info);
    expect(fn).toHaveBeenLastCalledWith('file:///cache/k.pdf', null);
  });
});
