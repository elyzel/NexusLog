import { afterEach, describe, expect, it, vi } from 'vitest'
import type { LogEvent } from '../model/log'
import type { ImportRequest, ImportUpdate, TimeCommand } from '../model/import'
import type { InvestigationRequest, InvestigationUpdate } from '../model/investigation'
import { defaultTimeConfiguration } from '../model/temporal'
import { parseTimestamp } from '../parsers/timestamp'

class TestWorker extends EventTarget {
  posts: (ImportUpdate | InvestigationUpdate)[] = []

  postMessage(value: ImportUpdate | InvestigationUpdate) { this.posts.push(value) }

  send(data: ImportRequest | InvestigationRequest | TimeCommand) {
    this.dispatchEvent(new MessageEvent('message', { data }))
  }

  async next<T extends ImportUpdate['type']>(type: T) {
    return vi.waitFor(() => {
      const result = this.posts.filter((value): value is Extract<ImportUpdate, { type: T }> => 'type' in value && value.type === type).at(-1)
      if (!result) throw new Error('Resposta pendente: ' + type)
      return result
    })
  }

  detail(id: string): LogEvent | undefined {
    this.send({ kind: 'detail', token: 911, id, minutes: 5, viewId: 0 })
    const result = this.posts.at(-1)
    if (result && 'kind' in result && result.kind === 'detail') return result.detail?.event
  }
}

async function createWorker() {
  vi.resetModules()
  const worker = new TestWorker()
  vi.stubGlobal('self', worker)
  await import('./import.worker')
  return worker
}

const file = (name: string, rows: string[]) => new File(['timestamp,channel,eventId,host,user\n' + rows.join('\n')], name)
const tz = (origin: string) => ({ ...defaultTimeConfiguration, origin })

afterEach(() => vi.unstubAllGlobals())

