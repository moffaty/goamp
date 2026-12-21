import type { IFeature } from '../../core/IFeature'
import type { ModuleContext } from '../../core/ModuleContext'
import type { ITransport } from '../../services/transport'
import type { ChartEntry, ChartPeriod } from '../../services/interfaces'
import { ChartsService } from '../../services/ChartsService'
import { t } from '../../i18n'

// A tab is just a label + a loader. Personal periods hit get_top_tracks;
// Community aggregates peer profiles via get_community_charts.
type Tab = { label: string; load: (svc: ChartsService) => Promise<ChartEntry[]> }

const personalTab = (period: ChartPeriod, label: string): Tab => ({
  label,
  load: (svc) => svc.getTopTracks(period),
})

const TABS: Tab[] = [
  personalTab('week', t("Week")),
  personalTab('month', t("Month")),
  personalTab('all', t("All time")),
  { label: t("Community"), load: (svc) => svc.getCommunityCharts() },
]

export class ChartsFeature implements IFeature {
  readonly id = 'charts'

  private svc: ChartsService

  constructor(transport: ITransport) {
    this.svc = new ChartsService(transport)
  }

  async init(ctx: ModuleContext): Promise<void> {
    ctx.ui.registerPanel('charts', () => this.renderChartsPanel())
    ctx.ui.registerMenuItem(t("Charts"), () => ctx.ui.togglePanel('charts'), 'charts')
  }

  /** "Your Top Tracks" panel with a Week/Month/All period toggle. */
  private renderChartsPanel(): HTMLElement {
    const el = document.createElement('div')
    // The chart itself is the LCD, the panel's one bright element.
    el.className = 'goamp-charts-panel gr-body'
    el.style.cssText = 'width:320px;'

    const header = document.createElement('div')
    header.className = 'gr-section-title'
    header.textContent = t("Your Top Tracks")
    el.appendChild(header)

    const list = document.createElement('ol')
    list.className = 'goamp-charts-list gr-lcd'
    list.style.cssText = 'margin:0;padding:8px 8px 8px 32px;max-height:320px;overflow-y:auto;'

    const load = (tab: Tab) => {
      list.textContent = t("Loading")
      tab.load(this.svc)
        .then((tracks) => {
          list.textContent = ''
          if (tracks.length === 0) {
            list.textContent = t("No plays yet. Listen to something first")
            return
          }
          for (const t of tracks) {
            const li = document.createElement('li')
            li.append(`${t.title} · ${t.artist} `)
            const count = document.createElement('span')
            count.className = 'gr-lcd-dim'
            count.textContent = `${t.play_count}`
            li.appendChild(count)
            list.appendChild(li)
          }
        })
        .catch(() => { list.textContent = t("Could not load charts") })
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
    el.appendChild(toggle)
    el.appendChild(list)

    select(TABS[0], buttons[0])
    return el
  }

  destroy(): void {}
}
