import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Window } from 'happy-dom';
import { bundleFixture, installDomShims } from './helpers/view-fixture.mjs';

const load = await bundleFixture(`
  export { CardIndex } from './src/card-index.ts';
  export { cardIndexConfig } from './src/card-index-config.ts';
  export { CardService } from './src/card-service.ts';
  export { DeckView } from './src/deck-view.ts';
  export { DeskRenderer } from './src/desk-view.ts';
  export { DeskService } from './src/desk-service.ts';
  export { DEFAULT_SETTINGS } from './src/settings.ts';
`);
const tick = () => new Promise(resolve => setImmediate(resolve));
const pathOf = card => card.dataset.cardRef;
const body = card => card.querySelector('.slipbox-desk-card-preview')?.textContent;

// happy-dom has no layout. Feed browser intersection changes to the real Desk.
function fixture(t, count, { observe = true, render } = {}) {
  const window = new Window(), doc = window.document;
  installDomShims(window);
  const stage = doc.body.createDiv(), space = stage.createDiv();
  const observers = [];
  window.IntersectionObserver = observe ? class {
    targets = new Set();
    constructor(callback, options) {
      assert.equal(options.root, stage);
      this.callback = callback;
      observers.push(this);
    }
    observe(card) { this.targets.add(card); }
    unobserve(card) { this.targets.delete(card); }
    disconnect() { this.targets.clear(); }
    report(cards, isIntersecting = true) {
      this.callback(cards.map(target => ({ target, isIntersecting })));
    }
  } : undefined;
  class TFile {
    constructor(i) {
      this.path = 'Cards/Note ' + i + '.md';
      this.basename = 'Note ' + i;
      this.stat = { mtime: 1700000000000 + i };
    }
  }
  const rendered = [], components = new Set();
  const api = load({
    TFile, setIcon() {},
    Component: class {
      load() { components.add(this); }
      unload() { components.delete(this); }
    },
    MarkdownRenderer: { async render(_app, text, el, path) {
      rendered.push(path);
      if (render) await render(text, el);
      else el.textContent = text;
    } }
  }, { Element: window.Element });
  const files = Array.from({ length: count }, (_, i) => new TFile(i));
  const byPath = new Map(files.map(file => [file.path, file]));
  const app = {
    metadataCache: { getFileCache: () => ({ frontmatter: { 'slipbox-id': '' }, links: [] }), resolvedLinks: {} },
    vault: { getMarkdownFiles: () => files, getFileByPath: path => byPath.get(path) }
  };
  const settings = api.DEFAULT_SETTINGS;
  const index = new api.CardIndex(app, api.cardIndexConfig(settings));
  index.publish(index.buildSnapshot());
  const reads = [], pending = new Set();
  let peak = 0;
  index.readBody = file => new Promise((resolve, reject) => {
    const read = { path: file.path,
      finish(text = file.path) { pending.delete(read); resolve(text); },
      fail() { pending.delete(read); reject(new Error('Read failed')); }
    };
    reads.push(read);
    pending.add(read);
    peak = Math.max(peak, pending.size);
  });
  const cards = new api.CardService({ app, index, settings: () => settings });
  const deskService = new api.DeskService({ async refreshViews() {}, changed() {} });
  deskService.reconcile(index.snapshot);
  const pile = deskService.snapshot.piles[0];
  const plugin = { pileFocusChanged() {}, app, settings, cards, index, deskService };
  const view = Object.assign(Object.create(api.DeckView.prototype), {
    plugin, stageEl: stage, renderedCards: [], deckViewport: { anchorPath: null },
    viewedCard: { cardEl: null }, viewedCardSession: { snapshot: null, isViewing: () => false }
  });
  const desk = view.deskRenderer = new api.DeskRenderer(app, plugin, {
    isDeskCardFocused: (path, pileId) => view.cardFocus?.surface === 'desk' &&
      view.cardFocus.path === path && view.cardFocus.pileId === pileId,
    focusDeskCard: (path, id) => view.focusDeskCard(path, id),
    filingInputFocusChanged() {},
    async runAfterEditing(_reason, action) { await action(); return true; }
  });
  t.after(async () => {
    desk.clear();
    for (const read of pending) read.finish();
    assert.equal(components.size, 0);
    await window.happyDOM.abort();
  });
  return { window, desk, view, pile, deskService, index, reads, rendered, components,
    get observer() { return observers.at(-1); },
    get headers() { return observers.at(-2); },
    get peak() { return peak; },
    async draw(expanded = true, filing = null, viewed = null) {
      desk.clear();
      space.replaceChildren();
      await deskService.setPileExpanded(pile.id, expanded);
      desk.render(stage, space, filing, viewed);
      return [...space.querySelectorAll('.slipbox-desk-card')];
    }
  };
}

