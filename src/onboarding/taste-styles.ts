/** Styles of the genre and artist screens. */
export const TASTE_ID = 'goamp-welcome'
const ID = TASTE_ID
export const GREEN = '#00ff00'
const STYLES = `
/* Onboarding is always green, whatever the skin: its own copy of the skin colours */
#${ID} .tw-screen:is([data-s="genres"], [data-s="picker"]) {
  --skin-text: ${GREEN}; --skin-current: #c4ffc4; --skin-bg: #000; --skin-selected: #006400;
  --gr-face: var(--skin-bg); --gr-deep: #000;
  --gr-raised: color-mix(in srgb, var(--skin-bg) 86%, var(--skin-text));
  --gr-hover: color-mix(in srgb, var(--skin-bg) 76%, var(--skin-text));
  --gr-hi: color-mix(in srgb, var(--skin-bg) 55%, var(--skin-text));
  --gr-lo: #000; --gr-text: var(--skin-text); --gr-text-2: var(--skin-text); --gr-text-3: var(--skin-text);
  --gr-lcd-bg: #000; --gr-lcd: var(--skin-current); --gr-error: var(--skin-current);
  --code: var(--code-green); --gr-font: var(--gr-mono);
  color: var(--skin-text); font-family: var(--gr-mono);
}
#webamp #${ID} .goamp-skin-body { overflow: hidden; padding: 0; position: relative; display: block; }
#${ID} .tw-screen { position: absolute; inset: 0; display: flex; flex-direction: column; background: var(--gr-face); }
#${ID} .tw-screen[inert] { visibility: hidden; }
#${ID} .tw-screen.is-moving { visibility: visible; }
#${ID} .tw-head { flex: none; display: flex; flex-direction: column; gap: 8px; padding: 10px 12px 8px; border-bottom: 1px solid var(--gr-hi); }
#${ID} .tw-scroll { flex: 1; min-height: 0; overflow-y: scroll; overflow-anchor: none; padding: 6px 4px 6px 8px; position: relative; }
#${ID} .tw-foot { flex: none; display: flex; align-items: center; gap: 8px; min-height: 42px; padding: 8px 12px; border-top: 1px solid var(--gr-hi); }
#${ID} h2, #${ID} h3 { margin: 0; font: inherit; color: var(--skin-current); }
#${ID} .tw-line { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
#${ID} .tw-line > h2 { flex: 1; min-width: 0; }
#${ID} .tw-gap { flex: 1; }
#${ID} button:focus-visible, #${ID} input:focus-visible { outline: 2px solid var(--skin-current); outline-offset: 1px; }
#${ID} .gr-btn[aria-pressed="true"] { background: var(--skin-selected); color: var(--skin-current); border-color: var(--skin-current); }
#${ID} .gr-btn { flex: none; }

/* The wall */
#${ID} .tw-wall { display: grid; grid-template-columns: repeat(var(--cols), minmax(0, 1fr)); gap: 4px; }
#${ID} .tw-tile { display: flex; flex-direction: column; position: relative; width: 100%; padding: 0; border: 0; background: none; color: var(--gr-text); font: inherit; text-align: left; cursor: pointer; }
#${ID} .tw-pic { display: block; flex: none; position: relative; width: 100%; aspect-ratio: 1; overflow: hidden; background: var(--gr-raised); }
#${ID} .tw-pic img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; object-position: 50% 18%; display: block; }
#${ID} .tw-pic { isolation: isolate; }
#${ID} .tw-pic img { filter: grayscale(1) url(#tw-lift) brightness(1.15); }
#${ID} .tw-pic::before { content: ''; position: absolute; inset: 0; z-index: 1; pointer-events: none; background: var(--code) 0 0 / var(--code-w) auto; mix-blend-mode: multiply; }
#${ID} .tw-card .tw-pic::before { background-image: var(--code-big); background-size: var(--code-big-w) auto; }
#${ID} .tw-tile:nth-child(3n+1) .tw-pic::before { background-position: -37px -61px; }
#${ID} .tw-tile:nth-child(5n+2) .tw-pic::before { background-position: -90px -23px; }
#${ID} .tw-tile:nth-child(7n+3) .tw-pic::before { background-position: -14px -117px; }
/* Picked or under the pointer: out of the code, in real colours */
#${ID} .tw-tile[aria-pressed="true"] .tw-pic img, #${ID} .tw-tile:hover .tw-pic img, #${ID} .tw-tile:focus-visible .tw-pic img, #${ID} .tw-mini .tw-pic img, #${ID} .tw-rel .tw-pic img, #${ID} .tw-card .tw-pic:hover img { filter: none; }
#${ID} .tw-tile[aria-pressed="true"] .tw-pic::before, #${ID} .tw-tile:hover .tw-pic::before, #${ID} .tw-tile:focus-visible .tw-pic::before, #${ID} .tw-mini .tw-pic::before, #${ID} .tw-rel .tw-pic::before, #${ID} .tw-card .tw-pic:hover::before { opacity: 0; }
#${ID} .tw-tile[aria-pressed="true"] .tw-pic::after { z-index: 2; }
#${ID} .tw-mark { z-index: 3 !important; }
#${ID} .tw-ini { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; font-size: 22px; line-height: 1; }
#${ID} .tw-name { display: block; flex: 1; width: 100%; min-height: 20px; padding: 2px 3px 4px; line-height: 14px; overflow: hidden; overflow-wrap: anywhere; }
#${ID} .tw-name > span { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden; }
#${ID} .tw-tile:hover .tw-name { background: var(--gr-raised); }
#${ID} .tw-tile:focus-visible { z-index: 2; }
#${ID} .tw-mark { display: none; position: absolute; top: 0; right: 0; width: 26px; height: 24px; align-items: center; justify-content: center; background: var(--skin-selected); z-index: 1; border: 2px solid var(--skin-current); }
#${ID} .tw-check { width: 16px; height: 12px; fill: var(--skin-current); }
#${ID} .tw-tile[aria-pressed="true"] .tw-mark { display: flex; }
#${ID} .tw-tile[aria-pressed="true"] .tw-pic::after { content: ''; position: absolute; inset: 0; border: 3px solid var(--skin-current); outline: 1px solid var(--skin-bg); outline-offset: -4px; }
#${ID} .tw-tile[aria-pressed="true"] .tw-name { background: var(--skin-selected); color: var(--skin-current); }
#${ID} .tw-divider { padding: 10px 3px 4px; color: var(--skin-current); }
#${ID} .tw-none { grid-column: 1 / -1; display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 8px 3px; }

/* The foot: three empty frames fill with the latest picks */
#${ID} .tw-line > h2 { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
#${ID} .tw-foot { flex-wrap: wrap; }
#${ID} .tw-minis { display: flex; gap: 4px; flex: 1; }
#${ID} .tw-mini { position: relative; width: 38px; height: 38px; padding: 0; border: 0; background: none; color: var(--gr-text); cursor: pointer; flex: none; }
#${ID} span.tw-mini { border: 1px dashed var(--gr-hi); cursor: default; }
#${ID} .tw-mini .tw-ini { font-size: 12px; }
#${ID} .tw-mini-x { position: absolute; right: 0; bottom: 0; width: 15px; height: 13px; display: flex; align-items: center; justify-content: center; background: var(--skin-bg); }
#${ID} .tw-cross { width: 7px; height: 5px; fill: currentColor; }
#${ID} .tw-mini:hover .tw-mini-x { background: var(--skin-selected); color: var(--skin-current); }
#${ID} .tw-count { flex: none; }
#${ID} .tw-count:disabled { text-decoration: none; cursor: default; }
#${ID} .tw-count[aria-pressed="true"] { color: var(--skin-current); }
#${ID} .tw-acts { display: flex; gap: 8px; }
#webamp #${ID} .tw-main { min-width: 128px; height: 28px; }
#webamp #${ID} .tw-acts .gr-btn { height: 28px; }
#webamp #${ID} .tw-main:not(:disabled) { background: var(--skin-text); border-color: var(--skin-text); color: var(--skin-bg); }
#webamp #${ID} .tw-main:not(:disabled):hover { background: var(--skin-current); border-color: var(--skin-current); }
#webamp #${ID} .tw-main:disabled { background: none; border: 1px dashed var(--gr-hi); color: var(--gr-text); }
#${ID}.is-narrow .tw-acts { flex: 1 0 100%; }
#${ID}.is-narrow .tw-acts .tw-main { flex: 1; }
#${ID}.is-narrow .tw-side-note { display: none; }

/* Releases */
#${ID} .tw-rel { display: grid; grid-template-columns: 60px minmax(0, 1fr) auto; gap: 10px; align-items: center; padding: 6px 0; border-bottom: 1px solid var(--gr-hi); }
#${ID} .tw-rel-text { display: flex; flex-direction: column; align-items: flex-start; gap: 2px; min-width: 0; }
#${ID} .tw-rel-title { color: var(--skin-current); overflow-wrap: anywhere; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; overflow: hidden; }
#${ID} .tw-rel .gr-link { text-align: left; }
#${ID} .tw-play { width: 5px; height: 9px; fill: currentColor; }
#${ID} .tw-sub { padding: 16px 0 8px; }
#${ID} .tw-pad { padding: 10px 6px 12px 10px; }
#${ID} .tw-empty { display: flex; flex-direction: column; align-items: flex-start; gap: 10px; padding: 10px 0; max-width: 380px; }

/* Card */
#${ID} .tw-card { display: grid; grid-template-columns: minmax(0, 200px) minmax(130px, 1fr); gap: 12px; }
#${ID} .tw-card-side { display: flex; flex-direction: column; gap: 8px; align-items: stretch; min-width: 0; }
#${ID} .tw-card-name { font-size: 18px; line-height: 22px; overflow-wrap: anywhere; }
#${ID} .tw-card .gr-btn { width: 100%; }
#${ID} .tw-credit a { color: inherit; }
#${ID} .tw-credit { padding-top: 6px; overflow-wrap: anywhere; }

/* Genres: the biggest as photos, the rest as lines with a few artists */
#${ID} .tw-chunk { padding-bottom: 4px; }
#${ID} .tw-rows { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0 8px; }
#${ID} .tw-genre { position: relative; display: block; width: 100%; min-width: 0; padding: 6px 24px 6px 6px; border: 0; border-bottom: 1px solid var(--gr-raised); background: none; color: var(--gr-text); font: inherit; text-align: left; cursor: pointer; }
#${ID} .tw-genre > span { display: block; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
#${ID} .tw-genre > .tw-g { font-size: 12px; line-height: 16px; color: var(--skin-current); }
#${ID} .tw-genre > .tw-who { color: color-mix(in srgb, var(--skin-text) 72%, var(--skin-bg)); }
#${ID} .tw-genre:hover { background: var(--gr-raised); }
#${ID} .tw-genre:focus-visible, #${ID} .tw-near .gr-btn:focus-visible { z-index: 2; outline-offset: -2px; }
#${ID} .tw-genre[aria-pressed="true"] { background: var(--skin-selected); }
#${ID} .tw-genre[aria-pressed="true"] > .tw-who { color: var(--skin-current); }
#${ID} .tw-genre .tw-check { display: none; position: absolute; right: 5px; top: 14px; width: 12px; height: 9px; }
#${ID} .tw-genre[aria-pressed="true"] .tw-check { display: block; }
#${ID} .tw-near { grid-column: 1 / -1; display: flex; flex-wrap: wrap; align-items: center; gap: 4px; margin: 2px 0; padding: 0 0 8px; border: 1px solid var(--skin-text); }
#${ID} .tw-near-head { flex: 1 0 100%; display: flex; gap: 8px; justify-content: space-between; align-items: center; min-height: 28px; padding: 0 8px; border: 0; background: none; color: var(--skin-current); font: inherit; text-align: left; cursor: pointer; }
#${ID} .tw-near-head:hover { background: var(--skin-selected, #004400); }
#${ID} .tw-near-head .tw-g { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
#${ID} .tw-fold { flex: none; color: var(--skin-text); text-decoration: underline; }
#${ID} .tw-near.is-folded { padding: 0; margin: 2px 0; }
#${ID} .tw-near > .gr-btn:first-of-type { margin-left: 0; }
#${ID} .tw-near { padding-inline: 8px; }
#${ID} .tw-near-head { margin-inline: -8px; flex-basis: calc(100% + 16px); }
#${ID} .tw-near.is-folded { padding-inline: 8px; }
#${ID} .tw-near .gr-btn, #${ID} .tw-filters .gr-btn { max-width: 100%; display: block; overflow: hidden; text-overflow: ellipsis; }
#${ID} .tw-filters { max-height: 68px; overflow-y: auto; }
#${ID} .tw-tray { flex: none; display: flex; align-items: flex-start; gap: 8px; padding: 8px 12px 0; border-top: 1px solid var(--gr-hi); }
#${ID} .tw-tray[hidden] { display: none; }
#${ID} .tw-tray + .tw-foot { border-top: 0; }
#${ID} .tw-tray > span { flex: none; line-height: 20px; }
#${ID} .tw-tray .gr-chips { flex: 1; min-width: 0; max-height: 44px; overflow-y: auto; }
#${ID} .tw-tray .gr-btn { gap: 6px; background: var(--skin-selected); color: var(--skin-current); }
#${ID} .tw-quiet { display: flex; flex-wrap: wrap; gap: 4px 12px; flex: 1; min-width: 0; }
#${ID} .tw-wait { display: flex; flex-direction: column; align-items: flex-start; gap: 10px; padding: 10px 6px; }
#${ID} .tw-intro { position: absolute; inset: 0; width: 100%; height: 100%; z-index: 5; cursor: pointer; display: block; }
#${ID} [data-m="focus"]:focus { outline: none; }

@media (prefers-reduced-motion: no-preference) {
  #${ID} .tw-pic::before { transition: opacity 160ms steps(4); }
  #${ID} .tw-tile.is-new > * { animation: tw-in 240ms steps(4) backwards; }
  #${ID} .tw-tile.is-new + .is-new > * { animation-delay: 60ms; }
  #${ID} .tw-tile.is-new + .is-new + .is-new > * { animation-delay: 120ms; }
  @keyframes tw-in { from { clip-path: inset(0 100% 0 0); } to { clip-path: inset(0); } }
}
@media (prefers-reduced-motion: reduce) { #${ID} * { transition: none !important; animation: none !important; } }
`


export function ensureTasteStyles(): void {
  if (document.getElementById(`${ID}-css`)) return
  const style = document.createElement('style')
  style.id = `${ID}-css`
  style.textContent = STYLES
  document.head.append(style)
}
