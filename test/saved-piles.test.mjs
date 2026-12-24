import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bundleFixture } from './helpers/view-fixture.mjs';

const load = await bundleFixture(`
  export { default as Plugin } from './src/main.ts';
  export { DEFAULT_SETTINGS } from './src/settings.ts';
  export { setPilePosition, cyclePileTopCard, pileTopCard } from './src/desk-state.ts';
`);
const plain = value => JSON.parse(JSON.stringify(value));
const card = (path, kind = 'filed') => ({ path, kind });

/** One device: the real plugin lifecycle over a vault and a plugin data file. */
async function device(disk, notes) {
  const timers = new Map(), events = new Map(), quit = [];
  let id = 0, ready;
  const on = scope => (name, callback) => { events.set(`${scope}:${name}`, callback); return {}; };
  const files = new Map();
  class TFile { constructor(path) { this.path = path; this.basename = path.replace('.md', ''); this.extension = 'md'; this.stat = { mtime: files.size }; } }
  const add = (path, address) => { const file = new TFile(path); file.address = address; files.set(path, file); return file; };
  for (const [path, address] of Object.entries(notes)) add(path, address);
  const element = { addClass() {}, hide() {}, show() {}, replaceChildren() {} };
  const app = {
    vault: { on: on('vault'), getMarkdownFiles: () => [...files.values()], getFileByPath: path => files.get(path) ?? null },
    metadataCache: { on: on('metadata'), resolvedLinks: {}, getFileCache: file => file.address === undefined ? null : { frontmatter: { 'slipbox-id': file.address } } },
    workspace: { on: on('workspace'), getLeavesOfType: () => [], onLayoutReady: callback => { ready = callback; } },
  };
  class Plugin {
    constructor() { this.app = app; }
    async loadData() { if (disk.broken) throw new SyntaxError('half written'); return disk.data === undefined ? null : plain(disk.data); }
    async saveData(data) { if (disk.full) throw new Error('disk full'); disk.data = plain(data); disk.writes = (disk.writes ?? 0) + 1; }
    addRibbonIcon() {} addSettingTab() {} addCommand() {} registerView() {} registerHoverLinkSource() {}
    registerMarkdownPostProcessor() {} registerEvent() {} registerDomEvent() {}
    addStatusBarItem() { return element; }
  }
  const window = {
    setTimeout(callback) { timers.set(++id, callback); return id; },
    clearTimeout(handle) { timers.delete(handle); },
  };
  const exports = load({ Plugin, TFile }, { window });
  const plugin = new exports.Plugin();
  await plugin.onload();
  ready();
  const settle = () => new Promise(resolve => setImmediate(resolve));
  const elapse = async () => { const due = [...timers.values()]; timers.clear(); due.forEach(callback => callback()); await settle(); };
  await settle();
  return {
    ...exports, plugin, files, add, elapse, settle, desk: plugin.deskService,
    emit: (name, ...args) => events.get(name)(...args),
    piles: () => plain(plugin.deskService.snapshot.piles).map(pile => ({ name: pile.name, cards: pile.cards.map(c => c.cardRef), missing: (pile.missing ?? []).map(m => m.card.cardRef) })),
    async quit() { events.get('workspace:quit')({ addPromise: promise => quit.push(promise) }); await Promise.all(quit); plugin.onunload(); await settle(); },
  };
}
const notes = { 'A.md': '1', 'B.md': '2', 'C.md': '3', 'U.md': '' };
const settings = value => ({ schemaVersion: 14, settings: value, state: { bookmarks: [{ path: 'A.md' }] } });

async function draft(s, name = 'Draft', paths = ['C.md', 'A.md', 'B.md']) {
  await s.desk.addNamedPile(name, { x: 10, y: -20 });
  const { id } = s.desk.snapshot.piles.at(-1);
  await s.desk.replace({ ...s.desk.snapshot, piles: s.desk.snapshot.piles.map(pile => pile.id === id
    ? { ...pile, cards: paths.map(path => ({ cardRef: path, kind: 'filed' })) } : pile) });
  await s.desk.setPileExpanded(id, true);
  return id;
}