test('visible Desk headers batch measurements, respond to resizing and release old cards', async t => {
  const s = fixture(t, 12);
  const frames = new Map();
  let id = 0;
  s.window.requestAnimationFrame = callback => { frames.set(++id, callback); return id; };
  s.window.cancelAnimationFrame = key => frames.delete(key);
  const flush = () => {
    const jobs = [...frames.values()];
    frames.clear();
    jobs.forEach(fn => fn(0));
  };
  const cards = await s.draw(), targets = cards.slice(1, 4);
  const controllers = targets.map(card => s.desk.cardHeaderButtonControllers.get(pathOf(card)));
  let width = 28, measurements = 0;
  for (const ctrl of controllers) {
    const el = ctrl.options.container;
    Object.defineProperty(el, 'clientWidth', { get: () => width });
    for (const button of el.querySelectorAll('button')) {
      Object.defineProperty(button, 'offsetWidth', { get() { measurements++; return 22; } });
    }
  }
  s.headers.report(targets);
  flush();
  assert.ok(measurements > 0);
  for (const ctrl of controllers) {
    assert.equal(ctrl.moreButton.hidden, false);
    assert.ok(ctrl.overflowed.length > 0);
    ctrl.scheduleLayout();
  }
  const first = measurements;
  flush();
  assert.equal(measurements, first);
  width = 300;
  controllers.forEach(ctrl => ctrl.scheduleLayout());
  assert.equal(frames.size, 1);
  flush();
  for (const ctrl of controllers) {
    assert.equal(ctrl.moreButton.hidden, true);
    assert.equal(ctrl.overflowed.length, 0);
    assert.ok(ctrl.rendered.every(({button}) => !button.hidden));
  }
  const observer = s.headers;
  await s.deskService.setPileExpanded(s.pile.id, false);
  assert.ok(s.desk.updatePiles(null, () => true));
  observer.report(targets);
  assert.ok(controllers.every(ctrl => !ctrl.active));
  assert.equal(observer.targets.size, 0);
});

test('collapsing a pile cancels its pending and observed previews without restarting the queue', async t => {
  const s = fixture(t, 12);
  const cards = await s.draw();
  s.observer.report(cards.slice(1, 10));
  assert.equal(s.reads.length, 4);
  await s.deskService.setPileExpanded(s.pile.id, false);
  assert.equal(s.desk.updatePiles(null, () => true), true);
  assert.equal(s.observer.targets.size, 0);
  assert.equal(s.components.size, 0);
  s.observer.report(cards);
  for (const read of s.reads) read.finish();
  await tick();
  assert.equal(s.reads.length, 5);
  assert.equal(s.reads[4].path, pathOf(cards[0]));
  s.reads[4].finish();
  await tick();
  assert.deepEqual(s.rendered, [pathOf(cards[0])]);
  assert.equal(s.peak, 4);
});

