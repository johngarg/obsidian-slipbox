import { bundleFixture, installDomShims } from './helpers/view-fixture.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Window } from 'happy-dom';

const load = await bundleFixture(`
  export { default as Plugin } from './src/main.ts';
  export { PilesView, PILES_VIEW_TYPE } from './src/piles-view.ts';
  export { DeckView, DECK_VIEW_TYPE } from './src/deck-view.ts';
  export { DeskService } from './src/desk-service.ts';
  export { DEFAULT_SETTINGS } from './src/settings.ts';
`);
const tick = () => new Promise(resolve => setImmediate(resolve));
const pile = (id, paths, more = {}) => ({ id, cards: paths.map(path => ({ cardRef: path, kind: path.startsWith('U') ? 'unfiled' : 'filed' })), ...more });

/** The real pane, plugin and Desk service, with stand-ins for the Slipbox tabs. */
async function subject(t, piles = [
  pile('a', ['A.md', 'B.md']), pile('u', ['U.md']), pile('d', ['C.md'], { name: 'Draft' }), pile('e', [], { name: 'Ideas' }),
], { indexed = true } = {}) {
  const window = new Window(), doc = window.document, menus = [], modals = [], calls = [];
  installDomShims(window);
  class ItemView { constructor(leaf) { this.leaf = leaf; this.app = app; this.contentEl = doc.body.createDiv(); } }
  class Menu {
    constructor() { this.items = []; menus.push(this); }
    static forEvent() { return new Menu(); }
    addSeparator() { return this; }
    addItem(callback) { const item = { setTitle(title) { this.title = title; return this; }, setIcon() { return this; }, setDisabled(value) { this.disabled = value; return this; }, onClick(cb) { this.click = cb; return this; } }; callback(item); this.items.push(item); return this; }
    showAtMouseEvent() {}
  }
  class Modal { constructor() { this.contentEl = doc.createElement('div'); } open() { modals.push(this); } close() { this.onClose?.(); } }
  const leaves = { deck: [], piles: [] };
  const app = { workspace: {
    getLeavesOfType: type => type === exports.PILES_VIEW_TYPE ? leaves.piles : leaves.deck,
    async revealLeaf(leaf) { calls.push(['reveal', leaf.name]); },
    async ensureSideLeaf(type, side) { calls.push(['side', type, side]); },
    setActiveLeaf(leaf) { calls.push(['active', leaf.name]); },
    getLeaf() { const leaf = deck('new', false); leaf.setViewState = async () => { leaves.deck.push(leaf); }; return leaf; },
  } };
  const exports = load({ ItemView, Menu, Modal, setIcon() {} }, { HTMLElement: window.HTMLElement, Element: window.Element });
  const { Plugin, PilesView, DeckView, DeskService, DEFAULT_SETTINGS } = exports;
  function deck(name, add = true) {
    const view = Object.create(DeckView.prototype), leaf = { name, view };
    Object.assign(view, { leaf, contentEl: { isShown: () => view.shown }, shown: true, cardFocus: null, refresh: async () => {},
      inlineEditor: { async runAfter(reason, action) { calls.push(['edit', reason]); await action(); return true; } },
      goToPile: async id => { calls.push(['go', name, id]); } });
    if (add) leaves.deck.push(leaf);
    return leaf;
  }
  const p = Object.create(Plugin.prototype);
  let changes = 0;
  const file = path => ({ path });
  Object.assign(p, { app, settings: { ...DEFAULT_SETTINGS, showTooltips: true }, startupDeckMode: indexed ? 'bottom' : null, recentDeckLeaf: null,
    updateProblemStatusBarItem() {}, indexRuntime: { ensureCurrent: async () => {} }, deskCanvas: { hasActiveCanvas: () => false },
    index: { fileAtPath: file, filedByPath: path => path.startsWith('U') ? undefined : { address: path.replace('.md', '') } },
    cards: { title: ({ path }) => `Title ${path}`, createInPile: async id => { calls.push(['new card', id]); } } });
  p.deskService = new DeskService({ indexRuntime: p.indexRuntime, refreshViews: reason => p.refreshDeckViews(reason), changed() { changes++; }, notify() {} });
  p.deskService.current = { piles, expandedPileIds: [], unfiledPileId: piles.some(({ id }) => id === 'u') ? 'u' : null };
  const view = new PilesView({ name: 'piles' }, p);
  leaves.piles.push({ name: 'piles', view });
  await view.onOpen();
  t.after(() => window.happyDOM.abort());
  const rows = () => [...view.contentEl.querySelectorAll('.slipbox-piles-row')];
  // Every row is 40 px high, in a pane 300 px wide.
  const measure = () => {
    view.contentEl.getBoundingClientRect = () => new window.DOMRect(0, 0, 300, 600);
    view.listEl.getBoundingClientRect = () => new window.DOMRect(0, 40, 300, 560);
    rows().forEach((row, index) => { row.getBoundingClientRect = () => new window.DOMRect(0, 40 + index * 40, 300, 40); });
  };
  measure();
  return { ...exports, p, view, window, doc, menus, modals, calls, deck, rows, measure,
    changes: () => changes, row: id => rows().find(row => row.dataset.pileId === id),
    listed: () => rows().map(row => row.dataset.pileId).join(''),
    order: () => p.deskService.snapshot.piles.map(({ id }) => id).join(''),
    menu(id) { this.row(id).dispatchEvent(new window.MouseEvent('contextmenu', { bubbles: true, cancelable: true })); const { items } = menus.at(-1); return { titles: items.map(({ title }) => title), item: title => items.find(item => item.title === title) }; },
    pointer(target, type, x, y) { target.dispatchEvent(new window.PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 3, button: 0, clientX: x, clientY: y })); },
    key: (target, key) => target.dispatchEvent(new window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })),
  };
}