describe('barreira temporal no worker', () => {
  it('bloqueia consultas antes da confirmação e converte somente timestamps sem fuso', async () => {
    const worker = await createWorker()
    worker.send({ file: file('security.csv', [
      '" 2026-12-03 22:40:00 ",Security,4624,host-demo,teste',
      '2026-12-03T22:40:00+02:00,Security,4624,host-demo,teste',
      'impossível,Security,4624,host-demo,teste',
      ',Security,4624,host-demo,teste',
    ]), timeZone: null })
    const { profile } = await worker.next('temporal-required')
    expect(profile).toMatchObject({ total: 4, files: 1, local: 1, explicit: 1, absolute: 1, invalid: 1, missing: 1 })
    expect(worker.detail('1')).toBeUndefined()
    expect(worker.posts.at(-1)).toMatchObject({ kind: 'failure' })
    worker.send({ temporal: 'apply', token: 1, configuration: defaultTimeConfiguration })
    expect(await worker.next('temporal-error')).toHaveProperty('token', 1)
    expect(worker.posts.some((message) => 'type' in message && message.type === 'ready')).toBe(false)
    worker.send({ temporal: 'preview', token: 2, configuration: tz('America/Sao_Paulo') })
    expect((await worker.next('temporal-preview')).preview.samples[0]).toMatchObject({
      original: ' 2026-12-03 22:40:00 ', dateChanged: true, offset: '-03:00', utc: '2026-12-04T01:40:00.000000000Z',
    })
    worker.send({ temporal: 'apply', token: 3, configuration: tz('America/Sao_Paulo') })
    const first = await worker.next('ready')
    expect(first.report).toMatchObject({ start: '2026-12-03T20:40:00.000000000Z', end: '2026-12-04T01:40:00.000000000Z' })
    expect(worker.detail('1')).toMatchObject({ tsOriginal: ' 2026-12-03 22:40:00 ', timeZoneApplied: 'America/Sao_Paulo', tzAssumed: true })
    expect(worker.detail('2')).toMatchObject({ tsUtc: '2026-12-03T20:40:00.000000000Z', timeZoneOriginal: '+02:00', tzAssumed: false })
    worker.send({ temporal: 'apply', token: 4, configuration: tz('UTC') })
    expect((await worker.next('ready')).report.end).toBe('2026-12-03T22:40:00.000000000Z')
    expect(worker.detail('1')).toMatchObject({ timeZoneApplied: 'UTC', tsOriginal: ' 2026-12-03 22:40:00 ' })
    expect(worker.detail('2')?.tsUtc).toBe('2026-12-03T20:40:00.000000000Z')
  })

  it('dispensa o assistente para instantes absolutos ou horários inválidos e incompletos', async () => {
    const worker = await createWorker()
    worker.send({ file: file('security.csv', [
      '2026-12-03T22:40:00Z,Security,4624,host-demo,teste',
      '2026-12-03,Security,4624,host-demo,teste',
      '2026-11-31 09:00:00,Security,4624,host-demo,teste',
    ]), timeZone: null })
    expect((await worker.next('ready')).temporal?.profile).toMatchObject({ absolute: 1, local: 0, invalid: 1, incomplete: 1 })
    expect(worker.posts.some((message) => 'type' in message && message.type === 'temporal-required')).toBe(false)
  })

  it('aplica fusos individuais a arquivos com o mesmo nome e ordena os eventos em UTC', async () => {
    const worker = await createWorker()
    worker.send({ file: file('eventos.csv', ['2026-12-03 09:00:00,Security,4624,servidor-a,teste']),
      additionalFiles: [file('eventos.csv', ['2026-12-03 10:00:00,Security,4624,servidor-b,teste'])], timeZone: null })
    const { profile } = await worker.next('temporal-required')
    expect(profile.sources).toMatchObject([{ host: 'servidor-a', count: 1 }, { host: 'servidor-b', count: 1 }])
    const [a, b] = profile.sources
    const configuration = { ...defaultTimeConfiguration, application: 'sources', zones: {
      [a.id]: 'America/Sao_Paulo', [b.id]: 'Europe/London',
    } } as const
    worker.send({ temporal: 'apply', token: 2, configuration })
    const { report } = await worker.next('ready')
    expect(report).toMatchObject({ start: '2026-12-03T10:00:00.000000000Z', end: '2026-12-03T12:00:00.000000000Z' })
    expect(report.collection?.sources).toMatchObject([
      { path: '1 - eventos.csv', firstEvent: '2026-12-03T12:00:00.000000000Z' },
      { path: '2 - eventos.csv', firstEvent: '2026-12-03T10:00:00.000000000Z' },
    ])
  })

  it('exige uma decisão para sobreposição e lacuna de horário de verão', async () => {
    const worker = await createWorker()
    worker.send({ file: file('security.csv', [
      '2026-11-01 01:30:00,Security,4624,host-demo,teste',
      '2026-03-08 02:30:00,Security,4624,host-demo,teste',
      '2026-07-20 12:00:00,Security,4624,host-demo,teste',
    ]), timeZone: null })
    await worker.next('temporal-required')
    const configuration = tz('America/New_York')
    worker.send({ temporal: 'preview', token: 1, configuration })
    expect((await worker.next('temporal-preview')).preview).toMatchObject({
      ambiguous: 1, nonexistent: 1, resolved: 1, samples: [
        { status: 'ambiguous', utc: null }, { status: 'nonexistent', utc: null }, { offset: '-04:00', utc: '2026-07-20T16:00:00.000000000Z' },
      ],
    })
    worker.send({ temporal: 'apply', token: 2, configuration })
    expect((await worker.next('temporal-error')).message).toContain('ambíguos ou inexistentes')
    worker.send({ temporal: 'apply', token: 3, configuration: { ...configuration, overlap: 'later', excludeGaps: true } })
    expect((await worker.next('ready')).temporal?.preview.resolved).toBe(2)
    expect(worker.detail('1')).toMatchObject({ timeStatus: 'ambiguous', tsUtc: '2026-11-01T06:30:00.000000000Z', timeOffset: '-05:00' })
    expect(worker.detail('2')).toMatchObject({ timeStatus: 'nonexistent', tsUtc: null, tsOriginal: '2026-03-08 02:30:00' })
    expect(parseTimestamp('2018-12-03 10:00:00', 'America/Sao_Paulo').offset).toBe('-02:00')
  })
})
