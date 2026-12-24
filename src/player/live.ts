/** A radio stream: played from the local proxy or a MediaSource, without a length. */
export function isLiveStream(url: string | undefined, duration: number | null | undefined): boolean {
  if (Number(duration) > 0) return false
  return /^(blob:|https?:\/\/(127\.0\.0\.1|localhost)[:/])/i.test(url ?? '')
}
