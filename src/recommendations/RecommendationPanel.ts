import { history, recommendations } from '../services/index';
import { createSurveyWidget } from './SurveyWidget';
import { escapeHtml, wireDismiss } from '../lib/ui-utils';
import { openSearch } from '../youtube/SearchOverlay';
import { moodService } from './mood-service';
import { retroPanel, setTone, errorText, mountPanel, showLoadError } from '../webamp/retro-ui';
import { askTasteSharing, getTasteSharing, setTasteSharing } from './taste-sharing';
import { retroIcon } from '../webamp/retro';
import { HINT_URL } from '../player/hint-track';
import { isLiveStream } from '../player/live';
import { videoIdFromUrl } from '../sponsorblock/skip';
import type Webamp from 'webamp';
import { t } from '../i18n'
import { tasteSeeds } from '../onboarding/taste'
import { playTasteRadio, showTaste } from '../onboarding/welcome'
import { moodName } from '../i18n/moods'

let panelContainer: HTMLElement | null = null;
let visible = false;
/** Loads the list again; set once the window is built. */
let refresh: () => void = () => {};

let webampRef: Webamp | null = null;

export function initRecommendationPanel(webamp: Webamp) {
  webampRef = webamp;
}

/** The track in the player, or null when it is a radio stream or nothing. */
function playingTrack(): { artist: string; title: string; duration: number; source: string; sourceId: string } | null {
  const state = (webampRef as any)?.store?.getState();
  const tr = state?.tracks?.[state?.playlist?.currentTrack];
  const url = String(tr?.url ?? '');
  if (!tr?.title || !tr.artist || url === HINT_URL || isLiveStream(url, tr.duration)) return null;
  const video = videoIdFromUrl(url);
  return {
    artist: tr.artist,
    title: tr.title,
    duration: Number(tr.duration) || 0,
    source: video ? 'youtube' : 'local',
    sourceId: video ?? url,
  };
}

export function toggleRecommendationPanel() {
  if (!panelContainer) {
    panelContainer = buildPanel();
    mountPanel(panelContainer);
    wireDismiss(panelContainer, () => { if (visible) toggleRecommendationPanel(); });
  }
  visible = !visible;
  panelContainer.style.display = visible ? 'flex' : 'none';
  if (visible) refresh();
}

/** Nothing to recommend yet: start from what the user has chosen, or let them choose. */
function tasteButton(msg: HTMLElement): HTMLElement {
  const b = document.createElement('button');
  b.className = 'gr-btn gr-btn--sm rec-taste';
  const chosen = tasteSeeds().length > 0;
  b.textContent = chosen ? t('Radio for my taste') : t('Choose genres and artists');
  b.onclick = async () => {
    if (!chosen) return showTaste();
    setTone(msg, t('Finding tracks'), 'info');
    try {
      await playTasteRadio();
      setTone(msg, t('Playing. Rate tracks with L (like), D (dislike), N (no opinion): the radio learns from it'), 'info');
    } catch (e) {
      setTone(msg, errorText(e), 'error');
    }
  };
  return b;
}

