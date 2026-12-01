import type { Build } from '../types'

export interface CompanionLaunchPayload {
  version: string
  gameVersion: string
  name: string
  folder: string
  executable: string
}

/**
 * The exact install handed to a community launcher on Play. The nested folder
 * matters: a season archive often unpacks to `.../Fortnite/Fortnite`, and the
 * launcher must be pointed at the folder that actually contains the client.
 */
export function companionLaunchPayload(build: Build): CompanionLaunchPayload | undefined {
  if (!build.executable || !build.path) return undefined
  return {
    version: build.version,
    gameVersion: build.version,
    name: build.season.label,
    folder: build.path,
    executable: build.executable,
  }
}

/**
 * True only when a saved profile points the build at a different client than
 * the one VAULTED installed. Every managed profile records its own executable,
 * so that path alone must not disable Verify & Repair.
 */
export function isCustomExecutable(
  customExecutable?: string | null,
  ownExecutable?: string | null,
): boolean {
  const normalize = (value: string) =>
    value.replace(/\//g, '\\').replace(/\\+$/, '').toLowerCase()
  const custom = normalize(String(customExecutable || '').trim())
  if (!custom) return false
  const own = normalize(String(ownExecutable || '').trim())
  return !own || custom !== own
}
