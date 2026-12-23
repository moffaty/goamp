import type { ITransport } from './transport'
import type { IChartsService, ChartEntry, ChartPeriod, PeriodStats } from './interfaces'

export class ChartsService implements IChartsService {
  constructor(private t: ITransport) {}

  getTopTracks(period: ChartPeriod, limit = 50) {
    return this.t.call<ChartEntry[]>('get_top_tracks_cmd', { period, limit })
  }

  getStats(period: ChartPeriod) {
    return this.t.call<PeriodStats>('get_period_stats_cmd', { period })
  }

  getCommunityCharts(limit = 50) {
    return this.t.call<ChartEntry[]>('get_community_charts_cmd', { limit })
  }
}
