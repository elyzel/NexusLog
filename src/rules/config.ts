const minute = 60_000

export const ruleLimits = {
  bruteForce: { minimumFailures: 5, failureWindowMs: 5 * minute, successWindowMs: 10 * minute },
  timeGap: { minimumGapMs: 6 * 60 * minute },
}

export function describeDuration(milliseconds: number) {
  const minutes = Math.floor(milliseconds / minute)
  const hours = Math.floor(minutes / 60)
  if (hours && minutes % 60) return `${hours} h ${minutes % 60} min`
  if (hours) return `${hours} h`
  return minutes ? `${minutes} min` : `${Math.floor(milliseconds / 1000)} s`
}
