import { recommendations } from '../services/index';
import { createSurveyWidget } from './SurveyWidget';
import { escapeHtml } from '../lib/ui-utils';
import { retroPanel, setTone, errorText, mountPanel, showLoadError } from '../webamp/retro-ui';
import { askTasteSharing, getTasteSharing, setTasteSharing } from './taste-sharing';
import { retroIcon } from '../webamp/retro';
import type Webamp from 'webamp';
import { t } from '../i18n'
import { moodName } from '../i18n/moods'

let panelContainer: HTMLElement | null = null;
let visible = false;

export function initRecommendationPanel(_webamp: Webamp) {
  // Panel is lazily created on first toggle
}

export function toggleRecommendationPanel() {
  if (!panelContainer) {
    panelContainer = buildPanel();
    mountPanel(panelContainer);
  }
  visible = !visible;
  panelContainer.style.display = visible ? 'flex' : 'none';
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
    <div class="rec-sync-msg gr-msg"></div>
    <div class="rec-survey-area"></div>
  `;

  const channelsEl = panel.querySelector('.rec-channels') as HTMLElement;
  const listEl = panel.querySelector('.rec-list') as HTMLElement;
  const syncBtn = panel.querySelector('.rec-sync') as HTMLButtonElement;
  const syncMsg = panel.querySelector('.rec-sync-msg') as HTMLElement;
  const surveyArea = panel.querySelector('.rec-survey-area') as HTMLElement;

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
    let recs: Awaited<ReturnType<typeof recommendations.getRecommendations>>;
    try {
      recs = await recommendations.getRecommendations(30);
    } catch (error) {
      showLoadError(listEl, { what: t("Could not load the recommendations"), error, context: 'recommendations.load', retry: () => void loadRecommendations() });
      return;
    }
    listEl.innerHTML = '';
    if (recs.length === 0) {
      listEl.innerHTML = `<div class="gr-lcd-dim">${t("Nothing yet. Picks show up after a few listens")}</div>`;
      return;
    }
    recs.forEach((rec, i) => {
      const item = document.createElement('div');
      item.className = 'gr-row-inline';
      const displayName = rec.artist && rec.title
        ? `${rec.artist} · ${rec.title}`
        : rec.canonicalId.substring(0, 12);
      item.innerHTML = `
        <span class="gr-lcd-dim" style="width:20px;text-align:right">${i + 1}.</span>
        <span class="gr-grow" style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${escapeHtml(displayName)}</span>
        <span class="gr-lcd-dim">${Math.round(rec.score * 100)}%</span>
      `;
      listEl.appendChild(item);
    });
  }

  syncBtn.onclick = async () => {
    try {
      if (!(await getTasteSharing())) {
        if (!askTasteSharing()) return;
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

  loadChannels();
  loadRecommendations();
  survey.check();
  setInterval(() => survey.check(), 15 * 60 * 1000);

  return panel;
}
