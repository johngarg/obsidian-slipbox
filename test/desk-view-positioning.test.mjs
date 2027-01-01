import { bundleFixture, installDomShims, idleInlineEditor, deckDragFixture } from './helpers/view-fixture.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { Window } from 'happy-dom';

const load = await bundleFixture(`
  export { default as Plugin } from './src/main.ts';
  export { DeckCardDragController } from './src/deck-card-drag.ts';
  export { DeckView } from './src/deck-view.ts';
  export { DeckViewport } from './src/deck-viewport.ts';
  export { DeskRenderer } from './src/desk-view.ts';
  export { DeskService } from './src/desk-service.ts';
  export { saveDesk } from './src/desk-storage.ts';
  export { PilesView } from './src/piles-view.ts';
  export { DEFAULT_SETTINGS } from './src/settings.ts';
`);
const stylesheet = readFileSync('styles.css', 'utf8');
const tick = () => new Promise(resolve => setImmediate(resolve));
const plain = value => JSON.parse(JSON.stringify(value));

// Real settings publication, Deck refresh, Desk rendering, and pointer handlers.
// The fixture supplies the Deck pane shell, host services and browser measurements.
async function subject(t, { orientation = 'horizontal', model = 'drawer', positions = [{ x: 400, y: 250 }, { x: -800, y: 200 }], expanded = false, hidden = false, more = [] } = {}) {
  const window = new Window(), doc = window.document, menus = [], frames = new Map(), renders = [];
  let frameId = 0;
  window.requestAnimationFrame = cb => { frames.set(++frameId, cb); return frameId; };
  window.cancelAnimationFrame = id => frames.delete(id);
  installDomShims(window);
  class TFile { constructor(path) { this.path = path; this.basename = path.replace('.md', ''); this.extension = 'md'; } }
  class Menu {
    constructor() { this.items = []; menus.push(this); }
    static forEvent() { return new Menu(); }
    addSeparator() { return this; }
    addItem(callback) { const item = { setTitle(title) { this.title = title; return this; }, setIcon() { return this; }, setSection() { return this; }, setWarning() { return this; }, setDisabled(value) { this.disabled = value; return this; }, onClick(cb) { this.click = cb; return this; } }; callback(item); this.items.push(item); return this; }
    showAtMouseEvent() {}
  }
  const modals = [];
  class Modal { constructor() { this.contentEl = doc.createElement('div'); } open() { modals.push(this); } close() { this.onClose(); } }
  const obsidian = new Proxy({ TFile, Menu, Modal, setIcon() {}, Notice: class {}, Component: class { load() {} unload() {} },
    MarkdownRenderer: { async render(_app, body, el, path) { renders.push(path); el.textContent = body; } } }, { get: (target, key) => target[key] ?? class {} });
    const exports = load(obsidian, { HTMLElement: window.HTMLElement, Element: window.Element, CSS: window.CSS });
  const { Plugin, DeckView, DeckViewport, DeskRenderer, DeskService, DEFAULT_SETTINGS } = exports;
  const files = ['A.md', 'B.md', 'C.md', ...more].map(path => new TFile(path));
  const filed = files.map((file, index) => ({ file, path: file.path, address: String(index + 1) }));
  const style = doc.createElement('style'); style.textContent = stylesheet; doc.head.append(style);
  const p = Object.create(Plugin.prototype), views = [], notices = [], created = [];
  Object.assign(p, { settings: { ...DEFAULT_SETTINGS, deckOrientation: orientation, deckStackModel: model, showTooltips: false, showBranchLabels: false, highlightBranchLinks: false },
    index: { snapshot: { filed }, fileAtPath: path => files.find(f => f.path === path), filedByFile: file => filed.find(c => c.file === file),
      filedByPath: path => filed.find(c => c.path === path), filedIndexForPath: path => filed.findIndex(c => c.path === path), readBody: async () => 'Card body', incomingBranchesForPath:()=>[], branchLinksForPath:()=>[] },
    indexRuntime: { configure() {} }, persistState: async () => {}, updateProblemStatusBarItem() {},
    cards: { color: () => null, displayTitle: file => file.basename, title: file => file.basename, filedLabel: path => path.replace('.md', ''),
      async createAtDeskPosition(position) { created.push(plain(position)); }, async createInPile(id) { created.push(id); } },
    bookmarks: { at: () => undefined }, deskCanvas: { hasActiveCanvas: () => false },
    app: { workspace: { getLeavesOfType: () => views.map(view => ({ view })) }, metadataCache: { getFileCache: () => ({ links: [] }) } },
  });
  p.deskService = new DeskService({ indexRuntime: p.indexRuntime, refreshViews: reason => p.refreshDeckViews(reason), changed() {}, notify: message => notices.push(message) });
  await p.deskService.replace({ piles: positions.map((position, i) => ({ id: `p${i}`, cards: [{cardRef: files[i].path, kind: 'filed'}], ...(position ? {position} : {}) })), expandedPileIds: expanded ? ['p0'] : [], unfiledPileId: null });
  async function addView(width = 1200, height = 800, pan = [37, -19]) {
    const content = doc.body.createDiv({cls:'view-content slipbox-deck-view'}), stage = content.createDiv({cls:'slipbox-deck-stage'}), space = stage.createDiv({cls:'slipbox-space'});
    const view = Object.create(DeckView.prototype);
    Object.assign(view, {localBranchView:{updatePosition(){}},plugin:p,contentEl:content,stageEl:stage,spaceEl:space,deckViewport:new DeckViewport(),
      inlineEditor: idleInlineEditor(),viewportCenteringFrame:null,
      filingSession:{refresh(){},snapshot:null,isActive:false},cardScrollPositions:new Map(),viewedCardSession:{isViewing:()=>false,snapshot:null},viewedCard: {cardEl: null, filingEditor: null},
      cardFocus:{surface:'desk',path:'A.md',pileId:'p0'},spaceOffsetX:pan[0],spaceOffsetY:pan[1]});
    view.deckViewport.navigate('A.md',filed);
    const actions = {addDeckOrderingMenuItems: menu => view.addDeckOrderingMenuItems(menu),runAfterEditing:async (_reason,action)=>{await action();return true;},isDeskCardFocused:(path,pileId)=>view.cardFocus?.path===path&&view.cardFocus?.pileId===pileId,
      focusDeskCard:(path,pileId)=>{view.cardFocus={surface:'desk',path,pileId};},canRunAction:()=>false,runAction:()=>false,runCardAction:()=>false,filingInputFocusChanged(){}};
    view.deskRenderer=new DeskRenderer(p.app,p,actions);
    view.measure = {width,height,pileWidth:376,pileHeight:258,hidden,defaultTop:228};
    const rect=(x,y,w,h)=>new window.DOMRect(x,y,w,h);
    stage.getBoundingClientRect=()=>rect(0,0,view.measure.width,view.measure.height);
    space.getBoundingClientRect=()=>rect(pan[0],pan[1],view.measure.width,view.measure.height);
    Object.defineProperties(stage,{clientWidth:{get:()=>view.measure.hidden?0:view.measure.width},clientHeight:{get:()=>view.measure.hidden?0:view.measure.height}});
    view.installMeasurements=()=>{
      const {width:w,height:h,pileWidth:pw,pileHeight:ph,defaultTop:dt}=view.measure;
      const anchor=view.deskRenderer.pilesAnchorEl,guide=space.querySelector('.slipbox-desk-default-anchor');
      if(anchor)anchor.getBoundingClientRect=()=>rect(pan[0]+w/2-pw/2,pan[1]+h/2-ph/2,pw,ph);
      if(guide)guide.getBoundingClientRect=()=>p.settings.deckOrientation==='vertical'?rect(pan[0]+w-24-pw,pan[1]+24,pw,ph):rect(pan[0]+w/2-pw/2,pan[1]+dt-24-ph,pw,ph);
      for(const el of space.querySelectorAll('.slipbox-desk-pile'))el.getBoundingClientRect=()=>rect(pan[0]+w/2+parseFloat(el.style.getPropertyValue('--slipbox-pile-x'))-pw/2,pan[1]+h/2+parseFloat(el.style.getPropertyValue('--slipbox-pile-y'))-ph/2,pw,ph);
    };
    view.renderDeck=async()=>{
      view.deskRenderer.clear();space.replaceChildren();
      Object.assign(content.dataset,{deckOrientation:p.settings.deckOrientation,deckStackModel:p.settings.deckStackModel,deskCardSize:p.settings.deskCardSize});
      space.style.transform=`translate(${pan[0]}px, ${pan[1]}px)`;space.style.setProperty('--slipbox-deck-top',view.measure.defaultTop+'px');
      view.deskRenderer.render(stage,space,null,null);
      view.installMeasurements();
      view.deskRenderer.positionPiles?.();
    };
    view.cardDrag = deckDragFixture(view, exports.DeckCardDragController);
    views.push(view);await view.refresh();return view;
  }
  const view=await addView();await tick();
  t.after(()=>{for(const v of views){v.deskRenderer.clear();v.cardDrag.dispose();}window.happyDOM.abort();});
  return {...exports,p,view,views,window,menus,modals,notices,created,addView,renders,
    pointer(target,type,x,y){target.dispatchEvent(new window.PointerEvent(type,{bubbles:true,cancelable:true,pointerId:7,button:0,buttons:type==='pointerup'?0:1,clientX:x,clientY:y}));},
    pile:(id='p0',v=view)=>[...v.spaceEl.querySelectorAll('.slipbox-desk-pile')].find(el=>el.dataset.pileId===id),
    frame:async()=>{const jobs=[...frames.values()];frames.clear();jobs.forEach(cb=>cb(1000));await tick();},
  };
}

