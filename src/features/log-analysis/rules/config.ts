const minute = 60_000
export const bytesPerMiB = 1024 * 1024

export const importLimits = {
  fileBytes: 16 * bytesPerMiB,
  archiveBytes: 256 * bytesPerMiB,
  expandedBytes: 256 * bytesPerMiB,
  archiveEntries: 512,
  checksumFileBytes: 256 * bytesPerMiB,
  checksumExpandedBytes: 512 * bytesPerMiB,
}

export const ruleLimits = {
  bruteForce: { minimumFailures: 5, failureWindowMs: 5 * minute, successWindowMs: 10 * minute },
  timeGap: { minimumGapMs: 6 * 60 * minute },
}

export const investigationRules = {
  windowsRdp: { enabled: true, logonType: 10 },
  windowsLockout: { enabled: true },
  windowsAccount: {
    enabled: true,
    privilegedGroupSids: ['S-1-5-32-544', 'S-1-5-32-548', 'S-1-5-32-549', 'S-1-5-32-550', 'S-1-5-32-551'],
    privilegedGroupNames: ['administrators', 'administradores', 'account operators', 'server operators', 'print operators', 'backup operators'],
  },
  windowsService: { enabled: true },
  windowsTask: { enabled: true },
  windowsPowerShell: {
    enabled: true,
    terms: [/\bencodedcommand\b/i, /\bfrombase64string\b/i, /\b(?:invoke-webrequest|invoke-restmethod)\b/i,
      /\b(?:reflection|obfuscation)\b/i, /\b(?:downloadstring|downloadfile)\b/i],
  },
  windowsDefender: { enabled: true, exclusions: /\bexclusions?\b|\bexclus[aã]o\b|\bexclus[oõ]es\b/i },
  windowsWmi: { enabled: true },
  windowsStability: { enabled: true },
  ubuntuSsh: { enabled: true, minimumFailures: 3, failureWindowMs: 5 * minute, successWindowMs: 10 * minute },
  ubuntuPrivilege: { enabled: true, hostBaseline: 8, maximumRareSuccesses: 1 },
  ubuntuAccount: { enabled: true },
  ubuntuSchedule: { enabled: true },
  ubuntuPackage: { enabled: true, windowMs: 15 * minute },
  ubuntuOom: { enabled: true },
  ubuntuModule: { enabled: true },
  browserExecution: { enabled: true, windowMs: 10 * minute, maximumDomainVisits: 1,
    minimumHistoryVisits: 5, suspiciousPath: /(?:[/\\](?:appdata[/\\]local[/\\]temp|downloads|tmp|dev[/\\]shm)[/\\])/i },
  incidentChain: { enabled: true, minimumFailures: 2, failureWindowMs: 5 * minute,
    successWindowMs: 10 * minute, stageWindowMs: 15 * minute, totalWindowMs: 45 * minute },
}

export function describeDuration(milliseconds: number) {
  const minutes = Math.floor(milliseconds / minute)
  const hours = Math.floor(minutes / 60)
  if (hours && minutes % 60) return `${hours} h ${minutes % 60} min`
  if (hours) return `${hours} h`
  return minutes ? `${minutes} min` : `${Math.floor(milliseconds / 1000)} s`
}