function buildPanel(): HTMLElement {
  const win = retroPanel({
    id: 'recommendation-panel',
    title: t('Recommendations'),
    width: 320,
    onClose: () => toggleRecommendationPanel(),
    closeLabel: t("Close Recommendations"),
  });
  const panel = win.panel;
  panel.classList.add('recommendation-panel');

  // The list of picks reads like the Winamp playlist editor: the LCD, the
  // panel's one bright element. Chrome around it stays quiet.
  win.body.innerHTML = `
    <div class="gr-section-head">
      <div class="rec-channels gr-tabs" role="tablist"></div>
      <button class="gr-btn gr-btn--icon rec-sync" title="${t("Sync with the network")}" aria-label="${t("Sync with the network")}"><span class="gr-icon">${retroIcon('refresh')}</span></button>
    </div>
    <div class="rec-list gr-lcd" style="max-height:320px;overflow-y:auto"></div>
    <div class="gr-row-inline rec-fit-row" style="display:none">
      <button class="gr-btn gr-btn--sm rec-fit">${t("The playing track fits")}</button>
    </div>
    <div class="rec-sync-msg gr-msg"></div>
    <div class="rec-survey-area"></div>
  `;

  const channelsEl = panel.querySelector('.rec-channels') as HTMLElement;
  const listEl = panel.querySelector('.rec-list') as HTMLElement;
  const syncBtn = panel.querySelector('.rec-sync') as HTMLButtonElement;
  const syncMsg = panel.querySelector('.rec-sync-msg') as HTMLElement;
  const surveyArea = panel.querySelector('.rec-survey-area') as HTMLElement;

  const fitRow = panel.querySelector('.rec-fit-row') as HTMLElement;

  panel.querySelector<HTMLButtonElement>('.rec-fit')!.onclick = async () => {
    const mood = activeChannel;
    const playing = playingTrack();
    if (!mood) return;
    if (!playing) {
      setTone(syncMsg, t("Play a track first"), 'muted');
      return;
    }
    try {
      const id = await history.resolveTrackId(playing.source, playing.sourceId, playing.artist, playing.title, playing.duration);
      await moodService.recordSignal(id, 1, `mood:${mood}`);
      setTone(syncMsg, t("Added: {name}", { name: `${playing.artist} - ${playing.title}` }), 'ok');
      await loadRecommendations();
    } catch (e) {
      setTone(syncMsg, errorText(e), 'error');
    }
  };

  const survey = createSurveyWidget(surveyArea);
  let activeChannel: string | null = null;

  async function loadChannels() {
    const channels = await recommendations.listMoodChannels();
    channelsEl.innerHTML = '';
    const mkTab = (label: string, id: string | null) => {
      const tab = document.createElement('button');
      tab.className = `gr-tab${activeChannel === id ? ' is-active' : ''}`;
      tab.setAttribute('aria-selected', String(activeChannel === id));
      tab.textContent = label;
      tab.onclick = () => { activeChannel = id; loadRecommendations(); loadChannels(); };
      channelsEl.appendChild(tab);
    };
    mkTab(t('All'), null);
    channels.forEach(ch => mkTab(moodName(ch.id, ch.name), ch.id));
  }

  async function loadRecommendations() {
    listEl.innerHTML = `<div class="gr-lcd-dim">${t("Loading")}</div>`;
    const mood = activeChannel;
    fitRow.style.display = mood ? '' : 'none';
    let recs: { canonicalId: string; artist: string; title: string; score: number }[];
    try {
      recs = mood
        ? (await moodService.generateQueue(mood, 30)).map((q) => ({ ...q, canonicalId: q.canonical_id }))
        : await recommendations.getRecommendations(30);
      if (mood !== activeChannel) return; // another tab was picked meanwhile
    } catch (error) {
      if (mood !== activeChannel) return;
      showLoadError(listEl, { what: t("Could not load the recommendations"), error, context: 'recommendations.load', retry: () => void loadRecommendations() });
      return;
    }
    listEl.innerHTML = '';
    if (recs.length === 0) {
      listEl.innerHTML = `<div class="gr-lcd-dim">${mood ? t("Nothing yet. Play a track that suits this mood and press the button below: it and more of its artist will be here") : t("Nothing yet. Picks show up after a few listens")}</div>`;
      if (!mood) listEl.append(tasteButton(syncMsg));
      return;
    }
    recs.forEach((rec, i) => {
      const item = document.createElement('div');
      item.className = 'gr-row-inline rec-row';
      const displayName = rec.artist && rec.title
        ? `${rec.artist} · ${rec.title}`
        : rec.canonicalId.substring(0, 12);
      item.innerHTML = `
        <span class="gr-lcd-dim" style="width:20px;text-align:right">${i + 1}.</span>
        <span class="gr-grow" style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${escapeHtml(displayName)}</span>
      `;
      // The pick may come from another person's files, so it is looked up.
      if (rec.artist && rec.title) {
        const find = () => openSearch(`${rec.artist} ${rec.title}`);
        item.style.cursor = 'pointer';
        item.tabIndex = 0;
        item.setAttribute('role', 'button');
        item.title = t('Find this track');
        item.addEventListener('click', find);
        item.addEventListener('keydown', (e) => { if (e.key === 'Enter') find(); });
      }
      listEl.appendChild(item);
    });
  }

  syncBtn.onclick = async () => {
    try {
      if (!(await getTasteSharing())) {
        if (!(await askTasteSharing())) return;
        await setTasteSharing(true);
      }
    } catch (e) {
      setTone(syncMsg, t("Sync failed: {v}", { v: errorText(e) }), 'error');
      return;
    }
    syncBtn.disabled = true;
    setTone(syncMsg, t("Syncing"), 'muted');
    try {
      const count = await recommendations.syncProfile();
      setTone(syncMsg, t("Liked tracks shared: {n}", { n: count }), 'ok');
      await loadRecommendations();
    } catch (e) {
      setTone(syncMsg, t("Sync failed: {v}", { v: errorText(e) }), 'error');
    }
    setTimeout(() => { syncBtn.disabled = false; }, 3000);
  };

  refresh = () => {
    void loadChannels().catch(() => {});
    void loadRecommendations();
  };
  survey.check();
  setInterval(() => survey.check(), 15 * 60 * 1000);

  return panel;
}
