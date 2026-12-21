import { OpenEventGate, normalizeErrorCode, stripOpenId } from '../eventFilter';

describe('OpenEventGate', () => {
  it('emits events for the initial openId and drops older openIds', () => {
    const gate = new OpenEventGate();
    expect(gate.shouldEmit(1)).toBe(true);
    expect(gate.shouldEmit(1)).toBe(true);
    expect(gate.shouldEmit(2)).toBe(true);
    expect(gate.shouldEmit(1)).toBe(false);
    expect(gate.shouldEmit(0)).toBe(false);
    expect(gate.shouldEmit(2)).toBe(true);
  });

  it('drops all events after unmount', () => {
    const gate = new OpenEventGate();
    expect(gate.shouldEmit(1)).toBe(true);
    gate.unmount();
    expect(gate.shouldEmit(1)).toBe(false);
    expect(gate.shouldEmit(2)).toBe(false);
    expect(gate.shouldEmit(undefined)).toBe(false);
  });

  it('allows new openId after markSourceChanged', () => {
    const gate = new OpenEventGate();
    expect(gate.shouldEmit(5)).toBe(true);
    gate.markSourceChanged();
    expect(gate.currentOpenId).toBeNull();
    expect(gate.shouldEmit(6)).toBe(true);
    expect(gate.shouldEmit(5)).toBe(false);
  });

  it('drops stale openId arriving after markSourceChanged before new openId emits', () => {
    const gate = new OpenEventGate(1);
    // Source changes before openId=1 delivers any event across the bridge.
    gate.markSourceChanged();
    expect(gate.shouldEmit(1)).toBe(false);
    expect(gate.shouldEmit(2)).toBe(true);
    expect(gate.shouldEmit(1)).toBe(false);
  });
});

describe('stripOpenId', () => {
  it('removes openId without mutating payload fields', () => {
    const out = stripOpenId({ openId: 7, pageCount: 3, hasTextLayer: true });
    expect(out).toEqual({ pageCount: 3, hasTextLayer: true });
    expect('openId' in out).toBe(false);
  });
});

describe('normalizeErrorCode', () => {
  it('keeps valid closed-set error codes', () => {
    expect(normalizeErrorCode('FILE_NOT_FOUND')).toBe('FILE_NOT_FOUND');
    expect(normalizeErrorCode('NOT_A_PDF')).toBe('NOT_A_PDF');
    expect(normalizeErrorCode('WRONG_PASSWORD')).toBe('WRONG_PASSWORD');
    expect(normalizeErrorCode('UNSUPPORTED_FEATURE')).toBe('UNSUPPORTED_FEATURE');
  });

  it('maps unknown codes to INTERNAL', () => {
    expect(normalizeErrorCode('SOMETHING_ELSE')).toBe('INTERNAL');
    expect(normalizeErrorCode(null)).toBe('INTERNAL');
    expect(normalizeErrorCode(42)).toBe('INTERNAL');
  });
});
