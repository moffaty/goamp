// Runs in the VK window (vk_window.rs). Waits for the playlist, opens the whole
// list, scrolls it to the end and hands the names over. Checks and sign-in
// pages are left to the user: the script does nothing until a list is there.
(() => {
  if (window.top !== window || !/(^|\.)vk\.(ru|com)$/.test(location.hostname)) return
  const text = (row, part) =>
    (row.querySelector(`[data-testid="MusicTrackRow_${part}"]`)?.innerText ?? '').replace(/\s+/g, ' ').trim()
  const seen = new Map()
  let still = 0
  let empty = 0

  const finish = (page) => {
    clearInterval(timer)
    location.href = 'https://goamp.invalid/__TOKEN__#d=' + encodeURIComponent(JSON.stringify(page))
  }

  const timer = setInterval(() => {
    if (!document.body || !location.pathname.startsWith('/music/')) return
    const rows = [...document.querySelectorAll('[data-testid="MusicTrackRow"]')]
    if (!rows.length) {
      if (++empty > 12 && /Не загрузился плейлист|Плейлист недоступен|Плейлист удал[её]н/.test(document.body.innerText)) {
        finish({ error: 'closed' })
      }
      return
    }

    const all = rows.map((r) => [text(r, 'Authors'), text(r, 'Title'), text(r, 'Duration')])
    const before = seen.size
    // Rows may leave the page while it scrolls, so they are remembered.
    for (const t of all) seen.set(t.join('\n'), t)
    still = seen.size === before ? still + 1 : 0

    const heading = document.body.innerText.match(/(?:Треки|Tracks)\s*(\d[\d\u00a0 ]*)/)
    const total = heading ? Number(heading[1].replace(/\D/g, '')) : 0
    // A track can be in the list twice; the rows on the page know that.
    const tracks = all.length >= seen.size ? all : [...seen.values()]
    if ((total && tracks.length >= total) || still >= 10) {
      const name = document.querySelector('[data-testid="MusicPlaylistPage_Title"]')?.innerText ?? ''
      // Names in decorative letters become ordinary ones the skin can draw.
      finish({ name: name.normalize('NFKC').trim(), total, tracks })
      return
    }

    // The first click may come before VK's page is ready for it.
    const more = document.querySelector('[data-testid="audiolistitems-expandbutton"]')
      ?? [...document.querySelectorAll('button, [role="button"]')].find((b) => /^(Показать все|Show all)$/.test(b.innerText.trim()))
    if (more && still % 3 === 0) more.click()
    rows.at(-1).scrollIntoView()
    window.scrollTo(0, document.documentElement.scrollHeight)
  }, 700)
})()