test('the sidebar lists piles once the vault is indexed, and opening it saves nothing', async t => {
  const s = await subject(t, undefined, { indexed: false });
  assert.equal(s.rows().length, 0);
  assert.equal(s.view.contentEl.querySelector('.slipbox-piles-empty'), null);
  await s.p.refreshDeckViews();
  assert.equal(s.listed(), 'uade');
  assert.deepEqual(s.rows().map(row => row.querySelector('.slipbox-piles-name').textContent), ['Unfiled', 'Pile 1', 'Draft', 'Ideas']);
  assert.deepEqual(s.rows().map(row => row.querySelector('.slipbox-piles-detail').textContent), ['Title U.md', 'A · B', 'C', 'Empty']);
  assert.equal(s.row('a').getAttribute('aria-label'), 'Pile 1, 2 cards');
  assert.ok(s.row('u').classList.contains('is-unfiled') && s.row('e').classList.contains('is-empty'));
  s.p.settings = { ...s.p.settings, unfiledPileLabel: 'Inbox' };
  await s.p.refreshDeckViews();
  assert.equal(s.row('u').querySelector('.slipbox-piles-name').textContent, 'Inbox');
  assert.equal(s.changes(), 0);
});

test('unrelated refreshes keep the rows, and changes keep scroll and keyboard focus', async t => {
  const s = await subject(t), draft = s.row('d');
  await s.p.refreshDeckViews('piles');
  assert.ok(s.row('d') === draft);
  draft.focus();
  s.view.listEl.scrollTop = 25;
  await s.p.deskService.namePile('d', 'Chapter');
  assert.ok(s.row('d') !== draft);
  assert.ok(s.doc.activeElement === s.row('d'));
  assert.equal(s.view.listEl.scrollTop, 25);
  s.key(s.row('d'), 'ArrowUp');
  assert.ok(s.doc.activeElement === s.row('a'));
  s.key(s.row('a'), 'End');
  assert.ok(s.doc.activeElement === s.row('e'));
  s.key(s.row('e'), 'ArrowDown');
  assert.ok(s.doc.activeElement === s.row('e'));
});

test('a click goes to the pile in the most recently used Slipbox tab', async t => {
  const s = await subject(t);
  s.deck('one');
  const two = s.deck('two');
  s.row('d').click();
  await tick(); await tick();
  assert.deepEqual(s.calls.splice(0), [['reveal', 'one'], ['active', 'one'], ['go', 'one', 'd']]);
  s.p.recentDeckLeaf = two;
  two.view.cardFocus = { surface: 'desk', path: 'C.md', pileId: 'd' };
  s.p.pileFocusChanged();
  assert.equal(s.row('d').getAttribute('aria-current'), 'true');
  s.row('a').click();
  await tick(); await tick();
  assert.deepEqual(s.calls.splice(0), [['reveal', 'two'], ['active', 'two'], ['go', 'two', 'a']]);
  two.view.cardFocus = { surface: 'deck', path: 'C.md' };
  s.p.pileFocusChanged();
  assert.equal(s.row('d').getAttribute('aria-current'), null);
  assert.equal(s.changes(), 0);
});

test('a click opens Slipbox when no tab is open', async t => {
  const s = await subject(t);
  s.row('a').click();
  await tick(); await tick();
  assert.deepEqual(s.calls, [['reveal', 'new'], ['active', 'new'], ['go', 'new', 'a']]);
});

test('the command opens a pane on the right, or shows the one that exists', async t => {
  const s = await subject(t);
  await s.p.openPilesSidebar();
  s.p.app.workspace.getLeavesOfType = () => [];
  await s.p.openPilesSidebar();
  assert.deepEqual(s.calls, [['reveal', 'piles'], ['side', 'slipbox-piles', 'right']]);
});