for(const orientation of ['horizontal','vertical'])for(const model of ['drawer','fan']){
  test(`${orientation} ${model}: automatic piles are placed once; new piles follow the new orientation`,async t=>{
    const s=await subject(t,{orientation,model,positions:[null,null],expanded:true});
    const original=plain(s.p.deskService.snapshot);
    assert.deepEqual(original.piles[0].position,orientation==='horizontal'?{x:0,y:-325}:{x:388,y:-247});
    assert.equal(s.pile().classList.contains('is-awaiting-position'),false);
    const before=coordinates(s);
    await s.p.toggleDeckOrientation();await tick();
    assert.deepEqual(coordinates(s),before);
    assert.deepEqual(plain(s.p.deskService.snapshot),original);
    await s.p.deskService.replace({...original,piles:[...original.piles,{id:'new',cards:[{cardRef:'C.md',kind:'filed'}]}]});await tick();
    const initialized=plain(s.p.deskService.snapshot),last=initialized.piles[2].position;
    assert.ok(Math.abs(last.x-(orientation==='horizontal'?433.12:45.12))<1e-9);
    assert.equal(last.y,orientation==='horizontal'?-175:-253);
    assert.deepEqual(initialized.piles.slice(0,2),original.piles);
    await s.p.deskService.replace({...initialized,piles:[initialized.piles[2],...initialized.piles.slice(0,2)]});
    await s.p.toggleDeckOrientation();await tick();
    assert.deepEqual(plain(s.p.deskService.snapshot.piles.map(p=>p.position)),[last,...original.piles.map(p=>p.position)]);
  });

  test(`${orientation} ${model}: size, pane and alignment changes do not rewrite Desk coordinates`,async t=>{
    const s=await subject(t,{orientation,model,positions:[{x:180.125,y:-110.375},{x:-150.25,y:100.875}],expanded:true});
    const original=plain(s.p.deskService.snapshot);
    for(const [width,height] of [[296,205],[376,258],[456,311],[311.75,206.5]])for(const top of [12,120,228]){
      Object.assign(s.view.measure,{pileWidth:width,pileHeight:height,defaultTop:top});
      await s.view.refresh();const before=coordinates(s);
      await s.p.toggleDeckOrientation();assert.deepEqual(coordinates(s),before);
      Object.assign(s.view.measure,{width:240,height:180});await s.view.refresh();
      const small=coordinates(s);await s.p.toggleDeckOrientation();assert.deepEqual(coordinates(s),small);
      assert.deepEqual(plain(s.p.deskService.snapshot),original);
      Object.assign(s.view.measure,{width:1200,height:800});
    }
  });
}

test('hidden and zero-size panes defer placement; the first visible pane wins for all views',async t=>{
  const s=await subject(t,{positions:[null,null],hidden:true});
  assert.equal(s.p.deskService.snapshot.piles[0].position,undefined);
  assert.equal(s.pile().classList.contains('is-awaiting-position'),true);
  const other=await s.addView(900,700,[-60.25,18.75]);other.measure.hidden=false;
  assert.equal(other.deskRenderer.positionPiles(),true);await tick();
  const initialized=plain(s.p.deskService.snapshot);
  assert.deepEqual(initialized.piles[0].position,{x:0,y:-275});
  s.view.measure.hidden=false;await s.view.refresh();
  const firstBefore=coordinates(s),secondBefore=coordinates(s,other);
  await s.p.toggleDeckOrientation();
  assert.deepEqual(coordinates(s),firstBefore);assert.deepEqual(coordinates(s,other),secondBefore);
  assert.deepEqual(plain(s.p.deskService.snapshot),initialized);
});

test('unavailable guide measurements and an unsettled Deck cannot initialize or reveal piles',async t=>{
  const s=await subject(t,{positions:[null],hidden:true});s.view.measure.hidden=false;
  assert.equal(s.view.deskRenderer.positionPiles(false),false);
  s.view.deskRenderer.defaultAnchorEl.getBoundingClientRect=()=>new s.window.DOMRect(0,0,0,258);
  assert.equal(s.view.deskRenderer.positionPiles(),false);
  assert.equal(s.p.deskService.snapshot.piles[0].position,undefined);
  assert.equal(s.pile().classList.contains('is-awaiting-position'),true);
  s.view.installMeasurements();assert.equal(s.view.deskRenderer.positionPiles(),true);await tick();
  assert.deepEqual(plain(s.p.deskService.snapshot.piles[0].position),{x:0,y:-325});
});

