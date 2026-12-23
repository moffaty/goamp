import type { ITransport } from './transport'
import type { TrackMeta } from '../lib/tauri-ipc'

export interface LibraryFolder {
  path: string
  tracks: number
}

export interface LibraryPage {
  /** Everything that matched; `tracks` may hold only the first of them. */
  total: number
  tracks: TrackMeta[]
}

export interface ScanResult {
  added: number
  updated: number
  removed: number
  unavailable: string[]
}

export class LibraryService {
  constructor(private readonly t: ITransport) {}

  folders() { return this.t.call<LibraryFolder[]>('library_folders') }
  search(query: string, limit = 500) { return this.t.call<LibraryPage>('library_search', { query, limit }) }
  addFolder(path: string) { return this.t.call<ScanResult>('library_add_folder', { path }) }
  removeFolder(path: string) { return this.t.call<void>('library_remove_folder', { path }) }
  rescan() { return this.t.call<ScanResult>('library_rescan') }
}
