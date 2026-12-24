/** Letters and digits only, without what labels add to a channel's name. */
function plain(s: string): string {
  return s
    .toLowerCase()
    .replace(/ - topic$|\bofficial\b|\bvevo$|vevo$/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, '')
}

/**
 * Artist and title of a video. Titles are often "Artist - Song" already, and
 * with the channel in front the artist would be there twice. Only an artist
 * that the channel's name carries is taken out of the title.
 */
export function trackNames(channel: string, title: string): { artist: string; title: string } {
  const m = /^(.+?)\s+[-–—]\s+(.+)$/.exec(title.trim())
  if (m) {
    const inTitle = plain(m[1]!)
    if (inTitle && plain(channel).includes(inTitle)) return { artist: m[1]!.trim(), title: m[2]!.trim() }
  }
  return { artist: channel, title }
}