for(const orientation of ['horizontal','vertical']){
  for(const outcome of ['move','cancel'])test(`${orientation}: whole-pile ${outcome} after toggling uses workspace coordinates`,async t=>{
    const s=await subject(t,{orientation});await s.p.toggleDeckOrientation();
    const pile=s.pile(),state=plain(s.p.deskService.snapshot);
    s.window.document.elementsFromPoint=()=>[s.view.stageEl];
    s.pointer(pile,'pointerdown',20,20);await tick();s.pointer(pile,'pointermove',34,27);
    assert.equal(pile.style.translate,'14px 7px');
    s.pointer(pile,outcome==='cancel'?'pointercancel':'pointerup',34,27);await tick();
    assert.equal(pile.style.translate,'');assert.equal(pile.classList.contains('is-dragging'),false);
    if(outcome==='cancel')assert.deepEqual(plain(s.p.deskService.snapshot),state);
    else assert.deepEqual(plain(s.p.deskService.snapshot.piles[0].position),{x:414,y:257});
  });

  for(const outcome of ['workspace','pile','invalid','cancel'])test(`${orientation}: Desk-card ${outcome} after toggling`,async t=>{
    const s=await subject(t,{orientation,expanded:true});await s.p.toggleDeckOrientation();
    const card=s.pile().querySelector('.slipbox-desk-card'),state=plain(s.p.deskService.snapshot),target=s.pile('p1');
    s.window.document.elementsFromPoint=()=>outcome==='pile'?[target,s.view.stageEl]:[s.view.stageEl];
    s.pointer(card,'pointerdown',20,20);await tick();s.pointer(card,'pointermove',34,27);
    const end=outcome==='invalid'?[-10,100]:[90,100];
    s.pointer(card,outcome==='cancel'?'pointercancel':'pointerup',...end);await tick();
    assert.equal(card.style.translate,'');assert.equal(card.classList.contains('is-dragging'),false);
    const next=plain(s.p.deskService.snapshot);
    if(outcome==='invalid'||outcome==='cancel')assert.deepEqual(next,state);
    else if(outcome==='pile'){
      assert.equal(next.piles.length,1);assert.deepEqual(next.piles[0].position,state.piles[1].position);
      assert.equal(next.piles[0].cards.length,2);
    }else assert.deepEqual(next.piles.find(p=>p.cards.some(c=>c.cardRef==='A.md')).position,{x:-547,y:-281});
  });

  test(`${orientation}: Deck header drop, background creation and splitting share the stable frame`,async t=>{
    const s=await subject(t,{orientation});await s.p.toggleDeckOrientation();
    const deck=s.view.spaceEl.createDiv({cls:'slipbox-deck-cards'}),card=deck.createDiv({cls:'slipbox-card'}),header=card.createDiv({cls:'slipbox-card-address-row'});
    s.view.deckCardsEl=deck;s.view.inlineEditor.runAfter=async(_reason,action)=>{await action();return true;};
    s.view.cardDrag.attach(header,card,s.p.index.filedByPath('C.md'));
    s.window.document.elementsFromPoint=()=>[s.view.stageEl];
    s.pointer(header,'pointerdown',20,20);await tick();s.pointer(header,'pointermove',30,20);s.pointer(header,'pointerup',90,100);await tick();
    assert.equal(card.parentElement,deck);assert.equal(card.style.translate,'');
    assert.deepEqual(plain(s.p.deskService.snapshot.piles.find(p=>p.cards.some(c=>c.cardRef==='C.md')).position),{x:-547,y:-168});
    s.view.stageEl.dispatchEvent(new s.window.MouseEvent('contextmenu',{bubbles:true,clientX:90,clientY:100}));
    await s.menus.at(-1).items.find(i=>i.title==='New card here').click();
    assert.deepEqual(s.created,[{x:-547,y:-281}]);
    const state=plain(s.p.deskService.snapshot),a=state.piles.find(p=>p.id==='p0');
    await s.p.deskService.replace({...state,piles:[{...a,cards:[...a.cards,{cardRef:'C.md',kind:'filed'}]},state.piles.find(p=>p.id==='p1')],expandedPileIds:['p0']});
    const source=s.pile().querySelector('[data-card-ref="C.md"]');
    source.dispatchEvent(new s.window.MouseEvent('contextmenu',{bubbles:true}));
    const split=s.menus.at(-1).items.find(i=>i.title==='Split into new pile');
    assert.ok(split,JSON.stringify(s.menus.at(-1).items.map(i=>i.title)));
    await split.click();await tick();
    assert.deepEqual(plain(s.p.deskService.snapshot.piles.find(p=>p.cards.some(c=>c.cardRef==='C.md')).position),{x:438,y:288});
  });
}

test('two panes keep unrelated previews and scroll through move, cycle, expansion and collapse', async t => {
  const s = await subject(t);
  const service = s.p.deskService;
  const [a, b] = service.snapshot.piles;
  await service.replace({ ...service.snapshot, piles: [
    { ...a, cards: [...a.cards, { cardRef: 'C.md', kind: 'filed' }] }, b,
  ] });
  await s.addView(950, 710, [-80, 14]);
  await tick();
  const saved = s.views.map((v, i) => {
    const body = s.pile('p1', v).querySelector('.slipbox-desk-card-preview');
    body.scrollTop = 137 + i;
    return { body, moved: s.pile('p0', v) };
  });
  const reads = [];
  s.p.index.readBody = async file => { reads.push(file.path); return 'Card body'; };
  s.renders.length = 0;
  const checkOtherPile = () => s.views.forEach((v, i) => {
    const body = s.pile('p1', v).querySelector('.slipbox-desk-card-preview');
    assert.ok(body === saved[i].body);
    assert.equal(body.scrollTop, 137 + i);
    assert.equal(body.textContent, 'Card body');
    assert.equal(v.deskRenderer.pilesAnchorEl.querySelectorAll(':scope > .slipbox-visually-hidden').length, 2);
  });
  s.window.document.elementsFromPoint = () => [s.view.stageEl];
  const pile = s.pile();
  const second = s.views[1];
  second.inlineEditor.isEditing = true;
  second.inlineEditor.onRefresh = () => assert.fail('moving a pile interrupted editing');
  s.pointer(pile, 'pointerdown', 20, 20);
  await tick();
  s.pointer(pile, 'pointermove', 34, 27);
  s.pointer(pile, 'pointerup', 34, 27);
  await tick();
  s.views.forEach((v, i) => {
    const moved = s.pile('p0', v);
    assert.ok(moved === saved[i].moved);
    assert.equal(moved.style.getPropertyValue('--slipbox-pile-x'), '414px');
    assert.equal(moved.style.getPropertyValue('--slipbox-pile-y'), '257px');
    assert.equal(moved.style.translate, '');
  });
  checkOtherPile();
  assert.deepEqual(reads, []);
  assert.deepEqual(s.renders, []);

  second.inlineEditor = idleInlineEditor();
  pile.querySelector('.slipbox-desk-pile-cycle.is-next').click();
  await tick();
  for (const v of s.views) {
    assert.equal(s.pile('p0', v).querySelector('.slipbox-desk-card').dataset.cardRef, 'C.md');
    assert.equal(v.cardFocus.path, 'C.md');
  }
  checkOtherPile();
  assert.deepEqual(s.renders, ['C.md', 'C.md']);
  await service.setPileExpanded('p0', true);
  await tick();
  for (const v of s.views) {
    // Browsing changed the visible card, not the saved order, and focus stays on it.
    assert.deepEqual([...s.pile('p0', v).querySelectorAll('.slipbox-desk-card')].map(el => el.dataset.cardRef), ['A.md', 'C.md']);
    assert.equal(v.cardFocus.path, 'C.md');
  }
  checkOtherPile();
  s.pile().querySelector('[data-card-ref="C.md"]').focus();
  await service.setPileExpanded('p0', false);
  await tick();
  checkOtherPile();
  assert.ok(s.window.document.activeElement === s.pile());
  for (const v of s.views) {
    const collapsed = s.pile('p0', v);
    assert.equal(collapsed.getAttribute('aria-expanded'), 'false');
    assert.equal(collapsed.querySelector('.is-card-focused').dataset.cardRef, 'A.md');
    assert.equal(v.cardFocus.path, 'A.md');
    v.installMeasurements();
    const bounds = collapsed.getBoundingClientRect();
    s.window.document.elementsFromPoint = () => [collapsed, v.stageEl];
    const drop = v.deskRenderer.pileDropState('p1', bounds.x + bounds.width / 2,
      bounds.y + bounds.height / 2, s.pile('p1', v), { x: 0, y: 0 });
    assert.equal(drop.piles.length, 1);
    assert.equal(drop.piles[0].id, 'p0');
  }
  assert.ok(!reads.includes('B.md'));
  assert.ok(!s.renders.includes('B.md'));
  t.diagnostic('Two panes, zero reads or renders on move, zero unrelated reads or renders across all four changes');
});

const names = s => Array.from(s.p.deskService.snapshot.piles, pile => pile.name);
const refs = s => plain(s.p.deskService.snapshot.piles.map(pile => pile.cards.map(card => card.cardRef)));
function openMenu(s, target) {
  target.dispatchEvent(new s.window.MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 300, clientY: 200 }));
  const { items } = s.menus.at(-1);
  return { titles: items.map(item => item.title), item: title => items.find(item => item.title === title) };
}

test('piles can be named, emptied, renamed and removed from their menus', async t => {
  const s = await subject(t);
  assert.equal(s.pile().querySelector('.slipbox-desk-pile-label'), null);
  openMenu(s, s.pile()).item('Name pile…').click();
  await tick();
  s.modals.at(-1).finish('Draft');
  await tick();
  assert.equal(s.pile().querySelector('.slipbox-desk-pile-name').textContent, 'Draft');
  openMenu(s, s.pile()).item('Return filed cards in this pile').click();
  await tick();
  const empty = s.pile();
  assert.deepEqual(names(s), ['Draft', undefined]);
  assert.ok(empty.classList.contains('is-empty'));
  assert.equal(empty.querySelector('.slipbox-desk-pile-count'), null);
  const menu = openMenu(s, empty);
  for (const title of ['Return filed cards in this pile', 'Lay out pile on Canvas…', 'Create Canvas from pile…']) {
    assert.equal(menu.item(title).disabled, true, title);
  }
  assert.ok(!menu.titles.includes('Remove name'));
  // Focus needs a card, so it falls to the pile that has one.
  assert.deepEqual(plain(s.view.focusablePiles.map(pile => pile.id)), ['p1']);
  menu.item('Rename pile…').click();
  await tick();
  s.modals.at(-1).finish('Chapter');
  await tick();
  assert.equal(s.pile().querySelector('.slipbox-desk-pile-name').textContent, 'Chapter');
  openMenu(s, s.pile()).item('Remove pile').click();
  await tick();
  assert.deepEqual(plain(s.p.deskService.snapshot.piles.map(pile => pile.id)), ['p1']);
});

