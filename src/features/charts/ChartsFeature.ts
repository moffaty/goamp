import type { IFeature } from '../../core/IFeature'
import type { ModuleContext } from '../../core/ModuleContext'
import type { ITransport } from '../../services/transport'
import type { ChartEntry, ChartPeriod, PeriodStats } from '../../services/interfaces'
import { showLoadError } from '../../webamp/retro-ui'
import { logError } from '../../lib/errors'
import { ChartsService } from '../../services/ChartsService'
import { t } from '../../i18n'

// A tab is a label and its loaders. Personal periods have totals and artists;
// Community aggregates peer profiles, which carry only track counts.
type Tab = {
  label: string
  load: (svc: ChartsService) => Promise<ChartEntry[]>
  stats?: (svc: ChartsService) => Promise<PeriodStats>
}

const personalTab = (period: ChartPeriod, label: string): Tab => ({
  label,
  load: (svc) => svc.getTopTracks(period),
  stats: (svc) => svc.getStats(period),
})

const TABS: Tab[] = [
  personalTab('week', t("Week")),
  personalTab('month', t("Month")),
  personalTab('all', t("All time")),
  { label: t("Community"), load: (svc) => svc.getCommunityCharts() },
]

/** "3 h 20 min", "5 min", or "0 min" for less than one. */
export function listenedTime(seconds: number): string {
  const min = Math.floor(Math.max(0, seconds) / 60)
  const h = Math.floor(min / 60)
  return h > 0 ? t("{h} h {m} min", { h, m: min % 60 }) : t("{n} min", { n: min })
}

function row(text: string, value: string): HTMLLIElement {
  const li = document.createElement('li')
  li.append(`${text} `)
  const v = document.createElement('span')
  v.className = 'gr-lcd-dim'
  v.textContent = value
  li.appendChild(v)
  return li
}

export class ChartsFeature implements IFeature {
  readonly id = 'charts'

  private svc: ChartsService

  constructor(transport: ITransport) {
    this.svc = new ChartsService(transport)
  }

  async init(ctx: ModuleContext): Promise<void> {
    ctx.ui.registerPanel('charts', () => this.renderChartsPanel())
    ctx.ui.registerMenuItem(t("My stats"), () => ctx.ui.togglePanel('charts'), 'charts')
  }

  /** Time listened, top artists and top tracks, per period. */
  private renderChartsPanel(): HTMLElement {
    const el = document.createElement('div')
    // The lists are the LCD, the panel's one bright element.
    el.className = 'goamp-charts-panel gr-body'
    el.style.cssText = 'width:320px;'

    const title = (text: string) => {
      const h = document.createElement('div')
      h.className = 'gr-section-title'
      h.textContent = text
      return h
    }
    const ranked = (name: string, maxHeight: number) => {
      const ol = document.createElement('ol')
      ol.className = `${name} gr-lcd`
      ol.style.cssText = `margin:0;padding:8px 8px 8px 32px;max-height:${maxHeight}px;overflow-y:auto;`
      return ol
    }

    const totals = document.createElement('div')
    totals.className = 'goamp-stats-totals gr-msg'
    const artists = ranked('goamp-stats-artists', 120)
    const artistsBox = document.createElement('div')
    artistsBox.append(title(t("Top artists")), artists)
    const list = ranked('goamp-charts-list', 240)
    const summary = document.createElement('div')
    summary.className = 'goamp-stats-summary'
    summary.style.cssText = 'display:flex;flex-direction:column;gap:8px;'
    summary.append(totals, artistsBox)

    // Only the last tab chosen may fill the panel: answers can overlap.
    let turn = 0
    const load = (tab: Tab) => {
      const mine = ++turn
      list.textContent = t("Loading")
      summary.style.display = 'none'
      tab.stats?.(this.svc)
        .then((s) => {
          if (mine !== turn || s.seconds <= 0) return
          totals.textContent = [
            listenedTime(s.seconds),
            t("Plays: {n}", { n: s.plays }),
            t("Artists: {n}", { n: s.artists }),
            // A number stays with its label when the line wraps.
          ].map((part) => part.replace(/ /g, '\u00a0')).join(' · ')
          artists.replaceChildren(...s.top_artists.map((a) => row(a.artist, listenedTime(a.seconds))))
          artistsBox.style.display = s.top_artists.length ? '' : 'none'
          summary.style.display = 'flex'
        })
        // The chart below still stands without the totals.
        .catch((e) => logError(e, 'listening_stats'))
      tab.load(this.svc)
        .then((tracks) => {
          if (mine !== turn) return
          if (tracks.length === 0) {
            list.textContent = t("No plays yet. Listen to something first")
            return
          }
          list.replaceChildren(...tracks.map((e) => row(`${e.title} · ${e.artist}`, `${e.play_count}`)))
        })
        .catch((e) => {
          if (mine !== turn) return
          showLoadError(list, { what: t("Could not load charts"), error: e, context: 'charts', retry: () => load(tab) })
        })
    }

    const toggle = document.createElement('div')
    toggle.className = 'gr-tabs'
    toggle.setAttribute('role', 'tablist')
    const buttons: HTMLButtonElement[] = []
    const select = (tab: Tab, btn: HTMLButtonElement) => {
      for (const b of buttons) {
        b.classList.toggle('is-active', b === btn)
        b.setAttribute('aria-selected', String(b === btn))
      }
      load(tab)
    }
    for (const tab of TABS) {
      const btn = document.createElement('button')
      btn.className = 'gr-tab'
      btn.textContent = tab.label
      btn.addEventListener('click', () => select(tab, btn))
      buttons.push(btn)
      toggle.appendChild(btn)
    }
    el.append(toggle, summary, title(t("Top tracks")), list)

    select(TABS[0], buttons[0])
    return el
  }

  destroy(): void {}
}