test('1,000 shells defer Markdown, follow the viewport and retain keyboard and drop targets', async t => {
  const s = fixture(t, 1000);
  const cards = await s.draw(), last = cards.at(-1), first = cards[0];
  assert.equal(cards.length, 1000);
  assert.equal(s.observer.targets.size, 1000);
  assert.equal(s.headers.targets.size, 1000);
  const controllers = s.desk.cardHeaderButtonControllers;
  const active = () => [...controllers.values()].filter(c => c.active).length;
  assert.equal(active(), 0);
  s.headers.report(cards.slice(495, 501));
  assert.equal(active(), 6);
  s.headers.report(cards.slice(495, 501), false);
  assert.equal(active(), 0);
  assert.equal(s.reads.length, 0);
  s.observer.report(cards.slice(495, 501));
  assert.equal(s.reads.length, 4);
  assert.equal(s.components.size, 4);
  s.observer.report(cards.slice(495, 501), false);
  s.observer.report([cards[990], cards[991]]);
  // Skip obsolete focus requests and wrap to the last card, ahead of queued reads.
  s.view.cardFocus = { surface: 'desk', path: pathOf(first), pileId: s.pile.id };
  s.view.moveFocusWithinPile(1);
  s.view.moveFocusWithinPile(-1);
  s.view.moveFocusWithinPile(-1);
  assert.equal(s.view.cardFocus.path, pathOf(last));
  assert.equal(last.tabIndex, 0);
  assert.equal(controllers.get(pathOf(last)).active, true);
  assert.equal(active(), 1);
  last.focus();
  assert.equal(s.window.document.activeElement, last);
  assert.ok(last.classList.contains('is-card-focused'));
  s.reads[0].finish();
  await tick();
  assert.equal(s.reads[4].path, pathOf(last));
  for (const read of s.reads) read.finish();
  await tick();
  assert.deepEqual(s.reads.slice(5).map(r => r.path), cards.slice(990, 992).map(pathOf));
  for (const read of s.reads.slice(5)) read.finish();
  await tick();
  for (const card of [last, cards[990], cards[991]]) assert.equal(body(card), pathOf(card));
  assert.equal(s.peak, 4);
  t.diagnostic('1,000 shells, 0 initial reads, 6 intersections, 4 initial reads after visibility, peak ' + s.peak);

  // The first card has never had a preview. Drop it to the right of the last one.
  s.window.document.elementsFromPoint = () => [last, last.closest('.slipbox-desk-pile')];
  last.getBoundingClientRect = () => new s.window.DOMRect(50, 0, 100, 100);
  const pointer = (type, x) => first.dispatchEvent(new s.window.PointerEvent(
    type, { bubbles: true, cancelable: true, pointerId: 7, button: 0, clientX: x, clientY: 10 },
  ));
  pointer('pointerdown', 0);
  pointer('pointermove', 125);
  assert.ok(last.classList.contains('is-insertion-target'));
  pointer('pointerup', 125);
  assert.equal(s.deskService.snapshot.piles[0].cards.at(-1).cardRef, pathOf(first));
});

test('collapsing with reads in flight drops queued work and stale observer callbacks', async t => {
  const s = fixture(t, 10);
  const cards = await s.draw(), old = s.observer;
  old.report(cards.slice(0, 8));
  const [top] = await s.draw(false);
  assert.equal(old.targets.size, 0);
  assert.equal(s.components.size, 0);
  old.report(cards);
  s.reads[0].fail();
  for (const read of s.reads.slice(1)) read.finish('stale');
  await tick();
  assert.deepEqual(s.rendered, []);
  assert.equal(s.reads.length, 5);
  assert.equal(s.peak, 4);
  s.reads.at(-1).finish('current');
  await tick();
  assert.equal(body(top), 'current');
  assert.deepEqual(s.rendered, [pathOf(top)]);
});

test('focused and filing cards render off-screen, viewed placeholders stay empty', async t => {
  const s = fixture(t, 8);
  const [viewed, focused, filing] = s.pile.cards.map(card => card.cardRef);
  s.view.cardFocus = { surface: 'desk', path: focused, pileId: s.pile.id };
  const cards = await s.draw(true, {
    sourcePath: filing, sourceSurface: 'desk', phase: 'editing', value: '', invalid: false,
    address: null, message: '', guidance: ''
  }, viewed);
  assert.deepEqual(s.reads.map(r => r.path), [focused, filing]);
  assert.ok(s.desk.filingInput);
  assert.equal(s.observer.targets.has(cards[0]), false);
  s.reads[0].fail();
  s.reads[1].finish();
  await tick();
  assert.equal(body(cards[1]), 'Preview unavailable');
  assert.equal(body(cards[2]), filing);
});

test('an edit replaces pending Markdown without stale writes or duplicate renders', async t => {
  let complete;
  const s = fixture(t, 2, { async render(text, el) {
    if (text === 'old') await new Promise(resolve => { complete = resolve; });
    el.createEl('a', { text });
  } });
  const [card, other] = await s.draw();
  const file = s.index.fileAtPath(pathOf(card));
  await s.desk.rerenderPath(s.index.fileAtPath(pathOf(other)));
  assert.equal(s.reads.length, 0);
  s.observer.report([card]);
  s.reads[0].finish('old');
  await tick();
  const edit = s.desk.rerenderPath(file);
  s.observer.report([card]);
  assert.equal(s.reads.length, 2);
  s.reads[1].finish('edited');
  await edit;
  complete();
  await tick();
  assert.equal(body(card), 'edited');
  assert.equal(card.querySelector('a').getAttribute('aria-disabled'), 'true');
  assert.equal(s.components.size, 1);
});