test('a Desk with only an empty named pile is drawn, and Unfiled cannot be renamed', async t => {
  const s = await subject(t);
  await s.p.deskService.replace({ piles: [], expandedPileIds: [], unfiledPileId: null });
  openMenu(s, s.view.stageEl).item('New named pile here…').click();
  await tick();
  s.modals.at(-1).finish('Ideas');
  await tick();
  assert.equal(s.view.spaceEl.querySelector('.slipbox-desk-pile-name').textContent, 'Ideas');
  await s.p.deskService.replace({ piles: [{ id: 'home', cards: [{ cardRef: 'A.md', kind: 'unfiled' }], position: { x: 0, y: 0 } }], expandedPileIds: [], unfiledPileId: 'home' });
  const label = () => s.pile('home').querySelector('.slipbox-desk-pile-name').textContent;
  assert.equal(label(), 'Unfiled');
  s.p.settings = { ...s.p.settings, unfiledPileLabel: 'Inbox' };
  await s.view.refresh();
  assert.equal(label(), 'Inbox');
  const { titles } = openMenu(s, s.pile('home'));
  assert.ok(!titles.some(title => /name/i.test(title)), titles.join());
});

test('missing notes are counted, listed and removable', async t => {
  const s = await subject(t);
  const [first, second] = s.p.deskService.snapshot.piles;
  const missing = ['Gone.md', 'Later.md'].map((cardRef, i) => ({ card: { cardRef, kind: 'filed' }, after: i ? 'Gone.md' : 'A.md' }));
  await s.p.deskService.replace({ ...s.p.deskService.snapshot, piles: [{ ...first, missing }, second] });
  assert.equal(s.pile().querySelector('.slipbox-desk-pile-missing').textContent, '2 notes not found');
  openMenu(s, s.pile()).item('Remove missing cards').click();
  await tick();
  assert.equal(s.pile().querySelector('.slipbox-desk-pile-label'), null);
  assert.deepEqual(refs(s), [['A.md'], ['B.md']]);
});

test('a card menu left open acts on the latest Desk', async t => {
  const s = await subject(t, { expanded: true });
  const move = openMenu(s, s.pile().querySelector('.slipbox-desk-card')).item('Move to next pile');
  const { piles } = s.p.deskService.snapshot;
  await s.p.deskService.replace({ ...s.p.deskService.snapshot, piles: [
    piles[0], { ...piles[1], name: 'Synced', cards: [...piles[1].cards, { cardRef: 'C.md', kind: 'filed' }] },
  ] });
  move.click();
  await tick();
  assert.deepEqual(names(s), ['Synced']);
  assert.deepEqual(refs(s), [['B.md', 'C.md', 'A.md']]);
});

for (const confirmed of [true, false]) {
  test(`dropping one named pile on another asks first (${confirmed ? 'merge' : 'cancel'})`, async t => {
    const s = await subject(t);
    await s.p.deskService.namePile('p0', 'One');
    await s.p.deskService.namePile('p1', 'Two');
    s.view.installMeasurements();
    const target = s.pile('p1'), bounds = target.getBoundingClientRect();
    s.window.document.elementsFromPoint = () => [target, s.view.stageEl];
    s.pointer(s.pile(), 'pointerdown', 20, 20);
    await tick();
    const [x, y] = [bounds.x + bounds.width / 2, bounds.y + bounds.height / 2];
    s.pointer(s.pile(), 'pointermove', x, y);
    s.pointer(s.pile(), 'pointerup', x, y);
    await tick();
    assert.deepEqual(names(s), ['One', 'Two']);
    assert.equal(s.pile().style.translate, '');
    const modal = s.modals.at(-1);
    modal.onOpen();
    [...modal.contentEl.querySelectorAll('button')].at(confirmed ? 1 : 0).click();
    await tick();
    assert.deepEqual(names(s), confirmed ? ['Two'] : ['One', 'Two']);
    assert.deepEqual(refs(s), confirmed ? [['B.md', 'A.md']] : [['A.md'], ['B.md']]);
  });
}

test('returning all filed cards asks only when a named pile would lose cards', async t => {
  const s = await subject(t);
  const start = s.p.deskService.snapshot;
  await s.view.returnAllFiledCards(null);
  assert.equal(s.modals.length, 0);
  assert.deepEqual(refs(s), []);
  await s.p.deskService.replace(start);
  await s.p.deskService.namePile('p0', 'Draft');
  for (const confirmed of [false, true]) {
    const done = s.view.returnAllFiledCards(null);
    const modal = s.modals.at(-1);
    modal.onOpen();
    assert.match(modal.contentEl.textContent, /“Draft”/);
    [...modal.contentEl.querySelectorAll('button')].at(confirmed ? 1 : 0).click();
    await done;
    assert.deepEqual(refs(s), confirmed ? [[]] : [['A.md'], ['B.md']]);
  }
  assert.deepEqual(names(s), ['Draft']);
});

function coordinates(s,view=s.view){
  const root=s.window.getComputedStyle(view.deskRenderer.pilesAnchorEl);
  return {top:root.top,left:root.left,right:root.right,transform:root.transform,
    piles:[...view.spaceEl.querySelectorAll('.slipbox-desk-pile')].map(el=>({id:el.dataset.pileId,x:el.style.getPropertyValue('--slipbox-pile-x'),y:el.style.getPropertyValue('--slipbox-pile-y')}))};
}

for(const orientation of ['horizontal','vertical'])for(const model of ['drawer','fan']){
  test(`${orientation} ${model}: toggling with positioned edge piles preserves their coordinate frame`,async t=>{
    const s=await subject(t,{orientation,model}), before=coordinates(s), state=plain(s.p.deskService.snapshot),focus=plain(s.view.cardFocus),pan=s.view.spaceEl.style.transform;
    for(let i=0;i<4;i++){
      await s.p.toggleDeckOrientation();
      assert.deepEqual(coordinates(s),before);
      assert.deepEqual(plain(s.p.deskService.snapshot),state);
      assert.deepEqual(plain(s.view.cardFocus),focus);
      assert.equal(s.view.spaceEl.style.transform,pan);
    }
  });
}

test('a confirmation for Draft cannot clear a newly synced Chapter pile', async t => {
  const s = await subject(t);
  const desk = s.p.deskService;
  await desk.namePile('p0', 'Draft');
  const done = s.view.returnAllFiledCards(null);
  const modal = s.modals.at(-1);
  modal.onOpen();
  assert.match(modal.contentEl.textContent, /“Draft”/);
  assert.doesNotMatch(modal.contentEl.textContent, /Chapter/);
  const filed = s.p.index.snapshot.filed;
  filed.forEach(({ file }) => { file.stat = { mtime: 1 }; });
  desk.restore({ piles: [
    { id: 'p0', name: 'Draft', cards: [{ path: 'A.md', kind: 'filed' }] },
    { id: 'p2', name: 'Chapter', cards: [{ path: 'C.md', kind: 'filed' }] },
  ], unfiledPileId: null });
  desk.reconcile({ filed, unfiled: [] });
  assert.deepEqual(plain(desk.pathsInPile('p2')), ['C.md']);
  modal.contentEl.querySelector('button.mod-cta').click();
  await done;
  assert.deepEqual(plain(desk.pathsInPile('p2')), ['C.md']);
});

test('a merge confirmation cannot discard a changed source name', async t => {
  const s = await subject(t);
  const desk = s.p.deskService;
  await desk.namePile('p0', 'Notes');
  await desk.namePile('p1', 'Chapter');
  const done = s.view.deskRenderer.confirmMerge('p0', 'p1');
  const modal = s.modals.at(-1);
  modal.onOpen();
  assert.match(modal.contentEl.textContent, /“Notes”/);
  await desk.namePile('p0', 'Ideas');
  modal.contentEl.querySelector('button.mod-cta').click();
  await done;
  assert.deepEqual(names(s), ['Ideas', 'Chapter']);
});

