# Changelog

This file records notable user-facing changes to Slipbox Desk. The project uses
[Semantic Versioning](https://semver.org/), and the history begins with the
initial public beta.

## [Unreleased]

### Added

- Desk piles are saved. Their cards, order and positions return when Obsidian
  restarts.
- Name a pile from its context menu, or right-click empty space to add a named
  pile. Named piles stay on the Desk when they are empty.
- **New card in this pile**, in the context menu of a pile on the Desk or in the
  sidebar and of a card in an open pile, adds an unfiled card to the end of that
  pile, including Unfiled. A closed pile shows the new card on top.
- The pile of unfiled cards shows a label, “Unfiled” by default. Change it with
  the **Unfiled pile label** setting.
- If a note disappears during sync, its card keeps its place even if you are
  dragging it or editing another pile.
  **Remove missing cards** lets you forget the missing entries.
- Settings, bookmarks and piles changed on another device now load while Obsidian
  is open, instead of being overwritten by the next save. The last change to the
  piles wins. Update Slipbox Desk on every device: earlier versions remove saved
  piles when they save.
- A Piles sidebar lists every pile on the Desk. Click a pile to go to it, drag
  rows to reorder piles, and drop cards on a row to add them to that pile. Open
  it with the button at the top of the Slipbox Desk tab or the command
  **Open piles sidebar**. Dropping a row back in place keeps the pile numbers
  unchanged, even though Unfiled always appears first in the sidebar.
- The arrow beside a pile in the sidebar lists its cards. Click a card to open
  its pile on the Desk and select it, or right-click it for the card's menu.
  Drag cards to reorder a pile or to move them between piles, or drop a card from
  the Deck or the Desk at the place you want in a list. Drag a listed card onto
  the Desk to start a new pile or to put it in a pile there.
- When a card is open in the large view, **File card** in the sidebar shows
  the address field on that card. **Return from Desk** closes the large view
  and shows the card in the Deck again.

### Changed

- The **Open** command shows the most recently used Slipbox Desk tab when several
  are open.
- Browsing a closed pile keeps the original card order. Stepping back from
  the end of a large pile is faster.
- Filing a card keeps it in a named pile. It still leaves any other pile.
- **Return all filed cards** asks first when a named pile would lose cards.
- Merging piles asks first when a pile name would be removed.
- If the affected piles change during either confirmation, Slipbox cancels
  the action so you can review the changes.

### Fixed

- When Branch View is on the left, numbered branches can sit as close
  together as cards on the same strand. Longer labels and nearby branch
  controls get extra room where they need it.

## [0.16.1] - 2026-12-23

### Fixed

- Branch View shows each note once, marks the active card on its own strand,
  and keeps the link to the higher strand visible when space permits.
- Branch View keeps inserted branches close to their parent and draws links
  between cards on the main strand around the outside. Long labels end in
  `...` without changing the spacing. Hover for the full name with tooltips enabled.
- The Drawer reading gap follows continuous scrolling and settles when you pause.
- Filing now shows the updated position or duplicate address when another card
  arrives during confirmation.
- Task checkboxes in Deck cards, Desk previews and viewed cards are read-only,
  preventing visual toggles that do not save to the note.
- Rejected bookmark additions no longer leave a card looking bookmarked.
- Viewed cards preserve Markdown postprocessor interactions and updates, and
  display rendered text while images and other asynchronous content load.
- Viewed cards retain their saved scroll position while asynchronous content loads.
- Card headers and the Deck map reflect color and title changes made elsewhere
  during an inline edit as soon as editing ends.

### Improved

- Large Desk piles open faster. Slipbox fits header buttons as cards approach
  the screen or receive keyboard focus.
- Moving through the Deck no longer checks every Desk card for focus on each
  step, keeping navigation responsive with large piles open.
- Reopening the Deck or pulling out a card reuses the current index. Editing
  immediately after a pull waits for that card to reach the Desk.
- Finishing an inline edit and handling delayed updates require fewer scans
  of large card collections.
- Moving a Desk pile keeps its cards mounted. Expanding, collapsing or cycling
  it preserves other piles' previews and scroll positions in every pane.
- Expanded Desk piles load Markdown previews as cards come into view, giving
  focused cards and cards being filed priority.
- Filing checks now build backlinks and branch graphs only when publishing the
  updated Deck. Typing an address reuses the Deck's existing duplicate lookup.
- The Deck map reuses the card index and avoids repeatedly scanning the Desk
  as it rebuilds in large vaults.
- The Deck map waits until it is visible to load card details and draws fewer
  section marks in large collections.
- Branch View now prepares details only for cards it displays, speeding up
  navigation on long strands.

## [0.16.0] - 2026-09-19

### Added

- Bring the Deck in front of all Desk piles or send it behind them from a Deck
  card or workspace context menu. The choice lasts for the current pane's session;
  the Deck starts behind piles, and Branch View stays above both.

- Supported CSS properties for fixed or responsive card sizes, shared card shape,
  paper and typography, with a ruled index-card example. Deck spacing and visibility
  follow custom dimensions, and reading and editing share the chosen appearance.

- Toggle Deck orientation from the command palette or a configurable Deck shortcut,
  preserving browsing position and custom navigation bindings.
- Position the Deck near the left and right with `zh` and `zl`. Directional
  positioning now preserves the other axis; `zz` centres both axes and resets pan.
- Adjustable Card fading, from fully opaque cards to twice the default fade rate.

- Optional bottom headers for cards below the anchor in vertical Fan, making
  their addresses and titles readable in the overlapping stack. Bottom headers
  replace the ordinary backlink footer.

- Vertical Deck orientation, independent Drawer/Fan stacking and deterministic
  card splay. Drawer is the new default and opens a reading gap in filing order.
- Left Branch View placement, with full-size branch columns reachable by workspace
  panning, and a vertical Deck map and bookmark edge controls.
- Body-first vertical wheel navigation with boundary resistance, plus a setting
  to browse the Deck directly. Vertical header drags pan; sideways drags pull cards
  onto the Desk.
- Orientation-aware default arrow keys that preserve customized shortcuts.

### Changed

- Ordinary Drawer card clicks return the selected card to its chosen reading
  position, including after panning the already focused card. Selection, reading-gap
  movement and pan reset animate together along the Deck axis, preserving the
  perpendicular arrangement. Drawer defaults to centred reading alignment along
  its sequence; explicit positioning commands remain in effect.
- Deck cards now default to fixed Small/Medium/Large dimensions (720 × 480,
  840 × 560, and 960 × 640 px), including in narrow panes. Pan to reach content
  outside the pane; viewed cards and Desk piles retain their existing sizing.
- Lowered minimum card spread to 0.10 and made card rendering follow the visible
  geometry instead of a fixed neighbour limit.
- Relicensed Slipbox Desk from 0BSD to the MIT License.

### Fixed

- Keep Desk piles above the Deck by default, and Branch View and its controls
  above both card surfaces, so overlapping cards cannot hide navigation controls.

- Keep existing Desk piles in place when switching Deck orientation, including
  automatically placed piles and repeated switches between layouts.

- Keep Deck cards under the pointer when starting a Desk drag after positioning
  the Deck near an edge or corner.

- Keep vertical trackpad gestures moving through focus changes in Fan and Drawer,
  including when the starting card moves off screen. Card-body boundary resistance
  now subtracts only 48 px instead of discarding an entire large scroll event.
- Trackpad scrolling moves Drawer cards with the gesture instead of repeatedly
  easing the whole deck toward a moving target. Reading-gap changes still animate.
- Reduce fast Deck scrolling stalls by avoiding unnecessary overflow-button
  measurements when card branch labels and backlinks already fit.
- Branch View updates its owner geometry after card-height-only changes.

- Centre the vertical Deck map with matching end margins that clear the status
  bar, keeping its hover readout and click targets aligned.

- Fix duplicate settings-row names and cleanup errors when refreshing or closing
  the settings screen.

- Avoid repeated card-list scans during Deck scrolling in large vaults.

- Deck scrolling batches motion into animation frames and reuses unchanged
  bookmark controls, avoiding redundant card styling and layout work.

- Sustained Drawer scrolling now releases off-screen cards during transitions,
  preventing rendering work from growing with the distance browsed.

- Centred vertical Deck map bookmark, active, colour, and Desk markers on the rail.

- Kept `zt` and `zb` positioning inside the pane by accounting for the fixed card
  height. In panes shorter than a card, the requested top or bottom edge remains
  visible without resizing the card.

- Restored smooth Deck scrolling after the Fan flicker fix by caching moving
  card surfaces while retaining the background scroll-layer protection.

- Kept native scrolling on the anchor card only and contained painting within
  card frames to address Fan artifacts where background scroll layers covered
  the focused card. Background cards retain their body scroll positions.

- Kept branch annotation fitting independent of card splay and scale, preventing
  labels from flickering between their text and an overflow count.

- Corrected vertical bookmark tab corners to face the top and bottom pane edges.

- Stacked vertical Branch View controls beside the focused card’s top-left corner,
  with the toggle first and direction icons adapted to vertical navigation.

- Avoided Obsidian tooltip errors when hovering SVG Branch View controls while
  retaining their accessible labels.

## [0.15.0] - 2026-08-31

### Changed

- Replaced the sampled Deck-map dot texture with a larger ordinal section rail.
  Clear section labels, a prominent active cursor, accent bookmark ticks, and
  subdued colour ticks and sparse Desk marks expose structure without marking
  ordinary cards. Pointer readouts and unmarked-position navigation cover the
  full Deck.

### Fixed

- Ordered duplicate-address cards by extensionless filename before exact vault
  path, so collision-suffixed filenames follow their unsuffixed originals even
  when the cards are in different folders.
- Reconnected supplementary Branch View links to an exact card already shown on
  another visible strand instead of repeating that card and its continuation on
  a second row.

## [0.14.0] - 2026-08-31

### Added

- Added optional theme-aware card colours selected through the combined new-card
  options dialog. Quick creation remains uncoloured, while the prompted commands
  retain their IDs and now expose accessible circle buttons alongside the
  optional title. Headers use an adaptive light/dark tint, Deck-map markers keep
  the selected colour, and bookmarks surround those markers with an accent ring.
- Added optional supplementary branch links using the fixed canonical `+` alias
  syntax, such as `[[card|+a]]`, with interactive incoming labels on Deck,
  Desk, and viewed cards. Marked aliases can receive a quiet outline in
  rendered Slipbox card bodies and hide their `+` prefix there by default,
  while labels that do not fit the header collapse into a `+N` menu. Exact
  aliases for `+`-addressed cards remain ordinary; `++address` asserts a branch
  whose label is `+address`.
- Added optional inserted branches derived from address extension.
- Added an expanded-by-default local Branch View beneath the active Deck card.
  Its deterministic SVG shows the current strand, one higher context, active
  departures, hidden-branch stubs, responsive counted ellipses, exact duplicate
  cards, and labelled supplementary edges. Six movement actions are available
  from the command palette with Vim-inspired defaults; `b` toggles per-view
  visibility by default.
- Added a Branching settings group. Both branch models are derived in memory
  and never rewrite notes or addresses.

### Changed

- Changed the default inline-edit shortcut from `e` to Vim-style `i`.
- Reassigned the default bookmark, Branch View, and Deck-map shortcuts to `m`,
  `b`, and `O`, respectively. Saved copies of the unreleased earlier defaults
  are replaced on load, while bindings that were actually customized remain.
- Split branching settings into relationship and presentation groups, clarified
  supplementary-label scope, and shortened the Branch View action names. Turning
  off **Show local Branch View** now removes its control rail and disables its
  toggle action instead of leaving a per-view override available.
- Replaced the pile-dependent centre shortcut with Vim-style `zt`, `zz`, and
  `zb` Deck positioning at 33%, 50%, and 67% of the view, respectively. New
  views initially use `zb` when the reconstructed unfiled-card pile exists and
  otherwise use `zz`; `c` is no longer bound by default.
- Enlarged local Branch View nodes, reduced their address type, aligned each
  departure one column to the right of its source, straightened branch
  connections, and tightened the spacing between strands.
- Presented the local Branch View as an uncapped transparent diagram beneath
  its card, widened it within the Deck stage, enabled Deck panning from its
  noninteractive space, and added a card-aligned floating control rail. A
  persistent standard `git-branch` icon toggles the diagram, while its six
  standard movement icons extend to the left only while the view is shown.
- Replaced repeated supplementary movement buttons with one stable icon per
  movement. A single destination opens directly and several destinations use
  the exact-card chooser shared with command-palette navigation; supplementary
  choices now show their aliases and include them in search.
- Made duplicate-address cards consecutive strand members in normal Deck order;
  backward, forward, beginning, and higher movement now choose one exact card
  directly instead of presenting all cards at that address in a chooser.
- Adopted the archive terms “inserted” and “supplementary” throughout the
  interface, commands, settings, and documentation.
- Clarified branching terminology: a strand is a linear card sequence, while a
  branch is a departure or relationship between strands.
- Divided the Branching settings into supplementary and inserted subsections.
- Coalesced metadata-driven index rebuilds and removed redundant Deck renders
  when ordering, creating Desk cards, filing, or adjusting card spread.
- Standardised the current implementation, commands, and styling hooks on
  “Desk” and the schema-14 data model.

### Removed

- Removed pre-schema-14 settings migrations, the legacy persistent Desk and
  Canvas export, Tray-named settings and styling aliases, and deprecated source
  exports. Upgrading now resets settings while retaining path bookmarks; Desk
  command hotkeys and Tray-based CSS customisations must be configured again.

### Fixed

- Preserved supplementary strand context while navigating between exact cards
  that share one address.
- Removed whole-card identity tooltips from Deck, Desk, and viewed cards while
  retaining their accessible names and all tooltips on their controls.
- Removed duplicate native tooltips from Branch View controls and prevented its
  accessible region and toolbar names from appearing as tooltips when disabled.
- Kept a Branch View tray's horizontal position when expanding an omission and
  showed the actual card instead of an equally wide ellipsis for singleton runs.
- Kept wheel gestures over the local Branch View scroller inside the tray
  instead of moving the surrounding Deck.
- Restored higher-context hidden-branch stubs to point up and right while all
  other stubs retain the same compact down-and-right orientation.
- Kept hidden-branch stub hit targets outside their node circles, so clicking a
  node consistently activates it and reveals all of its branches instead of
  intermittently opening the single-branch expansion chooser.
- Kept supplementary Branch View continuations inside their address-extension family,
  so comma-number strands such as `17,1,1` and `17,1,2` no longer absorb a
  separate appended-letter strand such as `17,1A` and `17,1a`.
- Bounded promoted supplementary strands at the next supplementary start so diagram and
  command navigation cannot cross into a neighbouring supplementary strand.
- Made every interactive hidden-branch stub reveal one bounded auxiliary row,
  including stubs on departure rows, while suppressing stale, recursive, and
  already-visible departures.
- Reused one prepared local Branch View projection across command-availability
  checks instead of rebuilding every filed card and title for each command.
- Elided long local Branch View addresses from the beginning and reserved more
  clearance between node labels and their circles.
- Partitioned local Branch View departures at later supplementary branch starts
  so one inserted continuation is never repeated across several strands.
- Prevented pointer navigation on the Deck map from retaining DOM focus and
  later acquiring a keyboard-focus outline during ordinary Deck navigation.
- Coordinated index, Desk, and view updates after filing, and stopped reporting
  bookmark saves as successful when persistence fails.
- Kept the inline Desk filing field evenly highlighted, within the normal
  header height, and adjacent to the card title.
- Stopped blank or missing frontmatter title properties from displaying the
  card filename as a Deck, Desk, or viewed-card header title.
- Kept “Return from Desk” visually consistent with the other card actions
  instead of giving it a disabled-looking grey background.
- Disabled filing confirmation while the duplicate-address policy blocks the
  entered address.
- Made the tooltip preference apply to local Branch View controls, branch annotations,
  and links rendered inside Deck and Desk cards.
- Made **Follow links from cards** govern supplementary branch-label navigation as
  well as ordinary links and backlinks, while preserving independent previews
  and removing underlines from inert rendered card links.
- Kept annotated Desk-card headers stable while labels, titles, and action
  overflow are fitted, reserved only the signature’s measured content width,
  and omitted the address separator when no annotation is present.
- Kept available Deck commands runnable from the command palette while its
  search field is focused.
- Kept text-setting validation messages on their own row beneath the input.
- Promoted supplementary and inserted branching to separate top-level settings groups.
- Removed CSS constructs flagged by Obsidian's community-plugin scanner while
  preserving signature focus and drag-time navigation behavior.
- Desk piles can now be laid out on existing Canvases, including newly created
  empty Canvases.
- Kept card interactions, dragging, links, modals, and fitted controls in the
  correct window after moving Slipbox Desk to an Obsidian popout.

## [0.13.0] - 2026-08-27

### Added

- Added pile context-menu actions for bringing a pile to the highest ordinal
  or sending it to the lowest, while expanded piles remain above collapsed
  piles.

### Changed

- Replaced **Show card tooltips** with **Show tooltips**, which controls all
  Slipbox-view tooltips while retaining accessible labels when disabled.

### Fixed

- Kept late metadata updates from remounting a card as inline editing closes.
- Kept a viewed card mounted when one of its links moves the Deck anchor.
- Deleted cards now follow Obsidian's confirmation and trash workflow once,
  without a second trash attempt or an erroneous missing-file notice.
- Card-header buttons now act on their own card without first moving card
  focus or the Deck anchor.

## [0.12.2] - 2026-08-26

### Fixed

- Saving a changed card with `Escape` no longer flashes or remounts the card.
- Card-header actions now work on the first click while editing, after the
  current draft has been saved.

## [0.12.1] - 2026-08-25

### Fixed

- Removed the redundant product name from the Community plugin description.

## [0.12.0] - 2026-08-25

### Added

- Added optional identity and action tooltips for Deck, Desk, and viewed cards.
  They are disabled by default.

## [0.11.1] - 2026-08-24

### Changed

- Renamed the public display brand from Slipbox to Slipbox Desk. The stable
  plugin ID remains `slipbox`.

## [0.11.0] - 2026-08-24

Initial public beta.

### Added

- Added dragging filed cards from the Deck into new or existing Desk piles.
- Added settings for automatic backlink footers and card-body scrolling.

### Changed

- New installations use `slipbox-id` and `slipbox-title` as the default card
  metadata properties.
- Improved default pile placement and kept the Deck stable as cards and piles
  are added or moved.

[Unreleased]: https://github.com/johngarg/obsidian-slipbox/compare/0.16.1...HEAD
[0.16.1]: https://github.com/johngarg/obsidian-slipbox/compare/0.16.0...0.16.1
[0.16.0]: https://github.com/johngarg/obsidian-slipbox/compare/0.15.0...0.16.0
[0.15.0]: https://github.com/johngarg/obsidian-slipbox/compare/0.14.0...0.15.0
[0.14.0]: https://github.com/johngarg/obsidian-slipbox/compare/0.13.0...0.14.0
[0.13.0]: https://github.com/johngarg/obsidian-slipbox/compare/0.12.2...0.13.0
[0.12.2]: https://github.com/johngarg/obsidian-slipbox/compare/0.12.1...0.12.2
[0.12.1]: https://github.com/johngarg/obsidian-slipbox/compare/0.12.0...0.12.1
[0.12.0]: https://github.com/johngarg/obsidian-slipbox/compare/0.11.1...0.12.0
[0.11.1]: https://github.com/johngarg/obsidian-slipbox/compare/0.11.0...0.11.1
[0.11.0]: https://github.com/johngarg/obsidian-slipbox/releases/tag/0.11.0
