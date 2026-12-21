import { t } from './index'

/** The moods every install starts with; ones the user makes keep their name. */
const DEFAULT_MOODS: Record<string, string> = {
  calm: 'Calm',
  energetic: 'Energetic',
  focus: 'Focus',
  discovery: 'Discovery',
}

/** A mood's name in the interface language. */
export function moodName(id: string, name?: string): string {
  const known = name && Object.values(DEFAULT_MOODS).includes(name) ? name : undefined
  const base = DEFAULT_MOODS[id] ?? known
  return base ? t(base) : (name ?? id)
}
