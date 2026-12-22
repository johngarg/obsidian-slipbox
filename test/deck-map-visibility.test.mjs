import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Window } from 'happy-dom';
import { bundleFixture, installDomShims } from './helpers/view-fixture.mjs';

const load = await bundleFixture(`
  export { DeckView } from './src/deck-view.ts';
  export { DeckMapController } from './src/deck-map-controller.ts';
`);

function cards(n) {
  return Array.from({ length: n }, (_, i) => {
    const path = i + '.md';
    return { path, address: String(i), file: { path, basename: 'Card ' + i } };
  });
}

for (const orientation of ['vertical', 'horizontal']) {
  test(orientation + ' map prepares only the latest data on reveal', t => {
    const win = new Window();
    installDomShims(win);
    const { DeckView, DeckMapController } = load();
    const jumps = [];
    const controller = new DeckMapController(win.document.body.createDiv(), {
      runAfterEditing: (_, action) => action(), navigate: path => jumps.push(path),
    });
    t.after(() => { controller.dispose(); win.happyDOM.abort(); });
    const root = controller.rootElement;
    const vertical = orientation === 'vertical';
    let measurements = 0, layouts = 0, reads = 0;
    const render = controller.renderer.reconcileSections.bind(controller.renderer);
    controller.renderer.reconcileSections = (...args) => { layouts++; render(...args); };
    controller.renderer.railElement.getBoundingClientRect = () => {
      measurements++;
      return new win.DOMRect(0, 0, vertical ? 20 : 750, vertical ? 750 : 20);
    };
    const settings = { showDeckMap: false, deckOrientation: vertical ? 'horizontal' : 'vertical' };
    const snapshot = { filed: cards(70000) }, bookmarks = { items: [{ path: '13.md' }] };
    const view = Object.assign(Object.create(DeckView.prototype), {
      deckMapVisibility: { deckMapOverride: null }, deckMapController: controller,
      deckViewport: { anchorPath: '2.md', snapshot: { renderedWindow: { start: 196, end: 202 } } },
      plugin: { settings, index: { snapshot }, bookmarks, deskService: { snapshot: { piles: [] } },
        cards: { displayTitle(file) { reads++; return file.basename; }, color() { reads++; return null; } } },
    });
    view.reconcileDeckMap();
    settings.deckOrientation = orientation;
    snapshot.filed = cards(1000);
    bookmarks.items = [{ path: '800.md' }];
    view.deckViewport.anchorPath = '200.md';
    view.updateDeckMapBookmarks(new Set(['800.md']));
    view.updateDeckMapActiveUi();
    view.updateDeckMapSectionLabels();
    view.reconcileDeckMap();
    const count = selector => root.querySelectorAll('.slipbox-deck-map-' + selector).length;
    assert.deepEqual([root.hidden, reads, measurements, layouts, count('sections *')], [true, 0, 0, 0, 0]);
    t.diagnostic('70,000 cards hidden, 0 metadata reads, 0 layout passes, 0 section elements');

    view.deckMapVisibility.deckMapOverride = true;
    view.reconcileDeckMap();
    controller.setOrientation(orientation);
    assert.equal(measurements, 1);
    controller.refreshLayout(750);
    assert.deepEqual([root.hidden, reads, layouts], [false, 2000, 1]);
    assert.equal(root.getAttribute('aria-orientation'), orientation);
    assert.equal(root.getAttribute('aria-valuenow'), '201');
    assert.equal(root.getAttribute('aria-valuetext'), '200 · 201 of 1,000 · Card 200; visible 197–203; 1 bookmark');
    assert.equal(root.querySelector('.is-active').dataset.slipboxDeckMapPath, '200.md');
    assert.equal(root.querySelector('.is-bookmarked').dataset.slipboxDeckMapPath, '800.md');
    assert.equal(count('section-divider'), 750);
    assert.equal(count('section-label'), 42);
    assert.equal(count('sections *'), 1542);
    assert.equal(root.querySelector('.slipbox-deck-map-section-label').textContent, '0');
    t.diagnostic('1,000 sections at 750 px, 2,000 reads, 1 layout, 750 divider nodes, 42 labels, 1,542 section elements');
    const point = i => ({ [vertical ? 'clientY' : 'clientX']: i * 750 / 999 });
    root.dispatchEvent(new win.PointerEvent('pointermove', point(501)));
    assert.equal(root.querySelector('.slipbox-deck-map-readout').textContent, '501 · Card 501');
    root.dispatchEvent(new win.MouseEvent('click', point(800)));
    assert.deepEqual(jumps, ['800.md']);
  });
}