test('rows share the pile menu and can move up and down', async t => {
  const s = await subject(t);
  assert.ok(!s.menu('u').titles.includes('Move up'));
  const menu = s.menu('d');
  assert.deepEqual(menu.titles.slice(0, 5), ['Move up', 'Move down', 'New card in this pile', 'Rename pile…', 'Remove name']);
  assert.ok(menu.titles.includes('Return filed cards in this pile'));
  menu.item('Move up').click();
  await tick();
  assert.equal(s.order(), 'daue');
  assert.equal(s.listed(), 'udae');
  assert.equal(s.menu('d').item('Move up').disabled, true);
  assert.equal(s.menu('e').item('Move down').disabled, true);
  assert.equal(s.changes(), 1);
});

test('a new pile is added, and shown only when a Desk is on screen', async t => {
  const s = await subject(t), { view } = s.deck('one');
  const add = async name => {
    s.view.contentEl.querySelector('.slipbox-piles-add').click();
    s.modals.at(-1).finish(name);
    await tick(); await tick(); await tick();
  };
  await add('Chapter');
  const { id } = s.p.deskService.snapshot.piles.at(-1);
  assert.equal(s.row(id).querySelector('.slipbox-piles-name').textContent, 'Chapter');
  assert.deepEqual(s.calls.splice(0).at(-1), ['go', 'one', id]);
  view.shown = false;
  await add('Later');
  assert.ok(!s.calls.some(([name]) => name === 'go' || name === 'reveal'));
  assert.equal(s.rows().length, 6);
  await add(null);
  assert.equal(s.rows().length, 6);
});

test('dragging a row reorders the piles once, without going to one', async t => {
  const s = await subject(t);
  s.deck('one');
  // Rows from the top: Unfiled, Pile 1, Draft, Ideas.
  const draft = s.row('e');
  s.pointer(draft, 'pointerdown', 50, 180);
  s.pointer(draft, 'pointermove', 50, 90);
  assert.ok(s.row('a').classList.contains('is-insert-before'));
  assert.ok(!s.row('u').classList.contains('is-insert-before'));
  // A change arriving now must not replace the row under the pointer.
  await s.p.deskService.namePile('d', 'Chapter');
  assert.ok(s.row('e') === draft);
  s.pointer(draft, 'pointerup', 50, 90);
  draft.click();
  await tick();
  assert.equal(s.order(), 'eaud');
  assert.equal(s.listed(), 'uead');
  assert.equal(s.row('d').querySelector('.slipbox-piles-name').textContent, 'Chapter');
  assert.equal(s.view.contentEl.querySelector('.is-insert-before, .is-dragging'), null);
  assert.ok(!s.calls.some(([name]) => name === 'go'));
});

test('Escape, leaving the pane and dragging Unfiled change nothing', async t => {
  const s = await subject(t);
  const start = (id, y) => { s.pointer(s.row(id), 'pointerdown', 50, 180); s.pointer(s.row(id), 'pointermove', 50, y); };
  start('e', 90);
  s.key(s.window, 'Escape');
  assert.equal(s.view.contentEl.querySelector('.is-insert-before, .is-dragging'), null);
  s.pointer(s.row('e'), 'pointerup', 50, 90);
  start('e', 90);
  s.pointer(s.row('e'), 'pointermove', -40, 90);
  s.pointer(s.row('e'), 'pointerup', -40, 90);
  start('u', 190);
  s.pointer(s.row('u'), 'pointerup', 50, 190);
  await tick();
  assert.equal(s.order(), 'aude');
  assert.equal(s.changes(), 0);
});

test('a Desk without piles explains how to make one', async t => {
  const s = await subject(t, []);
  assert.match(s.view.contentEl.querySelector('.slipbox-piles-empty').textContent, /No piles yet/);
  await s.view.onClose();
  s.view.refresh();
});

test('only the Show tooltips setting gives the sidebar tooltips, and labels remain', async t => {
  const s = await subject(t);
  // Obsidian shows a tooltip for every element with an aria-label or title.
  const tooltips = () => [...s.view.contentEl.querySelectorAll('[aria-label], [title]')].map(el => el.getAttribute('aria-label') ?? el.title);
  const spoken = el => s.doc.getElementById(el.getAttribute('aria-labelledby'))?.textContent;
  assert.deepEqual(tooltips(), ['New pile', 'Pile 2, 1 card', 'Pile 1, 2 cards', 'Pile 3, 1 card', 'Pile 4, 0 cards']);
  s.p.settings = { ...s.p.settings, showTooltips: false };
  await s.p.refreshDeckViews();
  assert.deepEqual(tooltips(), []);
  assert.equal(spoken(s.view.contentEl.querySelector('.slipbox-piles-add')), 'New pile');
  assert.equal(spoken(s.view.listEl), 'Piles');
  assert.equal(spoken(s.row('a')), 'Pile 1. Pile 1, 2 cards. A · B');
});

test('every row can add a card to its pile, after finishing an open edit', async t => {
  const s = await subject(t);
  s.deck('one');
  for (const id of ['u', 'a', 'd', 'e']) {
    s.menu(id).item('New card in this pile').click();
    await tick();
    assert.deepEqual(s.calls.splice(0), [['edit', 'desk-new-card'], ['new card', id]]);
  }
});