test('a queued edit completes on collapse without reading from a discarded pile', async t => {
  const s = fixture(t, 6);
  const [edited, ...cards] = await s.draw();
  s.observer.report([edited]);
  s.reads[0].finish();
  await tick();
  s.observer.report(cards);
  const edit = s.desk.rerenderPath(s.index.fileAtPath(pathOf(edited)));
  assert.equal(s.reads.length, 5);
  const [top] = await s.draw(false);
  await edit;
  for (const read of s.reads.slice(1)) read.finish('stale');
  await tick();
  assert.equal(s.reads.length, 6);
  s.reads.at(-1).finish('latest');
  await tick();
  assert.equal(body(top), 'latest');
  assert.equal(body(edited), undefined);
  assert.equal(s.peak, 4);
});

test('without an observer the fallback still bounds Markdown processing', async t => {
  const pending = [];
  const s = fixture(t, 6, { observe: false, render: () => new Promise(resolve => pending.push(resolve)) });
  await s.draw();
  for (const read of s.reads) read.finish();
  await tick();
  assert.equal(pending.length, 4);
  assert.equal(s.reads.length, 4);
  pending.shift()();
  await tick();
  assert.equal(s.reads.length, 5);
  s.desk.clear();
  for (const resolve of pending) resolve();
});

test('Deck navigation skips the Desk and moving focus updates only the old and new cards', async t => {
  const s = fixture(t, 12);
  const cards = await s.draw(), { view } = s;
  const anchor = view.stageEl.createDiv();
  anchor.dataset.path = 'anchor.md';
  view.renderedCards = [anchor];
  view.deckViewport.anchorPath = anchor.dataset.path;
  const calls = t.mock.method(view.stageEl, 'querySelectorAll');
  const lookup = t.mock.method(s.desk.previews, 'cardForPath');
  const deck = {surface: 'deck', path: anchor.dataset.path};
  for (let i = 0; i < 10; i++) view.setCardFocus(deck);
  assert.equal(lookup.mock.callCount(), 0);
  assert.equal(calls.mock.callCount(), 0);
  assert.ok(anchor.hasClass('is-card-focused'));

  cards[0].focus();
  assert.ok(anchor.hasClass('is-deck-anchor'));
  assert.ok(!anchor.hasClass('is-card-focused'));
  assert.ok(cards[0].hasClass('is-card-focused'));
  view.moveFocusWithinPile(1);
  assert.ok(!cards[0].hasClass('is-card-focused'));
  assert.ok(cards[1].hasClass('is-card-focused'));
  view.setCardFocus(deck);
  assert.ok(!cards[1].hasClass('is-card-focused'));
  assert.ok(anchor.hasClass('is-card-focused'));
  assert.equal(calls.mock.callCount(), 0);
});

test('Desk focus follows a replacement card and never highlights a viewed placeholder', async t => {
  const s = fixture(t, 4), {view} = s;
  const cards = await s.draw(), path = pathOf(cards[0]);
  view.focusDeskCard(path, s.pile.id);
  await s.deskService.setPileExpanded(s.pile.id, false);
  assert.ok(s.desk.updatePiles(null, () => true));
  const top = view.stageEl.querySelector('.slipbox-desk-card');
  assert.notEqual(top, cards[0]);
  assert.ok(top.hasClass('is-card-focused'));
  view.setCardFocus(null);
  assert.ok(!top.hasClass('is-card-focused'));
  const [ghost] = await s.draw(true, null, path);
  view.viewedCard.cardEl = view.stageEl.createDiv();
  view.viewedCardSession.snapshot = {path};
  view.setCardFocus({surface:'desk', path, pileId:s.pile.id});
  assert.ok(view.viewedCard.cardEl.hasClass('is-card-focused'));
  assert.ok(!ghost.hasClass('is-card-focused'));
  const filing = {sourcePath:path, sourceSurface:'desk', phase:'editing', value:'', invalid:false,
    address:null, message:'', guidance:''};
  view.viewedCardSession.snapshot = null;
  const [source] = await s.draw(true, filing);
  view.focusDeskCard(path, s.pile.id);
  assert.ok(source.hasClass('is-card-focused'));
  assert.ok(!view.viewedCard.cardEl.hasClass('is-card-focused'));
  assert.ok(s.desk.filingInput);
});