test('returning cards checks for new filed cards even if the pile name stays the same', async t => {
  const s = await subject(t);
  const desk = s.p.deskService;
  await desk.namePile('p0', 'Draft');
  const done = s.view.returnAllFiledCards(null);
  const modal = s.modals.at(-1);
  modal.onOpen();
  const [first, second] = desk.snapshot.piles;
  await desk.replace({ ...desk.snapshot, piles: [
    { ...first, cards: [...first.cards, { cardRef: 'C.md', kind: 'filed' }] }, second,
  ] });
  modal.contentEl.querySelector('button.mod-cta').click();
  await done;
  assert.deepEqual(refs(s), [['A.md', 'C.md'], ['B.md']]);
});

test('changing only the position of a merge target keeps the confirmation valid', async t => {
  const s = await subject(t);
  const desk = s.p.deskService;
  await desk.namePile('p0', 'One');
  await desk.namePile('p1', 'Two');
  const done = s.view.deskRenderer.confirmMerge('p0', 'p1');
  const modal = s.modals.at(-1);
  modal.onOpen();
  const [source, target] = desk.snapshot.piles;
  const position = { x: 17, y: 29 };
  await desk.replace({ ...desk.snapshot, piles: [source, { ...target, position }] });
  modal.contentEl.querySelector('button.mod-cta').click();
  await done;
  assert.deepEqual(refs(s), [['B.md', 'A.md']]);
  assert.deepEqual(plain(desk.snapshot.piles[0].position), position);
});

test('paging near the end of a large closed pile takes linear work and wraps the stack', async t => {
  const s = await subject(t);
  const desk = s.p.deskService;
  let reads = 0;
  const paths = [...Array.from({ length: 998 }, (_, i) => `Note ${i}.md`), 'C.md', 'A.md'];
  const cards = paths.map(path => ({
    kind: 'filed',
    get cardRef() { reads++; return path; },
  }));
  const pile = { ...desk.snapshot.piles[0], cards, top: 'A.md' };
  await desk.replace({ ...desk.snapshot, piles: [pile] });
  reads = 0;
  s.pile().querySelector('.slipbox-desk-pile-cycle.is-previous').click();
  await tick();
  assert.equal(s.pile().querySelector('.slipbox-desk-card').dataset.cardRef, 'C.md');
  assert.equal(s.pile().querySelectorAll('.slipbox-desk-stack-layer').length, 7);
  assert.equal(desk.snapshot.piles[0].cards, cards);
  // Count path reads across cycling, focus and rendering instead of timing the machine.
  assert.ok(reads < 10 * cards.length, `Read ${reads} paths for ${cards.length} cards`);
});

for (const orientation of ['horizontal', 'vertical']) {
  test(`${orientation}: going to a pile pans only when it is out of view and focuses its top card`, async t => {
    const s = await subject(t, { orientation, positions: [{ x: 0, y: 0 }, { x: -3000, y: 200 }] });
    Object.assign(s.view, { renderedCards: [], drawerTransition: { cancelPan() {} }, spaceRecenteringTimer: null, renderBookmarkEdgeTabs() {}, queueRenderWindowRefresh() {} });
    const before = plain(s.p.deskService.snapshot);
    await s.view.goToPile('p0');
    assert.deepEqual([s.view.spaceOffsetX, s.view.spaceOffsetY], [37, -19]);
    await s.view.goToPile('p1');
    // The pile is centred across, and does not move along the axis on which it is visible.
    assert.deepEqual([s.view.spaceOffsetX, s.view.spaceOffsetY], [3000, -19]);
    assert.deepEqual(plain(s.view.cardFocus), { surface: 'desk', path: 'B.md', pileId: 'p1' });
    assert.equal(s.view.focusedPileId, 'p1');
    assert.deepEqual(plain(s.p.deskService.snapshot), before);
  });
}

test('an empty pile is shown without taking focus, and a missing one is ignored', async t => {
  const s = await subject(t, { positions: [{ x: 0, y: 0 }] });
  Object.assign(s.view, { renderedCards: [], drawerTransition: { cancelPan() {} }, spaceRecenteringTimer: null, renderBookmarkEdgeTabs() {}, queueRenderWindowRefresh() {} });
  const id = await s.p.deskService.addNamedPile('Later', { x: 0, y: 2000 });
  s.view.installMeasurements();
  await s.view.goToPile(id);
  assert.equal(s.view.spaceOffsetY, -2000);
  assert.equal(s.view.focusedPileId, 'p0');
  await s.view.goToPile('gone');
  assert.equal(s.view.spaceOffsetY, -2000);
  assert.equal(s.view.pendingPileId, null);
});

test('a pile on a Desk that is not laid out yet is shown once it is', async t => {
  const s = await subject(t, { positions: [null, { x: 2500, y: 0 }], hidden: true });
  Object.assign(s.view, { renderedCards: [], drawerTransition: { cancelPan() {} }, spaceRecenteringTimer: null, renderBookmarkEdgeTabs() {}, queueRenderWindowRefresh() {},
    cardFooters: { scheduleLayout() {} }, positionCards() { return this.deskRenderer.positionPiles(); }, positioningRetriesRemaining: 0 });
  await s.view.goToPile('p1');
  assert.equal(s.view.spaceOffsetX, 37);
  s.view.flushScheduledCardPositioning();
  assert.equal(s.view.pendingPileId, 'p1');
  s.view.measure.hidden = false;
  s.view.flushScheduledCardPositioning();
  assert.equal(s.view.spaceOffsetX, -2500);
  assert.equal(s.view.pendingPileId, null);
});

/**
 * The sidebar list beside the 1200 px wide Desk, and the pointer over part of it.
 * Each pile fills the height of the list, and `over` brings one under the pointer.
 */
function sidebar(s, listed = {}) {
  const { document, DOMRect } = s.window, list = document.body.createDiv({ cls: 'slipbox-piles-list' });
  const rect = (el, measure) => { el.getBoundingClientRect = () => { const [top, height] = measure(); return new DOMRect(1200, top, 300, height); }; };
  let shown = 0;
  rect(list, () => [0, 800]);
  const rows = new Map(s.p.deskService.snapshot.piles.map(({ id }, index) => {
    const item = list.createDiv({ cls: 'slipbox-piles-item' }), top = () => (index - shown) * 800, paths = listed[id] ?? [];
    const row = item.createEl('button', { cls: 'slipbox-piles-row', attr: { 'data-pile-id': id } });
    // A row of 100 px and cards of 50 px, or a row as high as the list.
    rect(item, () => [top(), 800]);
    rect(row, () => [top(), paths.length === 0 ? 800 : 100]);
    paths.forEach((path, place) => rect(item.createEl('button', { cls: 'slipbox-piles-card', attr: { 'data-pile-id': id, 'data-card-path': path } }), () => [top() + 100 + 50 * place, 50]));
    return [id, row];
  }));
  const label = () => document.querySelector('.slipbox-drag-label');
  const marks = () => [...list.querySelectorAll('.is-insert-before, .is-insert-after, .is-card-drop-target')].map(el =>
    `${el.classList.contains('is-insert-before') ? 'before' : el.classList.contains('is-insert-after') ? 'after' : 'on'} ${el.dataset.cardPath ?? el.dataset.pileId}`).join();
  return { list, rows, label, marks, over: (...elements) => {
    const index = [...rows.values()].indexOf(elements[0]);
    if (index >= 0) shown = index;
    document.elementsFromPoint = () => elements;
  } };
}
function deckCard(s, path) {
  const card = s.view.stageEl.createDiv({ cls: 'slipbox-card' }), header = card.createDiv({ cls: 'slipbox-card-address-row' });
  s.view.deckCardsEl = s.view.spaceEl.createDiv({ cls: 'slipbox-deck-cards' });
  s.view.cancelSpaceRecentering = () => {};
  s.view.cardDrag.attach(header, card, s.p.index.filedByPath(path));
  return { card, header };
}

