import { recommendations } from '../services/index';
import { createSurveyWidget } from './SurveyWidget';
import { escapeHtml } from '../lib/ui-utils';
import { retroPanel, setTone, errorText } from '../webamp/retro-ui';
import { retroIcon } from '../webamp/retro';
import type Webamp from 'webamp';

let panelContainer: HTMLElement | null = null;
let visible = false;

export function initRecommendationPanel(_webamp: Webamp) {
  // Panel is lazily created on first toggle
}

export function toggleRecommendationPanel() {
  if (!panelContainer) {
    panelContainer = buildPanel();
    document.body.appendChild(panelContainer);
  }
  visible = !visible;
  panelContainer.style.display = visible ? 'flex' : 'none';
}

function buildPanel(): HTMLElement {
  const win = retroPanel({
    id: 'recommendation-panel',
    title: 'Recommendations',
    width: 320,
    onClose: () => toggleRecommendationPanel(),
    closeLabel: 'Close Recommendations',
  });
  const panel = win.panel;
  panel.classList.add('recommendation-panel');

  // The list of picks reads like the Winamp playlist editor: the LCD, the
  // panel's one bright element. Chrome around it stays quiet.
  win.body.innerHTML = `
    <div class="gr-section-head">
      <div class="rec-channels gr-tabs" role="tablist"></div>
      <button class="gr-btn gr-btn--icon rec-sync" title="Sync with the network" aria-label="Sync with the network"><span class="gr-icon">${retroIcon('refresh')}</span></button>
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
    mkTab('All', null);
    channels.forEach(ch => mkTab(ch.name, ch.id));
  }

  async function loadRecommendations() {
    listEl.innerHTML = '<div class="gr-lcd-dim">Loading</div>';
    const recs = await recommendations.getRecommendations(30);
    listEl.innerHTML = '';
    if (recs.length === 0) {
      listEl.innerHTML = '<div class="gr-lcd-dim">Nothing yet. Picks show up after a few listens</div>';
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
    syncBtn.disabled = true;
    setTone(syncMsg, 'Syncing', 'muted');
    try {
      const count = await recommendations.syncProfile();
      setTone(syncMsg, `Shared ${count} liked ${count === 1 ? 'track' : 'tracks'}`, 'ok');
      await loadRecommendations();
    } catch (e) {
      setTone(syncMsg, `Sync failed: ${errorText(e)}`, 'error');
    }
    setTimeout(() => { syncBtn.disabled = false; }, 3000);
  };

  loadChannels();
  loadRecommendations();
  survey.check();
  setInterval(() => survey.check(), 15 * 60 * 1000);

  return panel;
}
