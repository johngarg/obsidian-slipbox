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
    addItem(callback) { const item = { setTitle(title) { this.title = title; return this; }, setIcon() { return this; }, setWarning() { return this; }, setDisabled(value) { this.disabled = value; return this; }, onClick(cb) { this.click = cb; return this; } }; callback(item); this.items.push(item); return this; }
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
      goToPile: async id => { calls.push(['go', name, id]); },
      goToCard: async (id, path) => { calls.push(['card', name, id, path]); return true; },
      runDeskCardAction: async (action, id, path) => { calls.push(['show', name, action, id, path]); } });
    if (add) leaves.deck.push(leaf);
    return leaf;
  }
  const p = Object.create(Plugin.prototype);
  let changes = 0;
  const file = path => ({ path }), filed = path => path.startsWith('U') ? undefined : { path, address: path.replace('.md', '') };
  Object.assign(p, { app, settings: { ...DEFAULT_SETTINGS, showTooltips: true }, startupDeckMode: indexed ? 'bottom' : null, recentDeckLeaf: null,
    updateProblemStatusBarItem() {}, indexRuntime: { ensureCurrent: async () => {} }, deskCanvas: { hasActiveCanvas: () => false },
    index: { fileAtPath: path => path.includes('gone') ? undefined : file(path), filedByPath: filed, filedByFile: ({ path }) => filed(path), isCurrentFiledCard: () => true },
    bookmarks: { at: () => undefined },
    cards: { title: ({ path }) => `Title ${path}`, createInPile: async id => { calls.push(['new card', id]); },
      open: async ({ path }) => { calls.push(['open', path]); }, copyLink: async ({ path }) => { calls.push(['copy', path]); }, delete: async ({ path }) => { calls.push(['delete', path]); return true; } } });
  p.deskService = new DeskService({ indexRuntime: p.indexRuntime, refreshViews: reason => p.refreshDeckViews(reason), changed() { changes++; }, notify() {} });
  p.deskService.current = { piles, expandedPileIds: [], unfiledPileId: piles.some(({ id }) => id === 'u') ? 'u' : null };
  const view = new PilesView({ name: 'piles' }, p);
  leaves.piles.push({ name: 'piles', view });
  await view.onOpen();
  t.after(() => window.happyDOM.abort());
  const rows = () => [...view.contentEl.querySelectorAll('.slipbox-piles-row')];
  // Every row is 40 px high and every listed card 20 px, in a pane 300 px wide.
  const measure = () => {
    view.contentEl.getBoundingClientRect = () => new window.DOMRect(0, 0, 300, 600);
    view.listEl.getBoundingClientRect = () => new window.DOMRect(0, 40, 300, 560);
    let y = 40;
    for (const row of rows()) {
      const top = y, height = 40 + 20 * row.parentElement.querySelectorAll('.slipbox-piles-card').length;
      row.parentElement.getBoundingClientRect = () => new window.DOMRect(0, top, 300, height);
      y += height;
    }
  };
  measure();
  return { ...exports, p, view, window, doc, menus, modals, calls, deck, rows, measure,
    changes: () => changes, row: id => rows().find(row => row.dataset.pileId === id),
    listed: () => rows().map(row => row.dataset.pileId).join(''),
    order: () => p.deskService.snapshot.piles.map(({ id }) => id).join(''),
    toggle: id => view.listEl.querySelector(`.slipbox-piles-toggle[data-pile-id="${id}"]`),
    cards: id => [...view.listEl.querySelectorAll(`.slipbox-piles-card[data-pile-id="${id}"]`)],
    card: path => view.listEl.querySelector(`.slipbox-piles-card[data-card-path="${path}"]`),
    menu(target) { (typeof target === 'string' ? this.row(target) : target).dispatchEvent(new window.MouseEvent('contextmenu', { bubbles: true, cancelable: true })); const { items } = menus.at(-1); return { titles: items.map(({ title }) => title), item: title => items.find(item => item.title === title) }; },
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
  assert.ok(s.row('a').parentElement.classList.contains('is-insert-before'));
  assert.ok(!s.row('u').parentElement.classList.contains('is-insert-before'));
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
  s.toggle('a').click();
  const spoken = el => s.doc.getElementById(el.getAttribute('aria-labelledby'))?.textContent;
  assert.deepEqual(tooltips(), ['New pile', 'Show cards', 'Pile 2, 1 card', 'Hide cards', 'Pile 1, 2 cards', 'A · Title A.md', 'B · Title B.md', 'Show cards', 'Pile 3, 1 card', 'Pile 4, 0 cards']);
  s.p.settings = { ...s.p.settings, showTooltips: false };
  await s.p.refreshDeckViews();
  assert.deepEqual(tooltips(), []);
  assert.equal(spoken(s.view.contentEl.querySelector('.slipbox-piles-add')), 'New pile');
  assert.equal(spoken(s.view.listEl), 'Piles');
  assert.equal(spoken(s.row('a')), 'Pile 1. Pile 1, 2 cards. A · B');
  assert.equal(spoken(s.toggle('a')), 'Cards in Pile 1');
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

test('the arrow lists the cards of a pile and hides them, without touching the Desk', async t => {
  const s = await subject(t, [
    pile('a', ['A.md', 'B.md']), pile('u', ['U.md']),
    pile('d', ['C.md', 'D.md'], { name: 'Draft', missing: [{ card: { cardRef: 'notes/gone.md', kind: 'filed' }, after: 'C.md' }] }),
    pile('e', [], { name: 'Ideas' }),
  ]);
  s.deck('one');
  const before = s.p.deskService.snapshot, text = id => s.cards(id).map(card => [...card.children].map(({ textContent }) => textContent));
  assert.equal(s.view.listEl.querySelector('.slipbox-piles-card'), null);
  assert.equal(s.toggle('e'), null);
  for (const id of ['d', 'u']) s.toggle(id).click();
  assert.deepEqual(text('d'), [['C', 'Title C.md'], ['notes/gone', 'gone'], ['D', 'Title D.md']]);
  assert.deepEqual(text('u'), [['Title U.md']]);
  assert.equal(s.cards('a').length, 0);
  assert.deepEqual(['u', 'a', 'd'].map(id => s.toggle(id).getAttribute('aria-expanded')), ['true', 'false', 'true']);
  // The lists stay open when the Desk changes, and follow it.
  await s.p.deskService.moveCardBy('D.md', -1);
  assert.deepEqual(text('d').map(([address]) => address), ['D', 'C', 'notes/gone']);
  assert.equal(s.changes(), 1);
  s.toggle('d').click();
  assert.equal(s.cards('d').length, 0);
  assert.equal(s.cards('u').length, 1);
  assert.deepEqual(s.calls, []);
  assert.deepEqual(s.p.deskService.snapshot.expandedPileIds, before.expandedPileIds);
});

test('a listed card goes to that card on the Desk, and the focused card is marked', async t => {
  const s = await subject(t), one = s.deck('one');
  s.toggle('a').click();
  s.card('B.md').click();
  await tick(); await tick();
  assert.deepEqual(s.calls.splice(0), [['reveal', 'one'], ['active', 'one'], ['card', 'one', 'a', 'B.md']]);
  const marked = () => [...s.view.listEl.querySelectorAll('[aria-current="true"]')].map(el => el.dataset.cardPath ?? el.dataset.pileId);
  one.view.cardFocus = { surface: 'desk', path: 'B.md', pileId: 'a' };
  s.p.pileFocusChanged();
  assert.deepEqual(marked(), ['a', 'B.md']);
  one.view.cardFocus = { surface: 'desk', path: 'A.md', pileId: 'a' };
  s.p.pileFocusChanged();
  assert.deepEqual(marked(), ['a', 'A.md']);
  one.view.cardFocus = { surface: 'deck', path: 'A.md' };
  s.p.pileFocusChanged();
  assert.deepEqual(marked(), []);
  assert.equal(s.changes(), 0);
});

test('a missing card goes nowhere and offers its pile menu', async t => {
  const s = await subject(t, [pile('d', ['C.md'], { name: 'Draft', missing: [{ card: { cardRef: 'gone.md', kind: 'filed' }, after: null }] })]);
  s.deck('one');
  s.toggle('d').click();
  s.card('gone.md').click();
  await tick();
  assert.deepEqual(s.calls, []);
  s.menu(s.card('gone.md')).item('Remove missing cards').click();
  await tick();
  assert.deepEqual(s.cards('d').map(card => card.dataset.cardPath), ['C.md']);
});

test('a card menu shows the Desk only for actions that need it', async t => {
  const s = await subject(t);
  s.deck('one');
  s.toggle('a').click();
  s.toggle('u').click();
  const choose = async (path, title) => {
    s.menu(s.card(path)).item(title).click();
    await tick(); await tick(); await tick();
    return s.calls.splice(0);
  };
  for (const [path, title, action, id] of [['B.md', 'View', 'toggle-viewed-card', 'a'], ['B.md', 'Edit card', 'edit-card', 'a'],
    ['B.md', 'Show in Deck', 'show-card-in-deck', 'a'], ['U.md', 'File card', 'file-card', 'u']]) {
    assert.deepEqual(await choose(path, title), [['reveal', 'one'], ['active', 'one'], ['show', 'one', action, id, path]], title);
  }
  // Copying changes nothing, so it need not finish an open edit.
  assert.deepEqual(await choose('B.md', 'Copy card link'), [['copy', 'B.md']]);
  assert.deepEqual(await choose('B.md', 'Open Markdown note'), [['edit', 'piles-open-note'], ['open', 'B.md']]);
  assert.deepEqual(await choose('B.md', 'Delete Title B.md'), [['edit', 'piles-delete-card'], ['delete', 'B.md']]);
  assert.equal(s.changes(), 0);
  const cards = () => JSON.parse(JSON.stringify(s.p.deskService.snapshot.piles.map(({ cards }) => cards.map(({ cardRef }) => cardRef).join(' '))));
  await choose('B.md', 'Move left within pile');
  assert.deepEqual(cards(), ['B.md A.md', 'U.md', 'C.md', '']);
  await choose('A.md', 'Split into new pile');
  assert.deepEqual(cards(), ['B.md', 'A.md', 'U.md', 'C.md', '']);
  await choose('B.md', 'Move to next pile');
  assert.deepEqual(cards(), ['A.md B.md', 'U.md', 'C.md', '']);
  assert.equal(s.changes(), 3);
});

test('a card can be copied, moved and returned with no Desk open', async t => {
  const s = await subject(t);
  s.p.indexRuntime.index = s.p.index;
  s.p.indexRuntime.ensureCurrent = async action => { action?.(); };
  s.toggle('a').click();
  const choose = async (path, title) => { s.menu(s.card(path)).item(title).click(); await tick(); await tick(); };
  await choose('A.md', 'Copy card link');
  await choose('A.md', 'Move right within pile');
  await choose('B.md', 'Return from Desk');
  await s.p.refreshDeckViews();
  assert.deepEqual(s.calls, [['copy', 'A.md']]);
  assert.deepEqual(s.cards('a').map(card => card.dataset.cardPath), ['A.md']);
});

test('arrow keys move through piles and listed cards, and list or hide them', async t => {
  const s = await subject(t), press = key => s.key(s.doc.activeElement, key), at = () => s.doc.activeElement.dataset.cardPath ?? s.doc.activeElement.dataset.pileId;
  s.row('a').focus();
  const walk = [];
  for (const key of ['ArrowRight', 'ArrowDown', 'ArrowDown', 'ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowLeft', 'ArrowDown']) { press(key); walk.push(at()); }
  assert.deepEqual(walk, ['a', 'A.md', 'B.md', 'd', 'B.md', 'a', 'a', 'd']);
  assert.equal(s.cards('a').length, 0);
  // A card that leaves the list hands keyboard focus to its pile; one that stays keeps it.
  s.toggle('a').click();
  s.card('B.md').focus();
  await s.p.deskService.moveCardBy('B.md', -1);
  assert.equal(at(), 'B.md');
  const { snapshot } = s.p.deskService;
  await s.p.deskService.replace({ ...snapshot, piles: snapshot.piles.map(pile => pile.id === 'a' ? { ...pile, cards: pile.cards.filter(({ cardRef }) => cardRef !== 'B.md') } : pile) });
  assert.equal(at(), 'a');
  assert.ok(s.doc.activeElement === s.row('a'));
  // Clicking the arrow keeps focus on it.
  s.toggle('a').focus();
  s.toggle('a').click();
  assert.ok(s.doc.activeElement === s.toggle('a'));
});

test('a dragged pile lands before or after a pile as a whole, with its listed cards', async t => {
  const s = await subject(t);
  // From the top: Unfiled 40, Pile 1 80–160 with two cards, Draft 160, Ideas 200.
  s.toggle('a').click();
  s.measure();
  const drag = async y => {
    s.pointer(s.row('e'), 'pointerdown', 50, 220);
    s.pointer(s.row('e'), 'pointermove', 50, y);
    const marked = [...s.view.listEl.querySelectorAll('.is-insert-before, .is-insert-after')].map(el => [el.querySelector('.slipbox-piles-row').dataset.pileId, el.classList.contains('is-insert-before')]);
    s.pointer(s.row('e'), 'pointercancel', 50, y);
    return marked;
  };
  assert.deepEqual(await drag(110), [['a', true]]);
  assert.deepEqual(await drag(130), [['d', true]]);
  assert.equal(s.changes(), 0);
});