test('data from the previous release keeps its settings and bookmarks, and opening it writes nothing', async () => {
  const disk = { data: settings({ addressProperty: 'slipbox-id', deskCardSize: 'large' }) };
  const before = plain(disk.data);
  const s = await device(disk, notes);
  assert.equal(s.plugin.settings.deskCardSize, 'large');
  assert.deepEqual(plain(s.plugin.bookmarks.items), [{ path: 'A.md' }]);
  assert.deepEqual(s.piles(), [{ name: undefined, cards: ['U.md'], missing: [] }]);
  const id = s.desk.snapshot.piles[0].id;
  s.desk.initializePilePositions(new Map([[id, { x: 1, y: 1 }]]));
  await s.desk.setPileExpanded(id, true);
  await s.elapse();
  await s.quit();
  assert.deepEqual(disk.data, before);
  assert.equal(disk.writes, undefined);
});

test('piles return after a restart, closed and in their saved order', async () => {
  const disk = {};
  const first = await device(disk, notes);
  const id = await draft(first);
  await first.desk.setPileExpanded(id, false);
  await first.desk.replace(first.cyclePileTopCard(first.desk.snapshot, id, 1));
  await first.elapse();
  assert.equal(disk.writes, 1);
  const second = await device(disk, notes);
  assert.deepEqual(second.piles(), [
    { name: undefined, cards: ['U.md'], missing: [] },
    { name: 'Draft', cards: ['C.md', 'A.md', 'B.md'], missing: [] },
  ]);
  const pile = second.desk.snapshot.piles[1];
  assert.equal(pile.id, id);
  assert.deepEqual(plain(pile.position), { x: 10, y: -20 });
  assert.equal(second.desk.isPileExpanded(id), false);
  assert.equal(second.pileTopCard(pile).cardRef, 'C.md');
  assert.equal(disk.writes, 1);
});

test('quitting straight after a change saves it, and a failed save is retried', async () => {
  const disk = {};
  const first = await device(disk, notes);
  await draft(first);
  disk.full = true;
  await first.elapse();
  assert.equal(disk.data, undefined);
  disk.full = false;
  await first.quit();
  assert.equal(disk.data.state.desk.piles.at(-1).name, 'Draft');
  assert.equal(disk.writes, 1);
});

test('saving a bookmark or a setting keeps the piles', async () => {
  const disk = {};
  const s = await device(disk, notes);
  await draft(s);
  await s.elapse();
  const { desk } = disk.data.state;
  s.emit('vault:create', s.add('Another.md', ''));
  await s.elapse();
  assert.ok(s.desk.contains('Another.md'));
  await s.plugin.bookmarks.add('A.md');
  assert.deepEqual(disk.data.state, { bookmarks: [{ path: 'A.md' }], desk });
  await s.plugin.updateSettings({ ...s.plugin.settings, deskCardSize: 'large' });
  assert.equal(disk.data.settings.deskCardSize, 'large');
  assert.deepEqual(disk.data.state.desk, desk);
});

test('cards wait for notes that have not arrived, then return to their places', async () => {
  const disk = {};
  const first = await device(disk, notes);
  await draft(first);
  await first.elapse();
  const second = await device(disk, { 'U.md': '' });
  assert.deepEqual(second.piles()[1], { name: 'Draft', cards: [], missing: ['C.md', 'A.md', 'B.md'] });
  for (const [path, address, cards] of [['B.md', '2', ['B.md']], ['C.md', undefined, ['B.md']], ['A.md', '1', ['A.md', 'B.md']]]) {
    second.emit('vault:create', second.add(path, address));
    await second.elapse();
    assert.deepEqual(second.piles()[1].cards, cards);
  }
  // C.md has arrived, but Obsidian has only now read its address.
  second.files.get('C.md').address = '3';
  second.emit('metadata:changed');
  await second.elapse();
  assert.deepEqual(second.piles()[1], { name: 'Draft', cards: ['C.md', 'A.md', 'B.md'], missing: [] });
  assert.equal(disk.writes, 1);
});