test('a Deck card dropped on a row joins that pile, and a label follows it out of the Desk', async t => {
  const s = await subject(t), side = sidebar(s), { card, header } = deckCard(s, 'C.md'), row = side.rows.get('p1');
  s.pointer(header, 'pointerdown', 600, 400);
  await tick();
  side.over(s.view.stageEl);
  s.pointer(header, 'pointermove', 700, 400);
  assert.equal(side.label(), null);
  side.over(row);
  s.window.innerWidth = 2000;
  s.pointer(header, 'pointermove', 1300, 300);
  assert.equal(side.label().textContent, 'C');
  assert.equal(side.label().style.left, '1314px');
  // At the window's edge, where a sidebar usually is, the whole label stays visible.
  s.window.innerWidth = 1400;
  Object.defineProperty(side.label(), 'offsetWidth', { value: 200 });
  s.pointer(header, 'pointermove', 1390, 300);
  assert.equal(side.label().style.left, '1192px');
  assert.equal(side.label().style.top, '314px');
  // At the bottom it goes above the pointer.
  Object.defineProperty(side.label(), 'offsetHeight', { value: 24 });
  s.window.innerHeight = 800;
  s.pointer(header, 'pointermove', 1300, 790);
  assert.equal(side.label().style.top, '752px');
  assert.ok(row.classList.contains('is-card-drop-target'));
  s.pointer(header, 'pointerup', 1300, 300);
  await tick();
  assert.deepEqual(refs(s), [['A.md'], ['B.md', 'C.md']]);
  assert.equal(side.label(), null);
  assert.ok(!row.classList.contains('is-card-drop-target'));
  assert.ok(!card.classList.contains('is-dragging-to-desk'));
});

test('a Deck card already in a pile moves by row only, never onto the Desk', async t => {
  const s = await subject(t), side = sidebar(s), { header } = deckCard(s, 'A.md');
  const drag = async (x, ...elements) => {
    side.over(...elements);
    s.pointer(header, 'pointerdown', 600, 400);
    await tick();
    s.pointer(header, 'pointermove', x, 390);
    const marked = [...s.window.document.querySelectorAll('.is-card-drop-target')];
    s.pointer(header, 'pointerup', x, 390);
    await tick();
    return marked;
  };
  assert.deepEqual(await drag(700, s.view.stageEl), []);
  assert.deepEqual(await drag(700, s.pile('p1'), s.view.stageEl), []);
  assert.deepEqual(await drag(1300, side.rows.get('p0')), []);
  assert.deepEqual(refs(s), [['A.md'], ['B.md']]);
  assert.equal((await drag(1300, side.rows.get('p1'))).length, 1);
  assert.deepEqual(refs(s), [['B.md', 'A.md']]);
});

test('a card from an open pile can be dropped on a row', async t => {
  const s = await subject(t, { expanded: true }), side = sidebar(s);
  const desk = s.p.deskService;
  await desk.replace({ ...desk.snapshot, piles: desk.snapshot.piles.map(pile => pile.id === 'p0'
    ? { ...pile, cards: [...pile.cards, { cardRef: 'C.md', kind: 'filed' }] } : pile) });
  const start = async () => {
    const card = s.pile('p0').querySelector('[data-card-ref="C.md"]');
    s.pointer(card, 'pointerdown', 300, 300);
    await tick();
    return card;
  };
  // Its own pile's row and the space around the rows leave it in place.
  for (const element of [side.rows.get('p0'), s.window.document.body]) {
    const card = await start();
    side.over(element);
    s.pointer(card, 'pointermove', 1300, 300);
    assert.ok(side.label());
    assert.equal(s.window.document.querySelector('.slipbox-piles-row.is-card-drop-target'), null);
    s.pointer(card, 'pointerup', 1300, 300);
    await tick();
    assert.deepEqual(refs(s), [['A.md', 'C.md'], ['B.md']]);
    assert.equal(side.label(), null);
  }
  const card = await start();
  side.over(side.rows.get('p1'));
  s.pointer(card, 'pointermove', 1300, 300);
  s.pointer(card, 'pointerup', 1300, 300);
  await tick();
  assert.deepEqual(refs(s), [['A.md'], ['B.md', 'C.md']]);
  assert.equal(s.view.focusedPileId, 'p1');
});

test('the drag label goes away on cancel and when the view closes', async t => {
  const s = await subject(t), side = sidebar(s), { header } = deckCard(s, 'C.md');
  side.over(side.rows.get('p1'));
  for (const stop of [() => s.pointer(header, 'pointercancel', 1300, 300), () => s.view.cardDrag.dispose()]) {
    s.pointer(header, 'pointerdown', 600, 400);
    await tick();
    s.pointer(header, 'pointermove', 1300, 300);
    assert.ok(side.label());
    stop();
    assert.equal(side.label(), null);
  }
  assert.deepEqual(refs(s), [['A.md'], ['B.md']]);
});

test('the Piles button shows a tooltip only when tooltips are on', async t => {
  const s = await subject(t), button = s.window.document.body.createDiv().createEl('button', { attr: { 'aria-label': 'Open piles sidebar' } });
  s.view.pilesButtonEl = button;
  s.view.labelPilesButton();
  assert.equal(button.getAttribute('aria-label'), null);
  assert.equal(s.window.document.getElementById(button.getAttribute('aria-labelledby')).textContent, 'Open piles sidebar');
  s.p.settings = { ...s.p.settings, showTooltips: true };
  s.view.labelPilesButton();
  assert.equal(button.getAttribute('aria-label'), 'Open piles sidebar');
});

test('a new card can be added from a closed pile and from a card in an open one', async t => {
  const s = await subject(t), add = menu => menu.item('New card in this pile').click();
  await add(openMenu(s, s.pile('p1')));
  await s.p.deskService.setPileExpanded('p0', true);
  await add(openMenu(s, s.pile('p0').querySelector('[data-card-ref="A.md"]')));
  assert.deepEqual(s.created, ['p1', 'p0']);
});

test('going to one card of an open pile pans to that card', async t => {
  const s = await subject(t, { expanded: true, positions: [{ x: 0, y: 0 }, { x: 400, y: 300 }] });
  Object.assign(s.view, { renderedCards: [], drawerTransition: { cancelPan() {} }, spaceRecenteringTimer: null, renderBookmarkEdgeTabs() {}, queueRenderWindowRefresh() {} });
  const desk = s.p.deskService;
  await desk.replace({ ...desk.snapshot, piles: desk.snapshot.piles.map(pile => pile.id === 'p0'
    ? { ...pile, cards: [...pile.cards, { cardRef: 'C.md', kind: 'filed' }] } : pile) });
  const last = s.pile('p0').querySelector('[data-card-ref="C.md"]');
  last.getBoundingClientRect = () => new s.window.DOMRect(4000, 300, 376, 258);
  const before = s.view.spaceOffsetX;
  await s.view.goToPile('p0', 'C.md');
  // The 1200 px wide Desk centres the card.
  assert.equal(s.view.spaceOffsetX - before, 600 - (4000 + 188));
  assert.deepEqual(plain(s.view.cardFocus), { surface: 'desk', path: 'C.md', pileId: 'p0' });
});

test('a card has the same menu in the sidebar as in an open pile', async t => {
  const s = await subject(t), desk = s.p.deskService;
  const pane = Object.assign(Object.create(s.PilesView.prototype), { plugin: s.p, app: s.p.app });
  await desk.replace({ ...desk.snapshot, piles: desk.snapshot.piles.map(pile => pile.id === 'p0'
    ? { ...pile, cards: [...pile.cards, { cardRef: 'C.md', kind: 'filed' }] } : pile), expandedPileIds: ['p0', 'p1'] });
  for (const [id, path] of [['p0', 'A.md'], ['p0', 'C.md'], ['p1', 'B.md']]) {
    const entries = () => s.menus.at(-1).items.map(({ title, disabled }) => [title, disabled === true]);
    openMenu(s, s.pile(id).querySelector(`[data-card-ref="${path}"]`));
    const onDesk = entries();
    pane.showCardMenu(new s.window.MouseEvent('contextmenu'), path);
    assert.deepEqual(entries(), onDesk, path);
    assert.ok(onDesk.length > 10);
  }
});

