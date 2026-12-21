import { history } from '../services/index';
import { logError } from '../lib/errors';
import { retroIcon } from '../webamp/retro';
import { t } from '../i18n'

export function createSurveyWidget(container: HTMLElement): { check: () => void } {
  const widget = document.createElement('div');
  widget.className = 'survey-widget gr-chips';
  widget.style.alignItems = 'center';
  widget.style.display = 'none';
  container.appendChild(widget);

  async function check() {
    // A question is optional: if it cannot be loaded, show none.
    let survey: Awaited<ReturnType<typeof history.surveyGetPending>> = null;
    let payload: any;
    try {
      survey = await history.surveyGetPending();
      payload = survey ? JSON.parse(survey.payload) : null;
    } catch (e) {
      logError(e, 'survey.load');
      survey = null;
    }
    if (!survey) {
      widget.style.display = 'none';
      return;
    }

    widget.style.display = 'flex';
    widget.innerHTML = '';

    const dismiss = document.createElement('button');
    dismiss.className = 'survey-dismiss gr-btn gr-btn--icon';
    dismiss.innerHTML = `<span class="gr-icon">${retroIcon('close')}</span>`;
    dismiss.setAttribute('aria-label', t("Skip this question"));
    dismiss.title = t("Skip");
    dismiss.onclick = () => {
      history.surveySkip(survey.id).catch(() => {});
      widget.style.display = 'none';
    };
    widget.appendChild(dismiss);

    if (survey.survey_type === 'mood') {
      const label = document.createElement('span');
      label.className = 'gr-label';
      label.textContent = t("This track feels");
      widget.appendChild(label);
      for (const choice of payload.choices) {
        const btn = document.createElement('button');
        btn.className = 'survey-choice gr-btn gr-btn--sm';
        btn.textContent = choice;
        btn.onclick = () => { history.surveyRespond(survey.id, choice).catch(() => {}); widget.style.display = 'none'; };
        widget.appendChild(btn);
      }
    } else if (survey.survey_type === 'genre') {
      const label = document.createElement('span');
      label.className = 'gr-label';
      label.textContent = t("Best genre for this track");
      widget.appendChild(label);
      for (const option of payload.options) {
        const btn = document.createElement('button');
        btn.className = 'survey-choice gr-btn gr-btn--sm';
        btn.textContent = option;
        btn.onclick = () => { history.surveyRespond(survey.id, option).catch(() => {}); widget.style.display = 'none'; };
        widget.appendChild(btn);
      }
    } else if (survey.survey_type === 'similarity') {
      const label = document.createElement('span');
      label.className = 'gr-label';
      label.textContent = t("Which two are most alike?");
      widget.appendChild(label);
      for (let i = 0; i < payload.tracks.length; i++) {
        for (let j = i + 1; j < payload.tracks.length; j++) {
          const btn = document.createElement('button');
          btn.className = 'survey-choice gr-btn gr-btn--sm';
          btn.textContent = `${i + 1} & ${j + 1}`;
          btn.onclick = () => {
            history.surveyRespond(survey.id, `${payload.tracks[i]}|${payload.tracks[j]}`).catch(() => {});
            widget.style.display = 'none';
          };
          widget.appendChild(btn);
        }
      }
    }
  }

  return { check };
}