test('changes from another device replace settings, bookmarks and piles without a write', async () => {
  const disk = {};
  const s = await device(disk, notes);
  const id = await draft(s);
  await s.elapse();
  const next = plain(disk.data);
  next.settings.deskCardSize = 'large';
  next.state.bookmarks = [{ path: 'C.md' }];
  next.state.desk.piles.at(-1).name = 'Chapter';
  next.state.desk.piles.at(-1).cards = [card('A.md'), card('Later.md'), card('C.md')];
  disk.data = next;
  await s.plugin.onExternalSettingsChange();
  assert.equal(s.plugin.settings.deskCardSize, 'large');
  assert.deepEqual(plain(s.plugin.bookmarks.items), [{ path: 'C.md' }]);
  assert.deepEqual(s.piles()[1], { name: 'Chapter', cards: ['A.md', 'C.md'], missing: ['Later.md'] });
  assert.equal(s.desk.isPileExpanded(id), true);
  await s.elapse();
  assert.equal(disk.writes, 1);
  await s.plugin.bookmarks.add('A.md');
  assert.deepEqual(disk.data.state.desk, next.state.desk);
});

test('a waiting local change wins over piles from another device, but not over its settings', async () => {
  const disk = {};
  const s = await device(disk, notes);
  await draft(s);
  await s.elapse();
  disk.data = plain(disk.data);
  disk.data.settings.deskCardSize = 'large';
  disk.data.state.desk.piles = [];
  await s.desk.addNamedPile('Local');
  await s.plugin.onExternalSettingsChange();
  assert.deepEqual(s.piles().map(pile => pile.name), [undefined, 'Draft', 'Local']);
  await s.elapse();
  assert.equal(disk.data.settings.deskCardSize, 'large');
  assert.deepEqual(disk.data.state.desk.piles.map(pile => pile.name), [undefined, 'Draft', 'Local']);
});

test('unusable data and data from an older release never clear the piles', async () => {
  const disk = {};
  const s = await device(disk, notes);
  await draft(s);
  await s.elapse();
  const saved = plain(disk.data), piles = s.piles();
  const old = plain(saved);
  delete old.state.desk;
  for (const change of [{ broken: true }, { data: undefined }, { data: { ...old, schemaVersion: 15 } }, { data: old }]) {
    Object.assign(disk, { broken: false, data: saved }, change);
    await s.plugin.onExternalSettingsChange();
    assert.deepEqual(s.piles(), piles);
  }
  await s.plugin.bookmarks.add('A.md');
  assert.deepEqual(disk.data.state.desk, saved.state.desk);
});

test('a temporary live removal keeps its slot through a later pile edit', async () => {
  const disk = {};
  const s = await device(disk, notes);
  await draft(s);
  await s.elapse();
  const original = s.piles()[1];
  const file = s.files.get('A.md');
  s.files.delete(file.path);
  s.emit('vault:delete', file);
  await s.elapse();
  const missing = s.piles()[1].missing;
  assert.equal(disk.writes, 1);
  await s.desk.addNamedPile('While missing');
  await s.elapse();
  assert.deepEqual(disk.data.state.desk.piles[1].cards.map(c => c.path), original.cards);
  s.emit('vault:create', s.add('A.md', '1'));
  await s.elapse();
  await s.desk.addNamedPile('Other');
  await s.quit();
  const restarted = await device(disk, notes);
  assert.deepEqual({ missing, returned: s.piles()[1], restarted: restarted.piles()[1] },
    { missing: ['A.md'], returned: original, restarted: original });
});

test('only a confirmed deletion through Slipbox forgets the missing slot', async () => {
  const disk = {};
  const s = await device(disk, notes);
  await draft(s);
  await s.elapse();
  const file = s.files.get('A.md');
  s.plugin.app.fileManager = { promptForDeletion: async () => false };
  assert.equal(await s.plugin.cards.delete(file), false);
  assert.ok(s.desk.contains(file.path));
  s.plugin.app.fileManager.promptForDeletion = async () => {
    s.files.delete(file.path);
    s.emit('vault:delete', file);
    await s.elapse();
    assert.deepEqual(s.piles()[1].missing, ['A.md']);
    return true;
  };
  assert.equal(await s.plugin.cards.delete(file), true);
  await s.quit();
  const restarted = await device(disk, notes);
  assert.deepEqual(restarted.piles()[1], { name: 'Draft', cards: ['C.md', 'B.md'], missing: [] });
});