test('going to a listed card opens its pile, unless it is the only card', async t => {
  const s = await subject(t), desk = s.p.deskService, ran = [];
  Object.assign(s.view, { renderedCards: [], drawerTransition: { cancelPan() {} }, spaceRecenteringTimer: null, renderBookmarkEdgeTabs() {}, queueRenderWindowRefresh() {} });
  await desk.replace({ ...desk.snapshot, piles: desk.snapshot.piles.map(pile => pile.id === 'p0'
    ? { ...pile, cards: [...pile.cards, { cardRef: 'C.md', kind: 'filed' }] } : pile) });
  assert.equal(await s.view.goToCard('p0', 'C.md'), true);
  assert.deepEqual(plain(desk.snapshot.expandedPileIds), ['p0']);
  assert.equal(s.view.focusedDeskCardPath, 'C.md');
  assert.equal(s.view.focusedPileId, 'p0');
  await s.view.goToCard('p1', 'B.md');
  assert.deepEqual(plain(desk.snapshot.expandedPileIds), ['p0']);
  assert.equal(s.view.focusedDeskCardPath, 'B.md');
  await desk.setPileExpanded('p0', false);
  s.view.runCardAction = (action, path, surface, pileId) => { ran.push([action, path, surface, pileId, s.view.focusedDeskCardPath]); return true; };
  // Showing a card in the Deck needs no change on the Desk; viewing it does.
  await s.view.runDeskCardAction('show-card-in-deck', 'p0', 'C.md');
  assert.deepEqual(plain(desk.snapshot.expandedPileIds), []);
  await s.view.runDeskCardAction('toggle-viewed-card', 'p0', 'C.md');
  assert.deepEqual(plain(desk.snapshot.expandedPileIds), ['p0']);
  assert.deepEqual(ran, [['show-card-in-deck', 'C.md', 'desk', 'p0', 'B.md'], ['toggle-viewed-card', 'C.md', 'desk', 'p0', 'C.md']]);
  // An edit that cannot be saved keeps the Desk where it is.
  s.view.inlineEditor = { ...s.view.inlineEditor, runAfter: async () => false };
  await s.view.runDeskCardAction('edit-card', 'p1', 'B.md');
  assert.equal(ran.length, 2);
  assert.equal(s.view.focusedDeskCardPath, 'C.md');
});

test('focus follows a card that is moved to another pile outside the Desk', async t => {
  const s = await subject(t), desk = s.p.deskService;
  const focus = () => [s.view.cardFocus.surface, s.view.cardFocus.path, s.view.cardFocus.pileId];
  const arrange = (a, b, expandedPileIds) => desk.replace({ ...desk.snapshot, expandedPileIds, piles: [['p0', a], ['p1', b]].map(([id, paths]) =>
    ({ id, name: id, position: { x: 0, y: 0 }, cards: paths.map(cardRef => ({ cardRef, kind: 'filed' })) })) });
  await arrange(['A.md', 'C.md'], ['B.md'], ['p0', 'p1']);
  assert.deepEqual(focus(), ['desk', 'A.md', 'p0']);
  await arrange(['C.md'], ['B.md', 'A.md'], ['p0', 'p1']);
  assert.deepEqual(focus(), ['desk', 'A.md', 'p1']);
  // A closed pile shows another card, which takes the focus instead.
  await arrange(['C.md', 'A.md'], ['B.md'], []);
  assert.deepEqual(focus(), ['desk', 'C.md', 'p0']);
  // A card that leaves the Desk still hands focus to the Deck.
  await arrange([], ['B.md'], []);
  assert.equal(focus()[0], 'deck');
});

test('a Deck card can be dropped at a spot in a list, in any pile', async t => {
  const s = await subject(t), desk = s.p.deskService;
  await desk.replace({ ...desk.snapshot, piles: [['p0', ['A.md']], ['p1', ['B.md']]].map(([id, paths]) => ({ id, name: id, position: { x: 0, y: 0 }, cards: paths.map(cardRef => ({ cardRef, kind: 'filed' })) })) });
  const drop = async (path, id, y, listed) => {
    const side = sidebar(s, listed), { header } = deckCard(s, path);
    side.over(side.rows.get(id));
    s.pointer(header, 'pointerdown', 600, 400);
    await tick();
    s.pointer(header, 'pointermove', 1300, y);
    const marked = side.marks();
    assert.ok(side.label());
    s.pointer(header, 'pointerup', 1300, y);
    await tick();
    assert.equal(side.marks(), '');
    assert.equal(side.label(), null);
    side.list.remove();
    return marked;
  };
  // Cards lie from 100 px down. This one is new to the Desk, and the pile is closed.
  assert.equal(await drop('C.md', 'p1', 110, { p1: ['B.md'] }), 'before B.md');
  assert.deepEqual(refs(s), [['A.md'], ['C.md', 'B.md']]);
  assert.deepEqual(plain(s.view.cardFocus), { surface: 'desk', path: 'C.md', pileId: 'p1' });
  // From another pile, and within its own.
  assert.equal(await drop('A.md', 'p1', 160, { p1: ['C.md', 'B.md'] }), 'before B.md');
  assert.deepEqual(refs(s), [[], ['C.md', 'A.md', 'B.md']]);
  assert.equal(await drop('C.md', 'p1', 240, { p1: ['C.md', 'A.md', 'B.md'] }), 'after B.md');
  assert.deepEqual(refs(s), [[], ['A.md', 'B.md', 'C.md']]);
  // Where it already is, nothing is marked and nothing changes.
  const { snapshot } = desk;
  assert.equal(await drop('B.md', 'p1', 160, { p1: ['A.md', 'B.md', 'C.md'] }), '');
  assert.equal(desk.snapshot, snapshot);
});

test('a card from an open pile can be dropped at a spot in a list', async t => {
  const s = await subject(t, { expanded: true }), side = sidebar(s, { p1: ['B.md'] }), desk = s.p.deskService;
  await desk.replace({ ...desk.snapshot, piles: desk.snapshot.piles.map(pile => pile.id === 'p0'
    ? { ...pile, cards: [...pile.cards, { cardRef: 'C.md', kind: 'filed' }] } : pile) });
  const card = s.pile('p0').querySelector('[data-card-ref="C.md"]');
  s.pointer(card, 'pointerdown', 300, 300);
  await tick();
  side.over(side.rows.get('p1'));
  s.pointer(card, 'pointermove', 1300, 110);
  assert.equal(side.marks(), 'before B.md');
  // The line goes as soon as the pointer leaves the list.
  side.over(s.view.stageEl);
  s.pointer(card, 'pointermove', 700, 110);
  assert.equal(side.marks(), '');
  side.over(side.rows.get('p1'));
  s.pointer(card, 'pointermove', 1300, 110);
  s.pointer(card, 'pointerup', 1300, 110);
  await tick();
  assert.deepEqual(refs(s), [['A.md'], ['C.md', 'B.md']]);
  assert.equal(s.view.focusedPileId, 'p1');
});

test('a list scrolls under a card from the Desk that is held at its edge, until it leaves', async t => {
  const s = await subject(t), side = sidebar(s), { header } = deckCard(s, 'C.md'), wait = ms => new Promise(resolve => s.window.setTimeout(resolve, ms));
  side.over(side.rows.get('p1'));
  s.pointer(header, 'pointerdown', 600, 400);
  await tick();
  s.pointer(header, 'pointermove', 1300, 790);
  await wait(80);
  assert.ok(side.list.scrollTop >= 12, String(side.list.scrollTop));
  side.over(s.view.stageEl);
  s.pointer(header, 'pointermove', 700, 790);
  const scrolled = side.list.scrollTop;
  await wait(50);
  assert.equal(side.list.scrollTop, scrolled);
  s.pointer(header, 'pointercancel', 700, 790);
});

