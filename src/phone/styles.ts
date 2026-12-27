/** Heights of the bars at the bottom, in CSS px. */
export const TABS_HEIGHT = 58
export const MINI_HEIGHT = 56
export const DECK_HEIGHT = 60
export const ACTIONS_HEIGHT = 58

const STYLES = `
/* --u is one CSS pixel, also inside the zoomed player. */
html.goamp-mobile { --u: 1px; overscroll-behavior: none; }
html.goamp-mobile #webamp { --u: calc(1px / var(--phone-zoom, 1)); }
html.goamp-mobile body { background: #000; }
html.phone-starting #webamp { opacity: 0; }
/* WebViews before 128 do not scale the skin's own window shape with the zoom. */
html.phone-old-zoom #webamp :is(#main-window, #equalizer-window) { clip-path: none !important; }
/* Behind the player, out of reach. */
html.goamp-mobile #webamp #mood-tabs { display: none !important; }
/* The player may be a few pixels wider than the screen, see mobileZoom. */
html.goamp-mobile, html.goamp-mobile body { overflow: clip; }
.phone-ui { position: fixed; left: 0; right: 0; box-sizing: border-box; z-index: 19500; color: var(--gr-text); background: var(--gr-face); font-family: var(--gr-font); font-size: 14px; line-height: 18px; -webkit-tap-highlight-color: transparent; user-select: none; }
.phone-ui *, .phone-sheet * { box-sizing: border-box; }
.phone-ui button { font: inherit; color: inherit; border-radius: 0; }
.phone-icon { display: inline-flex; width: 16px; height: 16px; flex: none; }
.phone-icon svg { width: 16px; height: 16px; }
html.phone-window-open :is(#phone-deck, #phone-actions, #phone-queue) { display: none; }
html.phone-first-run :is(#phone-tabs, #phone-mini) { display: none; }

#phone-tabs { bottom: 0; height: ${TABS_HEIGHT}px; display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 2px; padding: 2px; border-top: 1px solid var(--gr-hi); }
#phone-tabs button, #phone-actions button { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 4px; min-width: 0; padding: 0; background: var(--gr-raised); border: 1px solid; border-color: var(--gr-hi) var(--gr-lo) var(--gr-lo) var(--gr-hi); font-size: 12px; line-height: 14px; }
#phone-tabs button > span:last-child, #phone-actions button > span:last-child { max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-family: system-ui, sans-serif; letter-spacing: -.2px; }
#phone-actions button { font-size: 11px; }
#phone-tabs .is-on, #phone-actions [aria-pressed="true"] { background: var(--gr-deep); color: var(--gr-lcd); border-color: var(--gr-lo) var(--gr-hi) var(--gr-hi) var(--gr-lo); }
#phone-tabs button:active, #phone-actions button:active { background: var(--gr-hover); }

#phone-mini { bottom: ${TABS_HEIGHT}px; height: ${MINI_HEIGHT}px; display: none; align-items: center; gap: 4px; padding: 0 8px 0 12px; border-top: 1px solid var(--gr-hi); }
html.phone-window-open:not(.phone-first-run) #phone-mini { display: flex; }
.phone-mini-line { position: absolute; left: 0; top: 0; height: 2px; background: var(--gr-lcd); }
.phone-mini-name { flex: 1; min-width: 0; height: 100%; display: flex; flex-direction: column; justify-content: center; align-items: flex-start; padding: 0; background: none; border: 0; text-align: left; }
.phone-mini-name > * { max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.phone-mini-name small { font-size: 12px; opacity: .8; }

/* The skin's buttons, big enough for a finger */
.phone-ui [data-sprite] { --k: 2; flex: none; min-width: 48px; height: 48px; padding: 0; border: 0; background: var(--sprite) center / calc(var(--w) * var(--k) * 1px) calc(var(--h) * var(--k) * 1px) no-repeat; image-rendering: pixelated; width: calc(var(--w) * var(--k) * 1px); }
.phone-ui [data-sprite]:active { filter: brightness(1.35); }
#phone-deck { height: ${DECK_HEIGHT}px; display: flex; align-items: center; justify-content: space-evenly; }
#phone-deck [data-sprite] { height: 60px; --k: var(--phone-k, 2.2); }
#phone-actions { height: ${ACTIONS_HEIGHT}px; display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 2px; padding: 2px; }

#phone-queue { bottom: ${TABS_HEIGHT}px; display: flex; flex-direction: column; border-top: 1px solid var(--gr-hi); }
.phone-queue-head { flex: none; display: flex; align-items: center; gap: 8px; padding: 4px 4px 4px 12px; min-height: 48px; }
.phone-queue-title { flex: 1; min-width: 0; }
.phone-queue-head .gr-btn { height: 40px; min-width: 48px; font-size: 14px; }
.phone-queue-list { flex: 1; min-height: 0; overflow-y: auto; background: var(--gr-deep); }
.phone-empty { padding: 24px 16px; text-align: center; }

.phone-row { display: flex; align-items: center; gap: calc(12 * var(--u)); width: 100%; min-height: calc(52 * var(--u)); padding: 0 0 0 calc(12 * var(--u)); background: none; border: 0; border-bottom: 1px solid var(--gr-raised); color: var(--gr-text); font-family: var(--gr-font); font-size: calc(15 * var(--u)); line-height: calc(19 * var(--u)); text-align: left; content-visibility: auto; contain-intrinsic-size: auto calc(52 * var(--u)); }
.phone-row:active { background: var(--gr-hover); }
.phone-row.is-current { color: var(--skin-on-selected, var(--gr-lcd)); background: var(--skin-selected, var(--gr-lcd-bg)); }
.phone-row-text { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.phone-row-text small { display: block; font-size: calc(12 * var(--u)); line-height: calc(16 * var(--u)); overflow: hidden; text-overflow: ellipsis; }
.phone-row-meta { flex: none; font-size: calc(12 * var(--u)); }
.phone-row .phone-icon, .phone-row .phone-icon svg { width: calc(16 * var(--u)); height: calc(16 * var(--u)); }
.phone-dots { flex: none; width: 48px; height: 52px; background: none; border: 0; font-size: 20px !important; }

#goamp-sheet { top: 0; bottom: 0; z-index: 20000; background: rgba(0, 0, 0, .5); display: flex; align-items: flex-end; }
.phone-sheet { width: 100%; max-height: 80vh; overflow-y: auto; padding-bottom: 8px; }
.phone-heading { padding: 14px 12px 8px; color: var(--gr-lcd); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 14px; }
/* The remote for a computer */
#phone-remote { top: 0; bottom: 0; z-index: 19800; display: flex; flex-direction: column; }
.remote-head { flex: none; display: flex; align-items: center; gap: 8px; min-height: 52px; padding: 4px 4px 4px 12px; border-bottom: 1px solid var(--gr-lo); }
.remote-name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
#phone-remote .gr-btn { height: 44px; font-size: 14px; }
.remote-message { display: none; flex: 1; flex-direction: column; align-items: center; justify-content: center; gap: 16px; padding: 24px; text-align: center; font-size: 16px; line-height: 22px; }
.is-off .remote-message { display: flex; }
.is-off :is(.remote-on, .remote-queue), #phone-remote [hidden] { display: none; }
.remote-code { font: 32px/40px var(--gr-font); color: var(--gr-lcd); }
.remote-on { flex: none; padding: 16px 12px 8px; }
.remote-title { font-size: 18px; line-height: 24px; color: var(--gr-lcd); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.remote-artist { min-height: 18px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.remote-range { width: 100%; height: 44px; margin: 0; accent-color: var(--gr-lcd); }
.remote-times { display: flex; justify-content: space-between; font-size: 12px; }
.remote-deck { display: flex; align-items: center; justify-content: space-evenly; height: 64px; }
.remote-deck [data-sprite] { height: 60px; --k: var(--phone-k, 2.2); }
.remote-volume { display: flex; align-items: center; gap: 12px; }
.remote-on [data-r="take"] { width: 100%; margin-top: 8px; }
.remote-found { margin: 0 calc(-8 * var(--u)); }
#goamp-autoplay-status { z-index: 19600 !important; font-size: 13px; top: auto !important; bottom: ${TABS_HEIGHT + MINI_HEIGHT + 8}px !important; }
html.goamp-mobile #goamp-hint { width: calc(100vw - 16px) !important; font-size: 14px !important; line-height: 19px !important; }
html.goamp-mobile #goamp-hint .gr-btn { flex: 1; white-space: nowrap; }
html.goamp-mobile :is(#goamp-hint, .goamp-ask) .gr-btn { height: 44px; font-size: 14px; }
html.goamp-mobile .goamp-ask .gr-input { height: 44px; font-size: 16px; }

/* A whole frame: the dark side of a bevel cannot be seen on a black skin. */
html.goamp-mobile :is(#goamp-hint, .goamp-ask, .gr-btn, .gr-select, .gr-input, #phone-tabs button, #phone-actions button) { border-color: var(--gr-hi) !important; }

/* Android has its own way to leave the app */
html.goamp-mobile :is(#main-window :is(#minimize, #shade, #close), #equalizer-window :is(#equalizer-shade, #equalizer-close)) { visibility: hidden; }

/* Their header, drawn by the skin: back and the title, no frame around */
html.goamp-mobile #webamp .goamp-skin-window :is(.gen-middle-left, .gen-middle-right, .gen-bottom), html.goamp-mobile #webamp .goamp-skin-window .gen-top > :not(.goamp-phone-title, .gen-top-right, .goamp-phone-head) { display: none; }
html.goamp-mobile #webamp .goamp-skin-window .gen-top { flex: none; position: relative; display: flex; align-items: center; justify-content: center; height: calc(var(--phone-head-height) * var(--u)); background: var(--gr-face); }
html.goamp-mobile .goamp-phone-head { display: flex; position: absolute; inset: 0; height: 20px; zoom: var(--phone-head); image-rendering: pixelated; pointer-events: none; }
html.goamp-mobile .goamp-phone-head i { height: 20px; }
html.goamp-mobile .goamp-phone-head .goamp-flip { transform: scaleX(-1); }
html.goamp-mobile #webamp .goamp-skin-window .gen-top-right { position: absolute; left: 0; top: 0; width: calc(56 * var(--u)); height: 100%; background: none; z-index: 1; }
html.goamp-mobile #webamp .goamp-skin-window .gen-close { position: static; display: flex; align-items: center; justify-content: center; width: 100%; height: 100%; background: none; }
/* What is on the skin's picture stands on a plate, to be readable on any. */
html.goamp-mobile #webamp :is(.gen-close, #phone-head button)::after { content: ''; position: absolute; z-index: -1; left: calc(10 * var(--u)); right: calc(10 * var(--u)); top: calc(5 * var(--u)); bottom: calc(5 * var(--u)); background: var(--gr-face); border: calc(1 * var(--u)) solid var(--gr-hi); }
html.goamp-mobile #webamp :is(.gen-close, #phone-head button):active::after { background: var(--gr-hover); }
#phone-head { position: fixed; z-index: 19400; top: 0; left: 0; right: 0; display: flex; align-items: center; justify-content: center; height: calc(var(--phone-head-height) * var(--u)); overflow: hidden; }
html.phone-window-open #phone-head { display: none; }
/* It may be wider than the window over it. */
html.phone-window-open #main-window { opacity: 0; }
#phone-head button { position: absolute; z-index: 1; right: 0; top: 0; display: flex; align-items: center; justify-content: center; width: calc(56 * var(--u)); height: 100%; padding: 0; border: 0; background: none; color: var(--gr-text); }
#phone-head button :is(.phone-icon, svg) { width: calc(16 * var(--u)); height: calc(16 * var(--u)); }
html.goamp-mobile #webamp .goamp-skin-window .gen-close::before { content: ''; width: calc(18 * var(--u)); height: calc(18 * var(--u)); background: var(--gr-text); clip-path: polygon(0 44.4%, 11.1% 44.4%, 11.1% 33.3%, 22.2% 33.3%, 22.2% 22.2%, 33.3% 22.2%, 33.3% 11.1%, 55.5% 11.1%, 55.5% 22.2%, 44.4% 22.2%, 44.4% 33.3%, 33.3% 33.3%, 33.3% 44.4%, 100% 44.4%, 100% 55.5%, 33.3% 55.5%, 33.3% 66.6%, 44.4% 66.6%, 44.4% 77.7%, 55.5% 77.7%, 55.5% 88.8%, 33.3% 88.8%, 33.3% 77.7%, 22.2% 77.7%, 22.2% 66.6%, 11.1% 66.6%, 11.1% 55.5%, 0 55.5%); }
html.goamp-mobile .goamp-phone-title { display: block; position: relative; max-width: calc(100% - 120 * var(--u)); padding: calc(2 * var(--u)) calc(12 * var(--u)); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; background: var(--gr-face); border: calc(1 * var(--u)) solid var(--gr-hi); color: var(--gr-text); font-family: var(--gr-font); font-size: calc(16 * var(--u)); line-height: calc(22 * var(--u)); }
/* The first run is always green, whatever the skin. */
html.goamp-mobile #goamp-welcome .goamp-phone-head { display: none; }

/* GOAMP's windows, in finger sizes */
html.goamp-mobile #webamp .goamp-skin-body, html.goamp-mobile #webamp .goamp-skin-body :is(.gr-label, .gr-hint, .gr-meta, .gr-msg, .gr-mono, .gr-empty, .gr-row-meta, .gr-check-text, .gr-section-title, .gr-details > summary) { font-size: calc(14 * var(--u)); line-height: calc(19 * var(--u)); }
html.goamp-mobile #webamp .goamp-skin-body .gr-meta { font-size: calc(12.5 * var(--u)); line-height: calc(17 * var(--u)); }
html.goamp-mobile #webamp .goamp-skin-body :is(.gr-btn, .gr-tab, .gr-select) { height: auto; min-height: calc(44 * var(--u)); font-size: calc(14 * var(--u)); line-height: calc(18 * var(--u)); }
html.goamp-mobile #webamp .goamp-skin-body .gr-input { height: calc(46 * var(--u)); font-size: calc(16 * var(--u)); }
html.goamp-mobile #webamp .goamp-skin-body .gr-btn--icon { width: calc(44 * var(--u)); min-width: calc(44 * var(--u)); }
html.goamp-mobile #webamp .goamp-skin-body .gr-tab { flex: 1 0 auto; }
html.goamp-mobile #webamp .goamp-skin-body :is(.gr-row, .gr-check) { min-height: calc(50 * var(--u)); align-items: center; }
html.goamp-mobile #webamp .goamp-skin-body .gr-check input { width: calc(22 * var(--u)); height: calc(22 * var(--u)); margin: 0; }
html.goamp-mobile #webamp .goamp-skin-body .gr-icon, html.goamp-mobile #webamp .goamp-skin-body .gr-icon svg { width: calc(14 * var(--u)); height: calc(14 * var(--u)); }
html.goamp-mobile #webamp .goamp-skin-body .gr-list { max-height: none !important; overflow: visible; flex: none; }
html.goamp-mobile #webamp .goamp-skin-body .gr-lyrics { height: auto; flex: 1; font-size: calc(17 * var(--u)); line-height: calc(28 * var(--u)); }
html.goamp-mobile #webamp .goamp-skin-body .yt-search-container { height: 100%; font-size: calc(14 * var(--u)); }
html.goamp-mobile #webamp .goamp-skin-body .yt-source-tab { min-height: calc(44 * var(--u)); font-size: calc(13 * var(--u)); }
html.goamp-mobile #webamp #yt-search-input { height: calc(46 * var(--u)); font-size: calc(16 * var(--u)); min-width: 0; }
html.goamp-mobile #webamp .yt-search-icon { display: none; }
html.goamp-mobile #webamp .yt-result-row { min-height: calc(60 * var(--u)); padding: calc(4 * var(--u)) calc(4 * var(--u)) calc(4 * var(--u)) calc(8 * var(--u)); }
html.goamp-mobile #webamp .yt-result-title { font-size: calc(15 * var(--u)); line-height: calc(19 * var(--u)); }
html.goamp-mobile #webamp :is(.yt-result-meta, .yt-result-duration, .yt-search-status) { font-size: calc(12.5 * var(--u)); line-height: calc(17 * var(--u)); }
html.goamp-mobile #webamp .yt-row-add { display: none; }
html.goamp-mobile #webamp :is(.yt-page-btn, .yt-page-num) { min-width: calc(44 * var(--u)); min-height: calc(40 * var(--u)); font-size: calc(14 * var(--u)); }
html.goamp-mobile #webamp .radio-play-btn { display: none; }

/* Playlists: the list, then what is in one */
html.goamp-mobile #webamp .pl-columns { height: auto !important; max-height: none !important; display: block; }
html.goamp-mobile #webamp :is(#pl-list, #pl-tracks) { width: 100% !important; }
html.goamp-mobile #webamp .pl-columns:not(.is-open) #pl-tracks, html.goamp-mobile #webamp .pl-columns.is-open #pl-list { display: none; }
html.goamp-mobile #webamp .is-inside #pl-tools { display: none; }
html.goamp-mobile #webamp .pl-track-row > .gr-row-meta:first-child, html.goamp-mobile #webamp .pl-track-row > .gr-row-meta[title] { display: none; }

/* First run */
html.goamp-mobile #webamp #goamp-welcome .tw-rows { grid-template-columns: minmax(0, 1fr); }
html.goamp-mobile #webamp #goamp-welcome .tw-genre { min-height: calc(52 * var(--u)); }
html.goamp-mobile #webamp #goamp-welcome .tw-genre > .tw-g { font-size: calc(15 * var(--u)); line-height: calc(20 * var(--u)); }
html.goamp-mobile #webamp #goamp-welcome :is(.tw-main, .tw-acts .gr-btn) { height: calc(46 * var(--u)); }
html.goamp-mobile #webamp #goamp-welcome .tw-name { line-height: calc(17 * var(--u)); }
`

export function ensurePhoneStyles(): void {
  if (document.getElementById('goamp-phone-styles')) return
  const style = document.createElement('style')
  style.id = 'goamp-phone-styles'
  style.textContent = STYLES
  document.head.append(style)
}