// Hold a view publication open so that the next index refresh queues behind it.
// The external file has already been read when the next user action happens.
async function queueExternalRename(s, disk) {
  const plugin = s.plugin;
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const publish = plugin.refreshDeckViews.bind(plugin);
  plugin.refreshDeckViews = async (...args) => {
    plugin.refreshDeckViews = publish;
    await gate;
    return publish(...args);
  };
  const rendering = plugin.indexRuntime.refresh();
  disk.data = plain(disk.data);
  disk.data.state.desk.piles.at(-1).name = 'Remote';
  const reload = plugin.onExternalSettingsChange();
  await s.settle();
  return async () => { release(); await Promise.all([rendering, reload]); };
}

test('a pending local edit still wins if saved during a queued reload', async () => {
  const disk = {};
  const s = await device(disk, notes);
  const id = await draft(s);
  await s.elapse();
  await s.desk.namePile(id, 'Local');
  const finish = await queueExternalRename(s, disk);
  await s.elapse();
  assert.equal(disk.data.state.desk.piles.at(-1).name, 'Local');
  await finish();
  await s.plugin.bookmarks.add('A.md');
  assert.deepEqual([s.piles().at(-1).name, disk.data.state.desk.piles.at(-1).name],
    ['Local', 'Local']);
});

test('a bookmark save during a queued reload preserves the incoming piles', async () => {
  const disk = {};
  const s = await device(disk, notes);
  await draft(s);
  await s.elapse();
  const finish = await queueExternalRename(s, disk);
  const saving = s.plugin.bookmarks.add('A.md');
  await s.settle();
  await finish();
  await saving;
  assert.deepEqual(disk.data.state.bookmarks, [{ path: 'A.md' }]);
  assert.deepEqual([s.piles().at(-1).name, disk.data.state.desk.piles.at(-1).name],
    ['Remote', 'Remote']);
});

test('a new local edit supersedes an accepted rename waiting for the index', async () => {
  const disk = {};
  const s = await device(disk, notes);
  const id = await draft(s);
  await s.elapse();
  const finish = await queueExternalRename(s, disk);
  await s.desk.namePile(id, 'Later');
  await s.elapse();
  await finish();
  assert.equal(s.piles().at(-1).name, 'Later');
  assert.equal(disk.data.state.desk.piles.at(-1).name, 'Later');
});

test('a bookmark added during the external read saves with the incoming Desk and settings', async () => {
  const disk = {};
  const s = await device(disk, notes);
  await draft(s);
  await s.elapse();
  const incoming = plain(disk.data);
  incoming.state.desk.piles.at(-1).name = 'Remote';
  incoming.settings.deskCardSize = 'large';
  let release;
  s.plugin.loadData = () => new Promise(resolve => { release = resolve; });
  const reload = s.plugin.onExternalSettingsChange();
  const saving = s.plugin.bookmarks.add('C.md');
  await s.settle();
  assert.equal(disk.writes, 1);
  release(incoming);
  await Promise.all([saving, reload]);
  assert.deepEqual(disk.data.state.bookmarks, [{ path: 'C.md' }]);
  assert.equal(disk.data.settings.deskCardSize, 'large');
  assert.equal(disk.data.state.desk.piles.at(-1).name, 'Remote');
});

test('an earlier external read finishing last cannot undo a newer reload', async () => {
  const disk = {};
  const s = await device(disk, notes);
  await draft(s);
  await s.elapse();
  const previous = plain(disk.data);
  const load = s.plugin.loadData;
  let release;
  s.plugin.loadData = () => new Promise(resolve => { release = resolve; });
  const earlier = s.plugin.onExternalSettingsChange();
  s.plugin.loadData = load;
  disk.data.state.desk.piles.at(-1).name = 'Latest';
  disk.data.settings.deskCardSize = 'large';
  disk.data.state.bookmarks = [{ path: 'B.md' }];
  await s.plugin.onExternalSettingsChange();
  release(previous);
  await earlier;
  assert.equal(s.piles().at(-1).name, 'Latest');
  assert.equal(s.plugin.settings.deskCardSize, 'large');
  assert.deepEqual(plain(s.plugin.bookmarks.items), [{ path: 'B.md' }]);
});
