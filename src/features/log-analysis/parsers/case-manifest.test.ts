import { describe, expect, it } from 'vitest'
import { parseCollectionLog, parseManifest } from './case-manifest'

describe('leitura de metadados do caso', () => {
  it('aceita manifesto com chaves conhecidas, preserva zero e ignora horários sem zona', () => {
    const manifest = parseManifest(JSON.stringify({
      collected_at: '2026-11-23T14:30:00Z',
      os: 'Windows 11',
      host: 'estacao-teste',
      sources: { 'events\\security.csv': { state: 'no records', count: 0, first_event: '2026-11-23 09:00' } },
      files: [{ filename: 'events/firefox.csv', state: 'success', timestamp_encoding: 'PRTime' }],
    }), 'json')
    expect(manifest).toMatchObject({
      os: 'windows', host: 'estacao-teste', collectedAt: '2026-11-23T14:30:00.000000000Z',
      sources: [
        { path: 'events/security.csv', status: 'empty', recordCount: 0, firstEvent: undefined },
        { path: 'events/firefox.csv', status: 'ok', epoch: 'firefox' },
      ],
    })
  })

  it('aceita CSV, JSON por linha e mensagens estruturadas de coleta', () => {
    expect(parseManifest('source,status,recordCount\nSystem,partial,3\nDefender,absent,0', 'csv').sources)
      .toMatchObject([{ source: 'System', status: 'partial', recordCount: 3 }, { source: 'Defender', status: 'absent', recordCount: 0 }])
    expect(parseCollectionLog([
      'Início da coleta',
      '{"source":"Sysmon","status":"access denied","message":"Acesso recusado"}',
      '2026-11-23T14:30:00Z status=error path="events/kernel.log" message="Arquivo corrompido"',
      'empty | Application | Nenhum evento exportado',
      'Mencionou eventos ausentes, sem status estruturado',
    ].join('\n'))).toMatchObject([
      { status: 'denied', source: 'Sysmon', message: 'Acesso recusado' },
      { status: 'error', path: 'events/kernel.log', message: 'Arquivo corrompido' },
      { status: 'empty', source: 'Application' },
    ])
  })

  it('não aceita nomes relativos que escapem do pacote nem JSON corrompido', () => {
    expect(parseManifest('[{"path":"../escape.json","status":"ok"}]', 'json').sources).toEqual([])
    expect(() => parseManifest('{"sources":', 'json')).toThrow('manifesto contém JSON inválido')
  })
})
