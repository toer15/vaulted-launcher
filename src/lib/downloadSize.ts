/** Adaptive data amount: GB for large builds, MB for active transfers. */
export function formatDataAmount(bytes: number | null | undefined): string {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0) return 'Unknown'
  if (bytes >= 1024 ** 3) {
    const gigabytes = bytes / 1024 ** 3
    return gigabytes >= 10 ? `${gigabytes.toFixed(1)} GB` : `${gigabytes.toFixed(2)} GB`
  }
  if (bytes >= 1024 ** 2) {
    const megabytes = bytes / 1024 ** 2
    return megabytes >= 10 ? `${Math.round(megabytes)} MB` : `${megabytes.toFixed(1)} MB`
  }
  if (bytes >= 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`
  return `${Math.max(0, Math.round(bytes))} B`
}

export function formatDownloadSize(bytes: number | null | undefined): string {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes <= 0) return 'size unavailable'
  return formatDataAmount(bytes)
}

/** "1.42 GB / 6.14 GB" while a build is transferring. */
export function formatTransferProgress(
  received: number | null | undefined,
  total: number | null | undefined,
): string | null {
  if (typeof received !== 'number' || !Number.isFinite(received) || received < 0) return null
  const downloaded = formatDataAmount(received)
  if (typeof total !== 'number' || !Number.isFinite(total) || total <= 0) return downloaded
  return `${downloaded} / ${formatDataAmount(total)}`
}

/** Live ETA with seconds, e.g. "4m 12s left". */
export function formatEtaClock(seconds: number | null | undefined): string | null {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds < 0) return null
  const remaining = Math.ceil(seconds)
  if (remaining <= 1) return 'Almost done'
  if (remaining < 60) return `${remaining}s left`
  const hours = Math.floor(remaining / 3600)
  const minutes = Math.floor((remaining % 3600) / 60)
  const secs = remaining % 60
  if (hours > 0) {
    return `${hours}h ${String(minutes).padStart(2, '0')}m ${String(secs).padStart(2, '0')}s left`
  }
  return `${minutes}m ${String(secs).padStart(2, '0')}s left`
}

/** Shorter ETA for the narrow library cards. */
export function formatEtaMinutes(seconds: number | null | undefined): string | null {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds < 0) return null
  if (seconds <= 1) return 'almost done'
  if (seconds < 60) return `${Math.ceil(seconds)}s left`
  const minutes = Math.ceil(seconds / 60)
  if (minutes < 60) return `${minutes} min left`
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  return rest === 0 ? `${hours} hr left` : `${hours} hr ${rest} min left`
}

/** Live download rate, e.g. "42.3 MB/s". */
export function formatSpeed(bytesPerSecond: number | null | undefined): string | null {
  if (typeof bytesPerSecond !== 'number' || !Number.isFinite(bytesPerSecond) || bytesPerSecond <= 0) {
    return null
  }
  const megabytes = bytesPerSecond / 1024 ** 2
  if (megabytes >= 100) return `${megabytes.toFixed(0)} MB/s`
  if (megabytes >= 1) return `${megabytes.toFixed(1)} MB/s`
  return `${Math.max(1, Math.round(bytesPerSecond / 1024))} KB/s`
}