/** Three cards in an open pile p0, one in a closed pile p1, and what the Desk marks. */
async function listedCards(t) {
  const s = await subject(t, { expanded: true, more: ['D.md', 'E.md'] }), desk = s.p.deskService, { view } = s, calls = [];
  s.p.app.workspace.setActiveLeaf = leaf => { calls.push(leaf); };
  Object.assign(view, { leaf: 'desk leaf', app: s.p.app, focusDeskCard: (path, pileId) => { view.cardFocus = { surface: 'desk', path, pileId }; } });
  const filed = paths => paths.map(cardRef => ({ cardRef, kind: 'filed' }));
  await desk.replace({ ...desk.snapshot, piles: [{ ...desk.snapshot.piles[0], cards: filed(['A.md', 'D.md', 'B.md']) }, { ...desk.snapshot.piles[1], cards: filed(['C.md', 'E.md']) }] });
  // The open cards lie side by side, 100 px wide, from 0.
  const measure = () => s.pile('p0').querySelectorAll('.slipbox-desk-card').forEach((card, index) => { card.getBoundingClientRect = () => new s.window.DOMRect(index * 100, 0, 100, 100); });
  measure();
  const marks = () => [...view.contentEl.querySelectorAll('.is-insertion-target, .is-insertion-target-after, .is-card-drop-target')].map(el =>
    `${el.classList.contains('is-insertion-target') ? 'before' : el.classList.contains('is-insertion-target-after') ? 'after' : 'on'} ${el.dataset.cardRef ?? el.dataset.pileId}`).join();
  const outline = () => view.contentEl.querySelector('.slipbox-desk-new-pile-outline');
  const over = (path, x, y, ...elements) => view.previewListedCard(path, x, y, elements);
  const drop = async (path, place) => { view.clearListedCardPreview(); await view.dropListedCard(path, place); s.view.installMeasurements(); measure(); };
  return { ...s, desk, calls, marks, outline, over, drop };
}

test('a listed card over free space is outlined there, and starts a new pile', async t => {
  const s = await listedCards(t), place = s.over('D.md', 700, 300, s.view.stageEl);
  // The same place as for a card dragged out of an open pile.
  assert.deepEqual(plain(place), { position: { x: 700 - 637, y: 300 - 381 } });
  assert.equal(s.outline().style.getPropertyValue('--slipbox-pile-x'), '63px');
  assert.equal(s.outline().style.getPropertyValue('--slipbox-pile-y'), '-81px');
  s.over('D.md', 710, 300, s.view.stageEl);
  assert.equal(s.view.contentEl.querySelectorAll('.slipbox-desk-new-pile-outline').length, 1);
  await s.drop('D.md', place);
  assert.equal(s.outline(), null);
  assert.deepEqual(refs(s), [['A.md', 'B.md'], ['D.md'], ['C.md', 'E.md']]);
  const added = s.desk.snapshot.piles[1];
  assert.deepEqual(plain(added.position), { x: 63, y: -81 });
  assert.deepEqual(plain(s.view.cardFocus), { surface: 'desk', path: 'D.md', pileId: added.id });
  assert.deepEqual(s.calls, ['desk leaf']);
});

test('a listed card goes into an open pile at the line, and to the end of a closed one', async t => {
  const s = await listedCards(t), open = s.pile('p0');
  const card = path => open.querySelector(`[data-card-ref="${path}"]`);
  let place = s.over('C.md', 120, 50, card('D.md'), open);
  assert.equal(s.marks(), 'on p0,before D.md');
  await s.drop('C.md', place);
  assert.equal(s.marks(), '');
  assert.deepEqual(refs(s), [['A.md', 'C.md', 'D.md', 'B.md'], ['E.md']]);
  // Within its own open pile, also in the gap between two cards.
  place = s.over('A.md', 390, 50, s.pile('p0'));
  assert.equal(s.marks(), 'on p0,after B.md');
  await s.drop('A.md', place);
  assert.deepEqual(refs(s), [['C.md', 'D.md', 'B.md', 'A.md'], ['E.md']]);
  place = s.over('D.md', 0, 0, s.pile('p1'));
  assert.equal(s.marks(), 'on p1');
  await s.drop('D.md', place);
  assert.deepEqual(refs(s), [['C.md', 'B.md', 'A.md'], ['E.md', 'D.md']]);
  // A closed pile keeps showing its own card, so that one is selected.
  assert.deepEqual(plain(s.view.cardFocus), { surface: 'desk', path: 'E.md', pileId: 'p1' });
});

test('a listed card marks nothing where it already is, or over something in front of the Desk', async t => {
  const s = await listedCards(t), open = s.pile('p0'), { snapshot } = s.desk;
  const nothing = (...args) => { assert.equal(s.over(...args), null); assert.equal(s.marks(), ''); assert.equal(s.outline(), null); };
  nothing('D.md', 150, 50, open.querySelector('[data-card-ref="D.md"]'), open);
  nothing('C.md', 0, 0, s.pile('p1'));
  nothing('D.md', 1300, 300, s.view.stageEl);
  nothing('X.md', 700, 300, s.view.stageEl);
  // A Deck card only hides the Desk when the Deck has been brought to the front.
  const deck = s.view.stageEl.createDiv({ cls: 'slipbox-deck-cards' });
  assert.ok(s.over('D.md', 700, 300, deck.createDiv(), s.view.stageEl));
  for (const cls of ['slipbox-viewed-card', 'slipbox-deck-map', 'slipbox-deck-cards is-in-front']) nothing('D.md', 700, 300, s.view.stageEl.createDiv({ cls }), s.view.stageEl);
  // The card's note went during the drag.
  await s.drop('X.md', { position: { x: 0, y: 0 } });
  assert.equal(s.desk.snapshot, snapshot);
  assert.deepEqual(s.calls, []);
});

test('a card taken off the Desk before redraw cannot be added back by a stale drag', async t => {
  const s = await subject(t, { expanded: true });
  const side = sidebar(s);
  side.over(side.rows.get('p1'));
  const card = s.pile('p0').querySelector('[data-card-ref="A.md"]');
  s.pointer(card, 'pointerdown', 300, 300);
  await tick();
  s.pointer(card, 'pointermove', 1300, 300);
  assert.equal(side.marks(), 'on p1');
  s.p.deskService.forgetPath('A.md');
  assert.ok(card.isConnected);
  s.pointer(card, 'pointerup', 1300, 300);
  await tick();
  assert.deepEqual(refs(s), [['B.md']]);
  assert.equal(side.marks(), '');
  assert.equal(side.label(), null);
});

test('a note lost while dragging from the Desk to the sidebar keeps its original saved slot', async t => {
  const s = await subject(t, { expanded: true });
  const desk = s.p.deskService;
  await desk.replace({ ...desk.snapshot, piles: desk.snapshot.piles.map(pile =>
    pile.id === 'p0' ? { ...pile, cards: [...pile.cards, { cardRef: 'C.md', kind: 'filed' }] } : pile) });
  const side = sidebar(s);
  side.over(side.rows.get('p1'));
  const card = s.pile('p0').querySelector('[data-card-ref="C.md"]');
  s.pointer(card, 'pointerdown', 300, 300);
  await tick();
  s.pointer(card, 'pointermove', 1300, 300);
  assert.equal(side.marks(), 'on p1');
  const { filed } = s.p.index.snapshot;
  for (const { file } of filed) file.stat = { mtime: 1 };
  const current = filed.filter(c => c.path !== 'C.md');
  s.p.index.snapshot = { filed: current, unfiled: [] };
  s.p.index.fileAtPath = path => current.find(c => c.path === path)?.file;
  s.p.index.filedByPath = path => current.find(c => c.path === path);
  desk.reconcile(s.p.index.snapshot);
  await s.p.refreshDeckViews('index');
  assert.equal(desk.contains('C.md'), false);
  assert.equal(card.isConnected, false);
  const saved = () => plain(s.saveDesk(desk.snapshot).piles.map(p => p.cards.map(c => c.path)));
  assert.deepEqual(saved(), [['A.md', 'C.md'], ['B.md']]);
  // Capture ended when the card was unmounted. Release on the sidebar row.
  s.pointer(side.rows.get('p1'), 'pointerup', 1300, 300);
  await tick();
  assert.equal(side.marks(), '');
  assert.equal(side.label(), null);
  assert.deepEqual(saved(), [['A.md', 'C.md'], ['B.md']]);
  desk.reconcile({ filed, unfiled: [] });
  assert.deepEqual(refs(s), [['A.md', 'C.md'], ['B.md']]);
});
