import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bundleFixture } from './helpers/view-fixture.mjs';

const load = await bundleFixture(`
  export { default as Plugin } from './src/main.ts';
  export { CardIndex } from './src/card-index.ts';
  export { CardIndexRuntime } from './src/card-index-runtime.ts';
  export { DeckView } from './src/deck-view.ts';
  export { DeskService } from './src/desk-service.ts';
  export { cardIndexConfig } from './src/card-index-config.ts';
  export { DEFAULT_SETTINGS } from './src/settings.ts';
`);

function subject() {
  const { Plugin, CardIndex, CardIndexRuntime, DeckView, DeskService, cardIndexConfig, DEFAULT_SETTINGS } = load();
  const file = { path: 'A.md', stat: { mtime: 1 }, frontmatter: { 'slipbox-id': '1' } };
  const files = [file], timers = new Set(), notices = [], publications = [], edits = [];
  let builds = 0, gate;
  const config = cardIndexConfig(DEFAULT_SETTINGS);
  const index = new CardIndex({
    vault: {
      getMarkdownFiles() { builds++; return files; },
      getFileByPath: path => files.find(f => f.path === path),
    },
    metadataCache: { getFileCache: f => f, resolvedLinks: {} },
  }, config);
  const runtime = new CardIndexRuntime(index, {
    schedule(callback) { timers.add(callback); return callback; },
    cancelScheduled: timer => timers.delete(timer),
    reconcile: snapshot => desk.reconcile(snapshot),
    async publish(reason) {
      publications.push([reason, desk.contains(file.path), index.snapshot.issues.length]);
      await gate;
    },
    reportBackgroundError: assert.fail,
  });
  const desk = new DeskService({ indexRuntime: runtime, changed() {}, notify: message => notices.push(message) });
  const plugin = Object.assign(Object.create(Plugin.prototype), {
    index, indexRuntime: runtime, deskService: desk, revealDeck: async () => view,
  });
  const view = Object.assign(Object.create(DeckView.prototype), {
    plugin, cardFocus: { surface: 'deck', path: file.path }, filingSession: { isActive: false },
    viewedCardSession: { isViewing: () => false }, focusDeskCardAtPath: () => false,
    assignCardFocus(focus) { this.cardFocus = focus; },
    viewCard: async (target, origin, edit) => edits.push([target, origin.pileId, edit]),
  });
  return { file, files, plugin, index, runtime, desk, config, timers, notices, publications, edits,
    get builds() { return builds; },
    hold() { let release; gate = new Promise(resolve => { release = resolve; }); return release; } };
}

test('reopening and toggling reuse a clean snapshot, queued events and explicit refreshes still publish', async () => {
  const s = subject();
  await Promise.all([s.plugin.openDeck(), s.plugin.openDeck()]);
  s.runtime.configure({ ...s.config });
  await s.plugin.openDeck();
  await s.desk.toggleFile(s.file);
  await s.desk.toggleFile(s.file);
  assert.equal(s.builds, 1);
  assert.deepEqual(s.publications, [['index', false, 0], ['index', true, 0], ['index', false, 0]]);
  s.runtime.queue({ reason: 'ordering' });
  s.runtime.queue();
  await s.plugin.openDeck();
  assert.equal(s.timers.size, 0);
  assert.equal(s.builds, 2);
  assert.deepEqual(s.publications.at(-1), ['ordering', false, 0]);
  s.runtime.configure({ ...s.config, addressProperty: 'other' });
  await s.plugin.openDeck();
  assert.equal(s.index.snapshot.filed.length, 0);
  await s.runtime.refresh();
  assert.equal(s.builds, 4);
});

test('a clean reopen waits for publication and retries a failed build', async () => {
  const s = subject();
  const build = s.index.buildSnapshot.bind(s.index);
  s.index.buildSnapshot = () => { throw new Error('incomplete scan'); };
  await assert.rejects(s.plugin.openDeck(), /incomplete scan/);
  s.index.buildSnapshot = build;
  const release = s.hold();
  const first = s.plugin.openDeck();
  let reopened = false;
  const second = s.plugin.openDeck().then(() => { reopened = true; });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(reopened, false);
  release();
  await Promise.all([first, second]);
  assert.equal(s.builds, 1);
  assert.equal(s.publications.length, 1);
});

test('a change during publication is flushed before the pending pull and immediate edit', async () => {
  const s = subject();
  const view = await s.plugin.openDeck();
  const release = s.hold();
  const pending = s.runtime.refresh();
  const card = s.index.snapshot.filed[0];
  const pull = view.toggleFocusedCardOnDesk(card, true);
  const edit = view.editCardOnDesk(s.file);
  s.file.frontmatter['slipbox-id'] = '2';
  s.runtime.queue();
  assert.equal(s.edits.length, 0);
  release();
  await Promise.all([pending, pull, edit]);
  assert.equal(s.index.snapshot.filed[0].address, '2');
  assert.equal(s.builds, 3);
  assert.equal(s.timers.size, 0);
  assert.deepEqual(s.publications.slice(1), [['index', false, 0], ['index', true, 0]]);
  assert.deepEqual(s.edits, [[s.file, s.desk.positionOf(s.file.path).pileId, true]]);
});

test('a replacement file or invalid live address cannot be pulled from a stale snapshot', async () => {
  const s = subject();
  await s.plugin.openDeck();
  s.files[0] = { ...s.file };
  await s.desk.toggleFile(s.file);
  s.files[0].frontmatter['slipbox-id'] = false;
  await s.desk.toggleFile(s.files[0]);
  assert.equal(s.desk.contains(s.file.path), false);
  assert.equal(s.notices.length, 2);
  assert.deepEqual(s.publications.at(-1), ['index', false, 1]);
});
