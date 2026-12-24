import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Window } from 'happy-dom';
import { bundleFixture, installDomShims } from './helpers/view-fixture.mjs';

const load = await bundleFixture(`
  export { CardIndex } from './src/card-index.ts';
  export { cardIndexConfig } from './src/card-index-config.ts';
  export { CardService } from './src/card-service.ts';
  export { DeckView } from './src/deck-view.ts';
  export { DeskService } from './src/desk-service.ts';
  export { InlineEditRegistry } from './src/inline-edit-registry.ts';
  export { DEFAULT_SETTINGS } from './src/settings.ts';
`);

// Keep the real editor, metadata cache readers, viewed card and map together.
async function subject(t, filed = true) {
  const window = new Window();
  installDomShims(window);
  class TFile { path = 'A.md'; basename = 'A'; stat = { mtime: 1 }; }
  const file = new TFile();
  let body = 'Original';
  const app = {
    workspace: { on() {}, getActiveViewOfType: () => view },
    vault: { getMarkdownFiles: () => [file], getFileByPath: () => file, cachedRead: async () => body },
    metadataCache: { getFileCache: () => ({ frontmatter }), resolvedLinks: {} },
  };
  const { CardIndex, cardIndexConfig, CardService, DeckView, DeskService, InlineEditRegistry, DEFAULT_SETTINGS } = load({
    TFile,
    ItemView: class {
      app = app;
      contentEl = window.document.body.createDiv();
      registerEvent() {}
    },
    Scope: class { register() {} },
    Component: class { load() {} unload() {} },
    MarkdownRenderer: { async render(_app, text, target) { target.textContent = text; } },
    setIcon() {},
    getFrontMatterInfo: () => ({ contentStart: 0 }),
  }, { Element: window.Element, HTMLElement: window.HTMLElement });
  const settings = {
    ...DEFAULT_SETTINGS, showTooltips: false, titleSource: 'frontmatter', showTitleInDeck: true,
    showDeckMap: true, protectFiledCardText: false, allowCardScrolling: true,
  };
  const frontmatter = { [settings.addressProperty]: filed ? '1' : '' };
  const index = new CardIndex(app, cardIndexConfig(settings));
  const inlineEdits = new InlineEditRegistry({
    fileAtPath: () => file, read: async () => body, contentStart: () => 0, body: text => text,
    async process(f, update) { body = update(body); f.stat.mtime++; },
    async flushOpenViews() {},
  });
  const deskService = new DeskService({ async refreshViews() {}, changed() {} });
  await deskService.replace({
    piles: [{ id: 'pile', cards: [{ cardRef: file.path, kind: filed ? 'filed' : 'unfiled' }] }],
    expandedPileIds: [], unfiledPileId: filed ? null : 'pile',
  });
  const view = new DeckView({}, {
    settings, index, inlineEdits, cards: new CardService({ app, settings: () => settings }),
    pileFocusChanged() {}, deskService, bookmarks: { items: [], at: () => undefined },
  });
  t.after(async () => { await view.onClose(); await window.happyDOM.abort(); });
  const publish = () => {
    index.publish(index.buildSnapshot());
    return view.refresh('index');
  };
  view.viewedCardSession.open(file.path, { surface: 'desk', pileId: 'pile' });
  await publish();
  return {
    view, file, frontmatter, window, publish,
    begin: () => view.editCardOnDesk(file),
    finish: () => view.finishInlineEditing('outside-pointer'),
  };
}

test('a concurrent color change reaches the viewed card and Deck map when editing ends', async t => {
  const { view, file, frontmatter, publish, begin, finish } = await subject(t);
  for (const color of ['red', undefined]) {
    await begin();
    if (color) frontmatter['slipbox-card-color'] = color;
    else delete frontmatter['slipbox-card-color'];
    file.stat.mtime++;
    await publish();
    assert.ok(view.inlineEditor.isEditing);
    assert.equal(await finish(), true);
    const marker = view.contentEl.querySelector('[data-slipbox-deck-map-path="A.md"]');
    assert.equal(view.viewedCard.cardEl.dataset.slipboxCardColor, color);
    assert.equal(marker.dataset.slipboxCardColor, color);
  }
});

test('an unfiled card shows a frontmatter title matching the fallback basename', async t => {
  const { view, file, frontmatter, begin, publish, finish } = await subject(t, false);
  const title = () => view.viewedCard.cardEl.querySelector('.slipbox-card-header-title');
  assert.equal(title(), null);
  await begin();
  frontmatter['slipbox-title'] = file.basename;
  await publish();
  assert.equal(await finish(), true);
  assert.equal(title()?.textContent, file.basename);
});

test('a color already in the cache at finish does not need another index event', async t => {
  const { view, frontmatter, begin, finish } = await subject(t);
  await begin();
  frontmatter['slipbox-card-color'] = 'blue';
  assert.equal(await finish(), true);
  assert.equal(view.viewedCard.cardEl.dataset.slipboxCardColor, 'blue');
});

test('a late color update with the saved modification time still refreshes the header', async t => {
  const { view, frontmatter, begin, publish, finish } = await subject(t);
  await begin();
  assert.equal(await finish(), true);
  frontmatter['slipbox-card-color'] = 'blue';
  await publish();
  assert.equal(view.viewedCard.cardEl.dataset.slipboxCardColor, 'blue');
});

test('a body-only save preserves the mounted card and scroll position', async t => {
  const { view, window, begin, publish, finish } = await subject(t);
  const { cardEl, bodyEl } = view.viewedCard;
  bodyEl.scrollTop = 37;
  await begin();
  view.inlineEditor.textarea.value = 'Updated';
  view.inlineEditor.textarea.dispatchEvent(new window.Event('input'));
  await publish();
  assert.equal(await finish(), true);
  assert.ok(view.viewedCard.cardEl === cardEl);
  assert.equal(bodyEl.textContent, 'Updated');
  assert.equal(bodyEl.scrollTop, 37);
});
