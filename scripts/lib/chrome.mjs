// Judges the chrome gates: real swipes and taps, split into steps by the example app's step button.
// Used by run-chrome.mjs and recomputed by verify.mjs from the hashed trace.

/** Steps in the order run-chrome.mjs performs them. */
export const CHROME_STEPS = [
  'swipe-down', 'swipe-down-again', 'swipe-up', 'tap', 'goto', 'swipe-down-after-goto', 'to-end', 'back-to-top', 'double-tap', 'double-tap-back',
];

/** Splits events at each `step` marker: { 'swipe-down': [...], ... }. */
export function splitSteps(events = []) {
  const steps = {};
  let current = [];
  for (const e of events) {
    if (e.type === 'step') {
      steps[CHROME_STEPS[e.n]] = { events: current, chrome: e.chrome };
      current = [];
    } else current.push(e);
  }
  return steps;
}

/** Returns null when every step reported what docs/api.md promises, otherwise the reason. */
export function checkChrome(trace) {
  const steps = splitSteps(trace?.chrome?.events);
  const missing = CHROME_STEPS.filter((s) => !steps[s]);
  if (missing.length) return `steps never ran: ${missing.join(', ')}`;
  const intents = (s) => steps[s].events.filter((e) => e.type === 'onScrollIntent');
  const taps = (s) => steps[s].events.filter((e) => e.type === 'onTap');
  const directions = (s) => intents(s).map((e) => e.direction).join(',');
  const show = (s) => JSON.stringify(steps[s].events.filter((e) => e.type !== 'onScaleChange'));

  for (const [step, want] of [
    ['swipe-down', 'down'], ['swipe-down-again', ''], ['swipe-up', 'up'], ['tap', ''], ['goto', ''], ['swipe-down-after-goto', 'down'], ['double-tap', ''], ['double-tap-back', ''],
  ]) {
    if (directions(step) !== want) return `${step}: expected scroll intents [${want}], got ${show(step)}`;
  }
  for (const step of CHROME_STEPS) {
    const want = step === 'tap' ? 1 : 0;
    if (taps(step).length !== want) return `${step}: expected ${want} onTap, got ${show(step)}`;
  }
  const { x, y } = taps('tap')[0];
  if (!(x > 0 && y > 0 && x < trace.chrome.width && y < trace.chrome.height)) return `onTap position is outside the view: ${x}, ${y}`;

  // One scale event is not proof of a zoom: an engine can report a scale and snap straight back.
  const scale = (s) => steps[s].events.filter((e) => e.type === 'onScaleChange').at(-1)?.scale;
  const [zoomed, back] = [scale('double-tap'), scale('double-tap-back')];
  if (!(zoomed >= back * 1.5)) return `double taps should zoom in and back out, ended at scales ${zoomed} and ${back}`;
  if (!steps.goto.events.some((e) => e.type === 'onPageChange' && e.page === 20)) return 'goToPage(20) did not move, so it proves nothing about onScrollIntent';

  const end = intents('to-end').at(-1);
  if (!end || end.direction !== 'down' || end.atEnd !== true) return `reaching the end did not report atEnd: ${show('to-end')}`;
  if (intents('to-end').filter((e) => e.atEnd).length !== 1) return `atEnd reported more than once: ${show('to-end')}`;
  const top = intents('back-to-top').at(-1);
  if (!top || top.direction !== 'up' || top.atTop !== true) return `reaching the top did not report atTop: ${show('back-to-top')}`;
  if (intents('swipe-down').some((e) => e.atTop || e.atEnd)) return `mid-document intent claims an edge: ${show('swipe-down')}`;

  for (const [step, want] of [['swipe-down', 'hidden'], ['swipe-up', 'shown'], ['tap', 'hidden'], ['to-end', 'shown'], ['back-to-top', 'shown']]) {
    if (steps[step].chrome !== want) return `${step}: bars should be ${want}, were ${steps[step].chrome}`;
  }

  const links = trace['chrome-links']?.events ?? [];
  if (!links.some((e) => e.type === 'onLinkPress' && e.url)) return 'the external link tap did not report onLinkPress';
  if (!links.some((e) => e.type === 'onLinkPress' && e.page === 3)) return 'the internal link tap did not report onLinkPress';
  if (links.some((e) => e.type === 'onTap')) return 'a tap on a link also reported onTap';
  return null;
}
