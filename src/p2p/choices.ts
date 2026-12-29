/**
 * What the user allows the P2P network. Kept and checked in the backend
 * (p2p_consent.rs); here the questions are asked before anything is turned on.
 */
import { invoke } from '@tauri-apps/api/core'
import { askYes } from '../webamp/ask'
import { t } from '../i18n'

export type Share = 'none' | 'lan' | 'all'

export interface Choices {
  internet: boolean
  share: Share
  /** Mbit/s to the internet, 0 without a limit. */
  upload: number
  on_play: boolean
}

let sharing = false

/** The last known answer, for UI that must answer right away (the menu). */
export const isSharingCached = () => sharing

function remember(c: Choices): Choices {
  sharing = c.share !== 'none'
  return c
}

export async function getChoices(): Promise<Choices> {
  return remember(await invoke<Choices>('p2p_choices'))
}

/** Saves a change; answers what is chosen now: some choices need others. */
export async function choose(change: Partial<Choices>): Promise<Choices> {
  const now = await getChoices()
  return remember(await invoke<Choices>('p2p_choose', { choices: { ...now, ...change } }))
}

/** Whether other users may be asked for a track. */
export const mayAsk = (c: Choices) => c.internet || c.share !== 'none'

export const askInternet = () =>
  askYes(
    t('GOAMP will look for tracks at other people, straight from computer to computer. As with torrents, they can see your IP address, the permanent number of your GOAMP and which songs you look for: those you ask for and those of playlists you import. Turn on?'),
    t('Turn on'),
    { title: t('Search over the internet') },
  )

export const askShare = (share: 'lan' | 'all', tracks: number) =>
  share === 'lan'
    ? askYes(
        t('GOAMP users on your local network will be able to get the tracks of your list, now {n}, and those you download later. GOAMP will also look for tracks at them: they see which songs you look for, those of playlists you import too. You are responsible for what you share. Turn on?', { n: tracks }),
        t('Share'),
        { title: t('Share on the local network') },
      )
    : askYes(
        t('Anybody will be able to get the tracks of your list, now {n}, and those you download later. Anybody can also check whether you have a song they know and see your IP address with it. You are responsible for what you share: keep only music in the list that you may give away. Turn on?', { n: tracks }),
        t('Share with everybody'),
        { title: t('Share with everybody') },
      )

export const askOnPlay = () =>
  askYes(
    t('Other users will see every track you play, one after another, not only those you look for yourself. Turn on?'),
    t('Turn on'),
    { title: t('Search the network while playing') },
  )
