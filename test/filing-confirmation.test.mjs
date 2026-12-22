import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bundleFixture, idleInlineEditor } from './helpers/view-fixture.mjs';

const load = await bundleFixture(`
  export { CardIndex } from './src/card-index.ts';
  export { cardIndexConfig } from './src/card-index-config.ts';
  export { CardIndexRuntime } from './src/card-index-runtime.ts';
  export { CardService } from './src/card-service.ts';
  export { DeckView } from './src/deck-view.ts';
  export { FilingService } from './src/filing-service.ts';
  export { FilingSession } from './src/filing-session.ts';
  export { DEFAULT_SETTINGS } from './src/settings.ts';
`);

function fixture(address, duplicateAddresses = 'allowed') {
  const events = [];
  const { CardIndex, cardIndexConfig, CardIndexRuntime, CardService, DeckView,
    FilingService, FilingSession, DEFAULT_SETTINGS } = load({
    Notice: class { constructor(message) { events.push(message); } },
    getLinkpath: link => link,
  });
  const settings = {
    ...DEFAULT_SETTINGS, duplicateAddresses, explicitBranchLinks: true, inferAddressBranches: true,
  };
  const card = (basename, value) => ({
    path: basename + '.md', basename, frontmatter: { [settings.addressProperty]: value },
  });
  const source = card('Source', '');
  const files = [card('A', 'A'), source, card('C', 'C')];
  files[0].links = [{ link: source.path, original: '[[Source.md|+child]]' }];
  const get = path => files.find(file => file.path === path) ?? null;
  const timers = new Set();
  let writes = 0;
  const app = {
    metadataCache: {
      getFileCache: file => file, getFirstLinkpathDest: get,
      resolvedLinks: { 'A.md': { 'Source.md': 1 } },
    },
    vault: { getMarkdownFiles: () => files, getAbstractFileByPath: get, getFileByPath: get },
    fileManager: {
      async processFrontMatter(file, update) {
        if (++writes === 1 && address !== undefined) {
          files.push(card('Incoming', address));
          indexRuntime.queue();
        }
        update(file.frontmatter);
        indexRuntime.queue();
      },
    },
  };
  const index = new CardIndex(app, cardIndexConfig(settings));
  index.publish(index.buildSnapshot());
  const indexRuntime = new CardIndexRuntime(index, {
    schedule(callback) { timers.add(callback); return callback; },
    cancelScheduled: timer => timers.delete(timer),
    reconcile() { events.push('publish'); },
    publish: reason => view.refresh(reason),
    reportBackgroundError: assert.fail,
  });
  const cards = new CardService({ app, index, settings: () => settings });
  const filingService = new FilingService({
    app, index, indexRuntime, cards, settings: () => settings,
    cacheWaiter: { waitFor: async () => true },
    desk: { removePath() {} }, notify: message => events.push(message),
  });
  const input = { ownerDocument: { activeElement: null } };
  const view = Object.assign(Object.create(DeckView.prototype), {
    plugin: { index, indexRuntime, cards, filingService, settings },
    deskRenderer: {
      filingInput: input,
      updateFilingState({ phase }) {
        if (phase === 'confirming') input.ownerDocument.activeElement = null;
      },
    },
    focusFilingInput() { input.ownerDocument.activeElement = input; },
    viewedCard: { filingEditor: null },
    inlineEditor: idleInlineEditor(),
    deckViewport: { reconcile() {}, navigate() {} },
    cancelViewportCentering() {}, reconcileScrollPositions() {},
    reconcileCardFocus() {}, assignCardFocus() {},
    async renderDeck() { events.push(session.snapshot?.preview.previousPath ?? 'filed'); },
  });
  const session = new FilingSession({ resolve: (...args) => view.resolveFiling(...args) });
  view.filingSession = session;
  session.start(source, 'desk', 'B');
  assert.equal(session.snapshot.preview.previousPath, 'A.md');
  return {
    view, session, index, events, timers, writes: () => writes,
    sourceAddress: () => source.frontmatter[settings.addressProperty],
    insertBeforeWrite: () => files.push(card('Incoming', address)),
  };
}

test('only the final publication builds a complete snapshot when filing succeeds', async t => {
  const { view, index, events, timers } = fixture();
  const build = t.mock.method(index, 'buildSnapshot');
  await view.confirmFiling();
  assert.equal(build.mock.callCount(), 1);
  assert.equal(index.filedByPath('Source.md').address, 'B');
  assert.equal(index.backlinksForPath('Source.md')[0].path, 'A.md');
  assert.equal(index.incomingBranchesForPath('Source.md')[0].sourcePath, 'A.md');
  assert.equal(index.snapshot.inferredStructure.nodesByAddress.get('B').paths[0], 'Source.md');
  assert.deepEqual(events.filter(event => event === 'publish'), ['publish']);
  assert.equal(timers.size, 0);
});

for (const policy of ['allowed', 'problem']) {
  test('typing an occupied address shows its paths under the ' + policy + ' policy', async () => {
    const { view, session, sourceAddress, writes } = fixture(undefined, policy);
    session.updateInput('A');
    assert.deepEqual([...session.snapshot.duplicatePaths], ['A.md']);
    assert.equal(session.canConfirm, policy === 'allowed');
    await view.confirmFiling();
    assert.equal(writes(), policy === 'allowed' ? 1 : 0);
    assert.equal(sourceAddress(), policy === 'allowed' ? 'A' : '');
  });
}

test('a concurrent predecessor is shown before a single deliberate filing retry', async () => {
  const { view, session, index, events, timers, sourceAddress } = fixture('AB');
  view.focusFilingInput();
  await view.confirmFiling();
  assert.equal(sourceAddress(), '');
  assert.equal(session.snapshot.preview.previousPath, 'Incoming.md');
  assert.equal(index.filedByPath('Incoming.md').address, 'AB');
  assert.equal(session.canConfirm, true);
  assert.equal(view.isFilingInputFocused, true);
  assert.deepEqual(events.slice(0, 2), ['publish', 'Incoming.md']);
  assert.match(events[2], /confirm again/);
  assert.equal(timers.size, 0);

  events.length = 0;
  await view.confirmFiling();
  assert.equal(sourceAddress(), 'B');
  assert.equal(session.isActive, false);
  assert.equal(index.filedByPath('Source.md').address, 'B');
  assert.deepEqual(events.filter(event => event === 'publish'), ['publish']);
  assert.equal(timers.size, 0);
});

test('a strict duplicate arriving during filing is shown and blocks another write', async () => {
  const { view, session, index, events, writes, timers, sourceAddress } = fixture('B', 'problem');
  await view.confirmFiling();
  assert.equal(sourceAddress(), '');
  assert.equal(index.filedByPath('Incoming.md')?.address, 'B');
  assert.deepEqual([...session.snapshot.duplicatePaths], ['Incoming.md']);
  assert.match(session.snapshot.message, /B is already used/);
  assert.equal(session.canConfirm, false);
  assert.equal(view.isFilingInputFocused, false);
  assert.equal(events.some(event => event.includes('confirm again')), false);
  assert.equal(timers.size, 0);
  await view.confirmFiling();
  assert.equal(writes(), 1);
});

test('a strict duplicate found before the write is published even without a vault event', async () => {
  const { view, session, events, insertBeforeWrite, writes } = fixture('B', 'problem');
  insertBeforeWrite();
  await view.confirmFiling();
  assert.equal(writes(), 0);
  assert.equal(session.canConfirm, false);
  assert.match(session.snapshot.message, /B is already used/);
  assert.equal(events.some(event => event.includes('confirm again')), false);
});
