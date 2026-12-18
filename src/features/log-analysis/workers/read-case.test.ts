import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { crc32 } from 'node:zlib'
import { describe, expect, it, vi } from 'vitest'
import { summarizeEvents } from '../analysis/analyze'
import { correlateDomainCredentialReuse } from '../analysis/domain-credential-reuse'
import { createInvestigation } from '../analysis/investigate'
import type { ImportUpdate } from '../model/import'
import { emptyFilters } from '../model/investigation'
import { readZipDirectory, readZipEntry } from '../parsers/case-zip'
import { importLimits } from '../rules/config'
import { checkFile } from './check-file'
import { loadCase } from './read-case'

const fixturePath = new URL('../../../../fixtures/analysis/fase1-caso-ficticio.zip', import.meta.url)

function loadFixture() {
  return new Uint8Array(readFileSync(fixturePath))
}

async function importCase(file: File) {
  const updates: ImportUpdate[] = []
  await checkFile({ file, timeZone: null }, (update) => updates.push(update))
  return { updates, result: updates.at(-1) }
}

function storedZip(files: ReadonlyMap<string, string>) {
  const records: Uint8Array<ArrayBuffer>[] = []
  const index: Buffer<ArrayBuffer>[] = []
  let offset = 0
  for (const [path, contents] of files) {
    const name = Buffer.from('Caso/' + path)
    const data = Buffer.from(contents)
    const crc = crc32(data)
    const record = Buffer.alloc(30)
    record.writeUInt32LE(0x04034b50, 0)
    record.writeUInt16LE(20, 4)
    record.writeUInt32LE(crc, 14)
    record.writeUInt32LE(data.length, 18)
    record.writeUInt32LE(data.length, 22)
    record.writeUInt16LE(name.length, 26)
    records.push(record, name, data)
    const header = Buffer.alloc(46)
    header.writeUInt32LE(0x02014b50, 0)
    header.writeUInt16LE(20, 6)
    header.writeUInt32LE(crc, 16)
    header.writeUInt32LE(data.length, 20)
    header.writeUInt32LE(data.length, 24)
    header.writeUInt16LE(name.length, 28)
    header.writeUInt32LE(offset, 42)
    index.push(header, name)
    offset += record.length + name.length + data.length
  }
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(files.size, 8)
  end.writeUInt16LE(files.size, 10)
  end.writeUInt32LE(index.reduce((sum, part) => sum + part.length, 0), 12)
  end.writeUInt32LE(offset, 16)
  return new File([...records, ...index, end], 'caso.zip')
}

const sumsPath = '00_manifest/SHA256SUMS.txt'
const rawPath = '03_raw/artifacts/aquisição.evtx'

function harvestFiles() {
  const failed = { TimeCreatedUtc: '2026-11-23T12:01:00Z', Platform: 'Ubuntu', LogName: 'Authentication',
    ProviderName: 'sshd', MachineName: 'srv-demo', Message: 'Failed password for demo from 192.0.2.20 port 3030 ssh2' }
  const events = [failed, failed, failed,
    { ...failed, TimeCreatedUtc: '2026-11-23T12:02:00Z', Message: 'Accepted password for demo from 192.0.2.20 port 3030 ssh2' }]
  const csv = [Object.keys(failed).join(';'), ...events.map((event) => Object.values(event).join(';'))].join('\r\n')
  return new Map([
    ['00_manifest/case.json', JSON.stringify({ CaseId: 'INC-1', CaseName: 'Caso SSH', Platform: 'Ubuntu', OS: 'Unix',
      Host: 'srv-demo', Status: 'Parcial', StartedUtc: '2026-11-23T13:00:00Z', EndedUtc: '2026-11-23T13:01:00Z',
      RequestedStartUtc: '2026-11-23T12:00:00Z', RequestedEndUtc: '2026-11-23T13:00:00Z', Steps: [
        { Phase: 'Eventos', Source: 'Authentication', Status: 'Concluído', Detail: '4 evento(s)' },
        { Phase: 'Eventos', Source: 'Kernel', Status: 'Falhou', Detail: 'Acesso negado' },
        { Phase: 'Eventos', Source: 'PackageManagement', Status: 'Vazio', Detail: '0 evento(s)' },
        { Phase: 'Voláteis', Source: 'processos', Status: 'Concluído', Files: ['01_volatile/processos.json'] },
      ] })],
    ['00_manifest/log-coverage.json', JSON.stringify([{ Channel: 'Authentication', Enabled: true,
      OldestEventUtc: '2026-11-23T12:01:00Z', OldestAfterRequestedStart: true, Records: 800 }])],
    ['01_volatile/processos.json', JSON.stringify({ CapturedUtc: '2026-11-23T13:00:04Z', Data: [{ Pid: 42, Name: 'sshd' }] })],
    ['01_volatile/softwares.json', JSON.stringify({ CapturedUtc: '2026-11-23T13:00:04Z', Data: [
      { DisplayName: 'Editor Demo', DisplayVersion: '2.4.1', Scope: 'User', RegistrySource: 'Offline', UserSid: 'S-1-5-21-42-1001' },
      { DisplayName: 'Leitor Demo', DisplayVersion: null },
    ] })],
    ['01_volatile/unit-files.json', JSON.stringify({ CapturedUtc: '2026-11-23T13:00:03Z', Data: ['demo.service'] })],
    ['02_events/events.json', JSON.stringify(events)],
    ['02_events/events.csv', csv],
    ['04_report/timeline.csv', csv],
    ['02_events/browser-downloads.json', JSON.stringify([{ TimeCreatedUtc: '2026-11-23T12:12:00Z', Browser: 'Firefox',
      Url: 'https://example.test/file', Target: '/home/demo/Downloads/file' }])],
    ['02_events/browser-downloads.csv', 'TimeCreatedUtc;Browser;Url;Target\n2026-11-23T12:12:00Z;Firefox;https://example.test/file;/home/demo/Downloads/file'],
    [rawPath, 'Dados brutos fora da série de eventos consolidada.'],
  ])
}

function addSums(files: Map<string, string>) {
  const lines = Array.from(files, ([path, text]) => `${createHash('sha256').update(text).digest('hex')}  ${path}`)
  files.set(sumsPath, lines.join('\n') + '\n')
}

describe('importação de pacote de caso', () => {
  it('cruza a falha da estação com a última troca válida do controlador em ZIPs verificados do mesmo caso', async () => {
    const files = harvestFiles()
    const stationPath = '02_events/credential-reuse-signals.json'
    const failure = { Channel: 'Security', Host: 'PC-DEMO.lab.test', EventId: 4625,
      RecordId: '10', TimeUtc: '2026-11-23T12:01:00.0000005Z' }
    const signal = { Priority: 'Media', Account: 'svc-demo', Domain: 'LAB', Origin: 'PC-DEMO', LogonType: 3,
      FailureCount: 3, RepositoryContext: 'Indicadores presentes', StoreReferences: [1],
      Evidence: [failure, { ...failure, RecordId: '11', TargetSid: 'S-1-5-21-1-2-3-9000' },
        { ...failure, RecordId: '12', TimeUtc: '2026-11-23T12:00:59.0000000Z' }] }
    files.set(stationPath, JSON.stringify({ SchemaVersion: 1, ComputerName: 'PC-DEMO', Signals: [signal] }))
    addSums(files)

    const dcPath = '02_events/domain-password-changes.json'
    const dcManifest = { CaseId: 'INC-1', Host: 'DC-DEMO', Platform: 'Windows', Steps: [] }
    const change = { Channel: 'Security', Host: 'DC-DEMO.lab.test', EventId: 4724, RecordId: '100',
      TimeUtc: '2026-11-23T12:01:00.0000001Z', Account: 'svc-demo', Domain: 'LAB', TargetSid: 'S-1-5-21-1-2-3-1000' }
    const controller = new Map([
      ['00_manifest/case.json', JSON.stringify(dcManifest)],
      ['00_manifest/tool-info.json', '{"Tool":"LogHarvest"}'],
      [dcPath, JSON.stringify({ SchemaVersion: 1, CaseId: 'INC-1', ComputerName: 'DC-DEMO', Changes: [
        { ...change, EventId: 4723, RecordId: '99', TimeUtc: '2026-11-23T12:01:00Z' },
        change, { ...change, RecordId: '101', TimeUtc: '2026-11-23T12:01:00.0000006Z' },
      ] })],
    ])
    addSums(controller)

    const station = await loadCase(storedZip(files), null, () => {})
    const dc = await loadCase(storedZip(controller), null, () => {})
    expect(dc.collection.domainPasswordChanges).toHaveLength(1)
    const result = correlateDomainCredentialReuse({ ...station.collection, domainPasswordChanges: dc.collection.domainPasswordChanges })
    expect(result?.credentialReuse?.[0].signals).toMatchObject([
      { priority: 'Alta', evidence: [{ recordId: '10', matchBasis: 'DomainAndAccount',
        change: { eventId: 4724, recordId: '100', host: 'DC-DEMO.lab.test', source: 'DomainController', sourcePath: dcPath } }] },
      { priority: 'Media', evidence: [{ recordId: '11' }, { recordId: '12' }] },
    ])
    const separate = dc.collection.domainPasswordChanges?.map((artifact) => ({ ...artifact, caseId: 'INC-OUTRO' }))
    const isolated = correlateDomainCredentialReuse({ ...station.collection, domainPasswordChanges: separate })
    expect(isolated?.credentialReuse).toEqual(station.collection.credentialReuse)
    controller.delete(sumsPath)
    const unverified = await loadCase(storedZip(controller), null, () => {})
    expect(unverified.collection.domainPasswordChanges).toBeUndefined()
  })

  it('importa sinais de credenciais verificados sem criar eventos na linha do tempo', async () => {
    const files = harvestFiles()
    const path = '02_events/credential-reuse-signals.json'
    const time = '2026-11-23T12:01:00Z'
    const signal = {
      Priority: 'Media', Account: 'svc-demo', Origin: 'pc-demo', LogonType: 5, FailureCount: 1,
      RepositoryContext: 'Indicadores presentes', StoreReferences: [1],
      Evidence: [{ Host: 'pc-demo', EventId: 4625, RecordId: '9007199254740993', TimeUtc: time }],
      Password: 'FIELD_NOT_ALLOWED',
    }
    files.set(path, JSON.stringify({ SchemaVersion: 1, ComputerName: 'pc-demo', Signals: [signal, {
      ...signal, Priority: 'Inconclusivo', Origin: '',
    }] }))
    addSums(files)

    const baseline = await loadCase(storedZip(harvestFiles()), null, () => {})
    const { batch, collection } = await loadCase(storedZip(files), null, () => {})
    expect(batch.events).toEqual(baseline.batch.events)
    expect(collection.credentialReuse).toEqual([expect.objectContaining({ path, machine: 'pc-demo', signals: [
      expect.objectContaining({ priority: 'Media', origin: 'pc-demo', evidence: [
        { host: 'pc-demo', eventId: 4625, recordId: '9007199254740993', timeUtc: time },
      ] }),
      expect.objectContaining({ priority: 'Inconclusivo', origin: '' }),
    ] })])
    expect(JSON.stringify(collection.credentialReuse)).not.toContain('FIELD_NOT_ALLOWED')
    expect(collection.sources).toContainEqual(expect.objectContaining({ path, status: 'ok', recordCount: 2 }))

    files.set(path, JSON.stringify({ SchemaVersion: 99, ComputerName: 'pc-demo', Signals: [] }))
    files.delete(sumsPath)
    addSums(files)
    const invalid = await loadCase(storedZip(files), null, () => {})
    expect(invalid.collection.credentialReuse).toBeUndefined()
    expect(invalid.collection.sources).toContainEqual(expect.objectContaining({ path, status: 'error' }))
  })

  it('lê ZIP por fatias e mantém as outras fontes quando uma entrada falha', async () => {
    const file = new File([loadFixture()], 'caso-ficticio.zip')
    const wholeFile = vi.spyOn(file, 'arrayBuffer')
    const { result, updates } = await importCase(file)

    expect(wholeFile).not.toHaveBeenCalled()
    const progress = updates.flatMap((update) => update.type === 'progress' ? [update.percent] : [])
    expect(progress[0]).toBe(12)
    expect(progress.at(-1)).toBeGreaterThan(90)
    expect(progress).toEqual([...progress].sort((a, b) => a - b))
    expect(result?.type).toBe('ready')
    if (result?.type !== 'ready') throw new Error(JSON.stringify(result))

    const { report } = result
    expect(report.eventCount).toBe(11)
    expect(report.findings.some(({ ruleId }) => ruleId === 'cleared-logs')).toBe(true)
    expect(Object.values(report.evidence).find((event) => event.eventId === '1102')?.rawRef)
      .toEqual({ path: 'events/windows/rdp-security-system.csv', row: 5 })
    expect(report.collection?.collectedAt).toBe('2026-11-23T14:30:00.000000000Z')
    expect(report.collection?.sources).toEqual(expect.arrayContaining([
      expect.objectContaining({ source: 'Security', status: 'ok', recordCount: 2, host: 'estacao-pinheiro' }),
      expect.objectContaining({ source: 'sshd', status: 'ok', recordCount: 3, os: 'ubuntu',
        firstEvent: '2026-11-23T12:01:00.000000000Z', lastEvent: '2026-11-23T12:02:00.000000000Z' }),
      expect.objectContaining({ source: 'Application', status: 'empty', recordCount: 0 }),
      expect.objectContaining({ source: 'Defender', status: 'absent', recordCount: 0 }),
      expect.objectContaining({ source: 'Sysmon', status: 'denied', message: expect.stringContaining('permissão') }),
      expect.objectContaining({ source: 'Firefox', status: 'ok', recordCount: 1 }),
      expect.objectContaining({ path: 'events/windows/broken.json', status: 'error', message: expect.stringContaining('JSON inválido') }),
    ]))
    expect(report.collection?.snapshots).toMatchObject([{
      kind: 'processes', os: 'ubuntu', host: 'srv-ipe', collectedAt: '2026-11-23T14:30:00.000000000Z',
      createdAt: '2026-11-23T12:00:00.000000000Z', fields: { pid: 402 },
      rawRef: { path: 'inventory/ubuntu/processes.json', row: 1 },
    }])
  })

  it('aplica limites de pacote e de tamanho expandido', async () => {
    const file = new File([loadFixture()], 'caso-ficticio.zip')
    vi.spyOn(file, 'size', 'get').mockReturnValue(importLimits.archiveBytes + 1)
    expect((await importCase(file)).result).toEqual({ type: 'error', message: expect.stringContaining('limite de tamanho do pacote') })

    const limit = importLimits.expandedBytes
    importLimits.expandedBytes = 1
    try {
      const { result } = await importCase(new File([loadFixture()], 'limite.zip'))
      expect(result).toMatchObject({ type: 'ready', report: {
        eventCount: 0, collection: { sources: expect.arrayContaining([expect.objectContaining({
          status: 'error', message: expect.stringContaining('limite total'),
        })]) },
      } })
    } finally {
      importLimits.expandedBytes = limit
    }
  })

  it('verifica CRC e limita a saída real de uma entrada Deflate', async () => {
    const file = new File([loadFixture()], 'caso-ficticio.zip')
    const { entries, directoryOffset } = await readZipDirectory(file)
    const entry = entries.find(({ path }) => path === '00_manifest/manifest.json')!
    expect(entry.method).toBe(8)
    await expect(readZipEntry(file, { ...entry, crc: (entry.crc ^ 1) >>> 0 }, directoryOffset)).rejects.toThrow('corrompidos')
    await expect(readZipEntry(file, { ...entry, size: 1 }, directoryOffset)).rejects.toThrow('corrompidos')
    await expect(readZipEntry(file, { ...entry, size: importLimits.fileBytes + 1 }, directoryOffset)).rejects.toThrow('16 MiB')
  })

  it('informa ZIP inválido antes de tentar processar arquivos internos', async () => {
    const { result } = await importCase(new File(['não é ZIP'], 'corrompido.zip'))
    expect(result).toMatchObject({ type: 'error', message: expect.stringContaining('ZIP inválido') })
  })
})

describe('ZIP forense do LogsHarvest', () => {
  it('identifica as origens dos processos e mantém separado um PID reutilizado', async () => {
    const files = harvestFiles()
    files.set('00_manifest/case.json', JSON.stringify({ CaseId: 'PROC', Platform: 'Windows', Host: 'pc-teste', Steps: [] }))
    const event = { TimeCreatedUtc: '2026-11-23T12:04:00Z', Platform: 'Windows', LogName: 'Security', EventId: 4688, MachineName: 'PC-TESTE' }
    files.set('02_events/events.json', JSON.stringify([
      { ...event, Image: 'C:/Lab/Editor.exe', ProcessId: 42 },
      { ...event, Image: 'C:\\Lab\\Reuso.exe', ProcessId: 49 },
      { ...event, Image: 'C:\\Lab\\SoEvento.exe', ProcessId: 50 },
    ]))
    files.set('01_volatile/processos.json', JSON.stringify({ CapturedUtc: '2026-11-23T13:00:04Z', Data: [
      { Name: 'Editor.exe', ExecutablePath: 'c:\\lab\\editor.exe', ProcessId: 42, ParentProcessId: 3, CreationDate: '2026-11-23T12:03:00Z' },
      { Name: 'Reuso.exe', ExecutablePath: 'C:\\Lab\\Reuso.exe', ProcessId: 49, CreationDate: '2026-11-23T12:08:00Z' },
      { Name: 'SemCaminho', ProcessId: 0 },
    ] }))
    const { batch, collection } = await loadCase(storedZip(files), null, () => {})
    const { respond } = createInvestigation(batch.events, { ...summarizeEvents(batch), collection })
    respond({ kind: 'view', token: 1, filters: { ...emptyFilters, period: [Date.parse('2026-11-23T12:00:00Z'), Date.parse('2026-11-23T12:10:00Z')] }, sequence: null })
    const query = { kind: 'entities', token: 2, viewId: 1, offset: 0, limit: 16, type: 'process' } as const
    expect(respond({ ...query, search: '' })).toMatchObject({ page: { total: 5, items: expect.arrayContaining([
      expect.objectContaining({ label: expect.stringContaining('Editor.exe'), count: 1, inventoryCount: 1 }),
      expect.objectContaining({ label: expect.stringContaining('SemCaminho · PID 0'), count: 0, inventoryCount: 1 }),
      expect.objectContaining({ label: expect.stringContaining('SoEvento.exe'), count: 1 }),
    ]) } })
    expect(respond({ ...query, search: 'reuso' })).toMatchObject({ page: { total: 2, items: [{ count: 1 }, { count: 0, inventoryCount: 1 }] } })
    const result = respond({ ...query, search: 'editor' })
    const editor = result?.kind === 'entities' && result.page?.items[0]
    if (!editor) throw new Error('Processo Editor ausente')
    expect(respond({ kind: 'entity', token: 3, viewId: 1, entity: editor, offset: 0, limit: 16, relationOffset: 0 })).toMatchObject({
      history: { rows: { total: 1 }, inventory: { total: 1, items: [{ path: '01_volatile/processos.json',
        detail: expect.stringContaining('PID pai 3') }] } },
    })
  })

  it('interpreta processos de inventários Ubuntu armazenados como linhas de ps', async () => {
    const files = harvestFiles()
    files.set('01_volatile/processos.json', JSON.stringify({ CapturedUtc: '2026-11-23T13:00:04Z', Data: [
      'USER PID PPID STARTED COMMAND', 'demo 341 120 Mon Nov 23 12:01:00 2026  \\_ app-demo',
    ] }))
    const { batch, collection } = await loadCase(storedZip(files), null, () => {})
    const { respond } = createInvestigation(batch.events, { ...summarizeEvents(batch), collection })
    respond({ kind: 'view', token: 1, filters: emptyFilters, sequence: null })
    expect(respond({ kind: 'entities', token: 2, viewId: 1, offset: 0, limit: 16, type: 'process', search: '' })).toMatchObject({
      page: { total: 1, items: [{ label: 'app-demo · PID 341 · srv-demo', count: 0, inventoryCount: 1 }] },
    })
  })

  it('indica administradores confirmados por SID e expõe os membros de cada grupo', async () => {
    const files = harvestFiles()
    files.set('02_events/events.json', '[]')
    const snapshot = (Data: unknown[]) => JSON.stringify({ CapturedUtc: '2026-11-23T13:00:04Z', Data })
    const sid = (id: number) => `S-1-5-21-42-${id}`
    const group = (Name: string, SID: string, Members: unknown[], MembershipStatus = 'Completa') => ({ Name, SID, Members, MembershipStatus })
    const member = (Name: string, SID: string, ObjectClass = 'User') => ({ Name, SID, ObjectClass })
    files.set('01_volatile/usuarios-locais.json', snapshot([
      { Name: 'direta', SID: sid(1001) }, { Name: 'indireta', SID: sid(1002) }, { Name: 'comum', SID: sid(1003) },
    ]))
    files.set('01_volatile/grupos-locais.json', snapshot([
      group('Administradores', 'S-1-5-32-544', [member('direta', sid(1001)), member('Suporte', sid(2001), 'Group'),
        member('DOMINIO\\Grupo remoto', 'S-1-5-21-43-2002', 'Grupo'),
        member('DOMINIO\\conta-remota', 'S-1-5-21-43-1005', 'Usuário')], 'Parcial'),
      group('Suporte', sid(2001), [member('indireta', sid(1002)), member('Administradores', 'S-1-5-32-544', 'Group')]),
      group('Geral', sid(2003), [member('comum', sid(1003))]),
    ]))
    const { batch, collection } = await loadCase(storedZip(files), null, () => {})
    const { respond } = createInvestigation(batch.events, { ...summarizeEvents(batch), collection })
    respond({ kind: 'view', token: 1, filters: emptyFilters, sequence: null })
    const query = { kind: 'entities', token: 2, viewId: 1, offset: 0, limit: 16, search: '' } as const
    expect(respond({ ...query, type: 'user' })).toMatchObject({ page: { total: 4, items: [
      { label: 'direta', localAccount: true, administratorHosts: ['srv-demo'] },
      { label: 'DOMINIO\\conta-remota', administratorHosts: ['srv-demo'] },
      { label: 'indireta', localAccount: true, administratorHosts: ['srv-demo'] },
      { label: 'comum', localAccount: true },
    ] } })
    const common = respond({ ...query, type: 'user', search: 'comum' })
    if (common?.kind !== 'entities') throw new Error('Resposta inesperada da consulta de entidades.')
    expect(common.page?.items[0]).not.toHaveProperty('administratorHosts')
    expect(respond({ kind: 'entity', token: 3, viewId: 1, offset: 0, limit: 16, relationOffset: 0,
      entity: { kind: 'group', key: JSON.stringify(['srv-demo', 's-1-5-32-544']), label: 'Administradores' },
    })).toMatchObject({ history: { inventory: { total: 5, items: expect.arrayContaining([
      expect.objectContaining({ detail: expect.stringContaining('Leitura parcial') }),
      expect.objectContaining({ detail: expect.stringContaining('Grupo remoto') }),
    ]) } } })
  })

  it('separa discos presentes e histórico de armazenamento e preserva a data observada', async () => {
    const files = harvestFiles()
    const snapshot = (Data: unknown[]) => JSON.stringify({ CapturedUtc: '2026-11-23T13:00:04Z', Data })
    files.set('01_volatile/discos-presentes.json', snapshot([{ Name: 'SSD interno', SizeBytes: 256e9, BusType: 'NVMe' }]))
    files.set('01_volatile/historico-armazenamento.json', snapshot([
      { Name: 'Pendrive', DeviceInstanceId: 'USBSTOR\\Disk\\Demo', ObservationKind: 'LastArrival', Present: false,
        ObservedUtc: '2026-11-23T12:10:00Z', Source: 'DEVPKEY_Device_LastArrivalDate' },
      { Name: 'Disco externo', DeviceInstanceId: 'SCSI\\Disk\\Demo', ObservationKind: 'Recognized',
        ObservedUtc: '2026-11-23T12:20:00Z', Source: 'Security/6416', RecordId: 10 },
      { Name: 'Dispositivo conhecido', ObservationKind: 'Registered', Source: 'Registro USBSTOR' },
    ]))
    const { batch, collection } = await loadCase(storedZip(files), null, () => {})
    const { respond } = createInvestigation(batch.events, { ...summarizeEvents(batch), collection })
    respond({ kind: 'view', token: 1, filters: emptyFilters, sequence: null })
    const query = { kind: 'inventory', token: 2, viewId: 1, offset: 0, limit: 16, search: '', sort: 'time' } as const
    expect(respond({ ...query, type: 'storage' })).toMatchObject({ page: { total: 1, items: [{ name: 'SSD interno' }] } })
    const result = respond({ ...query, type: 'storageHistory' })
    expect(result).toMatchObject({ page: { total: 3, items: [
      { name: 'Disco externo', item: { observedAt: '2026-11-23T12:20:00.000000000Z', fields: { Source: 'Security/6416', RecordId: 10 } } },
      { name: 'Pendrive', item: { observedAt: '2026-11-23T12:10:00.000000000Z', fields: { Present: false } } },
      { name: 'Dispositivo conhecido', item: { observedAt: undefined } },
    ] } })

    const period = [Date.parse('2026-11-23T12:00:00Z'), Date.parse('2026-11-23T12:15:00Z')] as const
    respond({ kind: 'view', token: 3, filters: { ...emptyFilters, period }, sequence: null })
    const storage = { kind: 'storage', viewId: 3, token: 4, offset: 0, limit: 16,
      filters: { search: '', bus: '', source: '', observation: '' } } as const
    expect(respond({ ...storage, type: 'history' })).toMatchObject({ page: { total: 2, items: [
      { name: 'Pendrive' }, { name: 'Dispositivo conhecido' },
    ] } })
    expect(respond({ ...storage, type: 'disk' })).toMatchObject({ page: { total: 1, items: [{ name: 'SSD interno' }] } })
    const audit = respond({ ...storage, viewId: 1, type: 'history' })
    expect(audit).toMatchObject({ page: null })
  })

  it('mostra perfis de domínio do Windows como usuários observados no inventário', async () => {
    const files = harvestFiles()
    files.set('02_events/events.json', '[]')
    files.set('01_volatile/perfis-usuarios.json', JSON.stringify({ CapturedUtc: '2026-11-23T13:00:04Z', Data: [
      { Name: 'ana.perfil', Domain: 'LAB', SID: 'S-1-5-21-42-1001', AccountType: 'Domain', ProfilePath: 'C:\\Users\\ana.perfil', AccountCreatedUtc: '2021-05-10T14:30:00Z', AccountCreationSource: 'ActiveDirectory/whenCreated' },
      { Name: 'local.perfil', Domain: 'HOST', SID: 'S-1-5-21-42-1003', AccountType: 'Local', AccountCreatedUtc: '2022-08-12T12:15:00Z', AccountCreationSource: 'Security/4720', AccountCreationRecordId: 123 },
      { Name: null, Domain: null, SID: 'S-1-5-21-42-1002', AccountType: 'Unresolved', ProfilePath: 'C:\\Users\\offline' },
    ] }))
    const { batch, collection } = await loadCase(storedZip(files), null, () => {})
    const { respond } = createInvestigation(batch.events, { ...summarizeEvents(batch), collection })
    respond({ kind: 'view', token: 1, filters: emptyFilters, sequence: null })
    const result = respond({ kind: 'entities', token: 2, viewId: 1, type: 'user', offset: 0, limit: 16, search: '' })
    if (result?.kind !== 'entities') throw new Error('Resposta inesperada da consulta de entidades.')
    expect(result.page?.items).toEqual(expect.arrayContaining([
      expect.objectContaining({ label: 'LAB\\ana.perfil', count: 0, inventoryCount: 1 }),
      expect.objectContaining({ label: 'S-1-5-21-42-1002', count: 0, inventoryCount: 1 }),
    ]))
    expect(result.page?.items.find((item) => item.label === 'LAB\\ana.perfil')?.localAccount).not.toBe(true)
    expect(collection.snapshots.filter((item) => item.kind === 'perfis-usuarios').map((item) => item.createdAt)).toEqual([
      '2021-05-10T14:30:00.000000000Z', '2022-08-12T12:15:00.000000000Z', undefined,
    ])
  })

  it('apresenta discos, partições sem montagem e volumes estruturados do Ubuntu', async () => {
    const files = harvestFiles()
    const snapshot = (Data: unknown[]) => JSON.stringify({ CapturedUtc: '2026-11-23T13:00:04Z', Data })
    files.set('01_volatile/discos-presentes.json', snapshot([{ Name: '/dev/sdb', DevicePath: '/dev/sdb', BusType: 'usb', SizeBytes: 512e9 }]))
    files.set('01_volatile/particoes.json', snapshot([{ Name: '/dev/sdb1', ParentDisk: 'sdb', MountPoint: null, FileSystem: 'ext4' }]))
    files.set('01_volatile/armazenamento.json', snapshot([{ Name: '/', DevicePath: '/dev/sda1', FileSystem: 'ext4', TotalSize: 256e9 }]))
    const { batch, collection } = await loadCase(storedZip(files), null, () => {})
    const { respond } = createInvestigation(batch.events, { ...summarizeEvents(batch), collection })
    respond({ kind: 'view', token: 1, filters: emptyFilters, sequence: null })
    const query = { kind: 'storage', token: 2, viewId: 1, offset: 0, limit: 16,
      filters: { search: '', bus: '', source: '', observation: '' } } as const
    expect(respond({ ...query, type: 'disk' })).toMatchObject({ page: { items: [{ name: '/dev/sdb', bus: 'USB' }] } })
    expect(respond({ ...query, type: 'partition', filters: { ...query.filters, search: 'sdb' } })).toMatchObject({
      page: { items: [{ name: '/dev/sdb1', item: { fields: { MountPoint: null, ParentDisk: 'sdb' } } }] },
    })
    expect(respond({ ...query, type: 'volume' })).toMatchObject({
      page: { items: [{ name: '/', item: { fields: { FileSystem: 'ext4', TotalSize: 256e9 } } }] },
    })
  })

  it('mantém inventários fora da janela e filtra grupos e IP de pacotes Ubuntu', async () => {
    const files = harvestFiles()
    const snapshot = (Data: unknown[]) => JSON.stringify({ CapturedUtc: '2026-11-23T13:05:00Z', Data })
    files.set('01_volatile/usuarios.json', snapshot([{ Name: 'operador', Uid: '1000' }]))
    files.set('01_volatile/grupos.json', snapshot([{ Name: 'operadores', Gid: '1000' }]))
    files.set('01_volatile/conexoes.json', snapshot(['tcp ESTAB 0 0 [2001:db8::8]:22 192.0.2.16:5000']))
    files.set('01_volatile/rede.json', snapshot([{ Name: 'eth0', IPv4Address: ['198.51.100.12'] }]))
    files.set('01_volatile/historico-armazenamento.json', snapshot([
      { Name: 'USB teste', Source: 'Journal do kernel', BusType: 'USB', ObservationKind: 'LinuxUsbAttached', ObservedUtc: '2026-11-23T12:10:00Z' },
    ]))
    const { batch, collection } = await loadCase(storedZip(files), null, () => {})
    const { respond } = createInvestigation(batch.events, { ...summarizeEvents(batch), collection })
    const filters = { ...emptyFilters, period: [Date.parse('2026-11-23T12:00:00Z'), Date.parse('2026-11-23T13:00:00Z')] as [number, number] }
    respond({ kind: 'view', token: 1, filters, sequence: null })
    const query = { token: 2, viewId: 1, offset: 0, limit: 40, search: '' } as const
    expect(respond({ ...query, kind: 'inventory', type: 'user', sort: 'kind' })).toMatchObject({
      page: { items: [{ name: 'operador' }] },
    })
    expect(respond({ ...query, kind: 'inventory', type: 'group', sort: 'kind' })).toMatchObject({
      page: { items: [{ name: 'operadores' }] },
    })
    expect(respond({ ...query, kind: 'entities', type: 'ip' })).toMatchObject({
      page: { items: expect.arrayContaining([
        expect.objectContaining({ label: '192.0.2.16' }),
        expect.objectContaining({ label: '198.51.100.12' }),
        expect.objectContaining({ label: '2001:db8::8' }),
      ]) },
    })
    expect(respond({ ...query, kind: 'storage', type: 'history', filters: { search: '', bus: 'USB', source: 'Journal do kernel', observation: '' } })).toMatchObject({
      page: { items: [{ observation: 'Armazenamento USB reconhecido' }] },
    })
    respond({ kind: 'view', token: 3, filters: { ...filters, ip: '192.0.2.16' }, sequence: null })
    expect(respond({ ...query, viewId: 3, kind: 'inventory', type: 'tcp', sort: 'kind' })).toMatchObject({
      page: { total: 1 },
    })
    respond({ kind: 'view', token: 4, filters: { ...filters, entity: { kind: 'group', label: 'operadores', key: JSON.stringify(['srv-demo', 'operadores']) } }, sequence: null })
    expect(respond({ ...query, viewId: 4, kind: 'inventory', type: 'group', sort: 'kind' })).toMatchObject({
      page: { total: 1 },
    })
  })

  it('importa pacotes instalados, contas e grupos locais do Ubuntu', async () => {
    const files = harvestFiles()
    const snapshot = (Data: unknown[]) => JSON.stringify({ CapturedUtc: '2026-11-23T13:00:04Z', Data })
    files.set('01_volatile/usuarios.json', snapshot([{ Name: 'operador', Uid: '1000', Gid: '1000' }]))
    files.set('01_volatile/grupos.json', snapshot([{ Name: 'operadores', Gid: '1000', Members: 'analista', PrimaryMembers: ['operador'] }]))
    files.set('01_volatile/softwares.json', snapshot([{ DisplayName: 'curl', DisplayVersion: '1.2.3', Source: 'dpkg' }]))
    files.set('01_volatile/sistema.json', snapshot([{ Caption: 'Ubuntu 24.04', Version: '24.04' }]))
    const { batch, collection } = await loadCase(storedZip(files), null, () => {})
    const { respond } = createInvestigation(batch.events, { ...summarizeEvents(batch), collection })
    respond({ kind: 'view', token: 1, filters: emptyFilters, sequence: null })
    const query = { token: 2, viewId: 1, offset: 0, limit: 16, search: '' } as const
    expect(respond({ ...query, kind: 'inventory', type: 'software', sort: 'kind' })).toMatchObject({
      page: { items: [{ name: 'curl', version: '1.2.3' }] },
    })
    expect(respond({ ...query, kind: 'inventory', type: 'os', sort: 'kind' })).toMatchObject({
      page: { items: [{ name: 'Ubuntu 24.04', version: '24.04' }] },
    })
    expect(respond({ ...query, kind: 'entities', type: 'user', search: 'operador' })).toMatchObject({
      page: { items: [expect.objectContaining({ label: 'operador', localAccount: true })] },
    })
    const groups = respond({ ...query, kind: 'entities', type: 'group' })
    if (groups?.kind !== 'entities' || !groups.page?.items[0]) throw new Error('Grupo do Ubuntu ausente.')
    const entity = groups.page.items[0]
    expect(entity.label).toBe('operadores')
    expect(respond({ kind: 'entity', token: 3, viewId: 1, offset: 0, limit: 16, relationOffset: 0, entity })).toMatchObject({
      history: { inventory: { items: expect.arrayContaining([
        expect.objectContaining({ detail: expect.stringContaining('analista') }),
        expect.objectContaining({ detail: expect.stringContaining('Grupo primário') }),
      ]) } },
    })
  })

  it('mostra contas, grupos e IPs do inventário sem atribuir eventos a eles', async () => {
    const files = harvestFiles()
    const snapshot = (Data: unknown[]) => JSON.stringify({ CapturedUtc: '2026-11-23T13:00:04Z', Data })
    files.set('02_events/events.json', '[]')
    files.set('01_volatile/usuarios-locais.json', snapshot([{ Name: 'conta-local', Domain: 'LAB', SID: 'S-1-5-21-42-1001' }]))
    files.set('01_volatile/grupos-locais.json', snapshot([{ Name: 'Administradores', SID: 'S-1-5-32-544', Domain: 'BUILTIN' }]))
    files.set('01_volatile/conexoes-tcp.json', snapshot([
      { LocalAddress: '192.0.2.21', RemoteAddress: '198.51.100.25' }, { LocalAddress: '::', RemoteAddress: '0.0.0.0' },
    ]))
    files.set('01_volatile/rede.json', snapshot([{
      IPv4Address: { CimInstanceProperties: [{ Name: 'IPAddress', Value: '192.0.2.21' }] },
      IPv6Address: ['2001:db8::1'],
    }]))
    const { batch, collection } = await loadCase(storedZip(files), null, () => {})
    const { respond } = createInvestigation(batch.events, { ...summarizeEvents(batch), collection })
    const view = respond({ kind: 'view', token: 1, filters: { ...emptyFilters, period: [Date.parse('2026-11-23T12:00:00Z'), Date.parse('2026-11-23T13:00:00Z')] }, sequence: null })
    expect(view).toMatchObject({ view: {
      inventoryRankings: { users: { distinct: 1, items: [{ value: 'LAB\\conta-local', count: 1 }] },
        ips: { distinct: 3, items: expect.arrayContaining([expect.objectContaining({ value: '192.0.2.21', count: 2,
          entity: { kind: 'ip', key: '192.0.2.21', label: '192.0.2.21' } })]) } },
      triage: { rankings: { ips: { unknown: { distinct: 0 } } } },
    } })
    const query = { kind: 'entities', token: 2, viewId: 1, offset: 0, limit: 16, search: '' } as const
    const account = { kind: 'user', key: 's-1-5-21-42-1001', label: 'LAB\\conta-local' } as const
    const group = { kind: 'group', key: JSON.stringify(['srv-demo', 's-1-5-32-544']), label: 'BUILTIN\\Administradores' } as const
    expect(respond({ ...query, type: 'user', search: 'S-1-5-21-42-1001' })).toMatchObject({
      page: { total: 1, items: [{ ...account, count: 0, inventoryCount: 1 }] },
    })
    expect(respond({ ...query, type: 'group' })).toMatchObject({ page: { items: [{ ...group, count: 0 }] } })
    expect(respond({ ...query, type: 'ip' })).toMatchObject({ page: { total: 3, items: expect.arrayContaining([
      expect.objectContaining({ label: '192.0.2.21', count: 0, inventoryCount: 2 }),
      expect.objectContaining({ label: '198.51.100.25', count: 0, inventoryCount: 1 }),
      expect.objectContaining({ label: '2001:db8::1', count: 0, inventoryCount: 1 }),
    ]) } })
    expect(respond({ kind: 'entity', token: 3, viewId: 1, entity: group, offset: 0, limit: 16, relationOffset: 0 })).toMatchObject({
      history: { rows: { total: 0 }, inventory: { total: 1, items: [{ path: '01_volatile/grupos-locais.json',
        detail: expect.stringContaining('Participação no grupo não informada') }] } },
    })
  })

  it('filtra softwares importados e entrega a versão na linha do inventário', async () => {
    const { batch, collection } = await loadCase(storedZip(harvestFiles()), null, () => {})
    const { respond } = createInvestigation(batch.events, { ...summarizeEvents(batch), collection })
    const filters = { ...emptyFilters, period: [Date.parse('2026-11-23T12:00:00Z'), Date.parse('2026-11-23T13:00:00Z')] as const }
    respond({ kind: 'view', token: 1, filters, sequence: null })
    const query = { kind: 'inventory', token: 2, viewId: 1, offset: 0, limit: 16, sort: 'kind', type: 'software' } as const
    const result = respond({ ...query, search: '' })
    expect(result).toMatchObject({ kind: 'inventory', page: {
      total: 2,
      kinds: expect.arrayContaining([{ kind: 'software', label: 'Softwares instalados' }]),
      items: [{ name: 'Editor Demo', version: '2.4.1',
        item: { fields: { Scope: 'User', RegistrySource: 'Offline', UserSid: 'S-1-5-21-42-1001' } } }, { name: 'Leitor Demo' }],
    } })
    if (result?.kind !== 'inventory') throw new Error('Resposta inesperada do worker')
    expect(result.page?.items[1]).not.toHaveProperty('version')
    expect(respond({ ...query, search: '2.4.1' })).toMatchObject({ page: { total: 1 } })
    expect(respond({ ...query, type: 'process', search: '' })).toMatchObject({ page: { total: 0 } })
    respond({ kind: 'view', token: 3, filters: { ...filters, hosts: ['outro-host'] }, sequence: null })
    expect(respond({ ...query, viewId: 3, search: '' })).toMatchObject({ page: { total: 0 } })
  })

  it('mantém inventário, navegação e entidades de todos os usuários quando a linha do tempo é filtrada por uma conta', async () => {
    const files = harvestFiles()
    files.set('01_volatile/usuarios-locais.json', JSON.stringify({ Data: [
      { Name: 'outra-conta', SID: 'S-1-5-21-42-1001' },
    ] }))
    const { batch, collection } = await loadCase(storedZip(files), null, () => {})
    const { respond } = createInvestigation(batch.events, { ...summarizeEvents(batch), collection })
    for (const [token, filter] of ([{ user: 'demo' }, { entity: { kind: 'user', key: 'demo', label: 'demo' } }] as const).entries()) {
      const viewId = token + 1
      expect(respond({ kind: 'view', token: viewId, filters: { ...emptyFilters, ...filter }, sequence: null }))
        .toMatchObject({ view: { eventCount: 4 } })
      const page = { token: viewId + 10, viewId, offset: 0, limit: 10, search: '' } as const
      expect(respond({ ...page, kind: 'inventory', type: 'software', sort: 'kind' })).toMatchObject({ page: { total: 2 } })
      expect(respond({ ...page, kind: 'browsing', type: 'all', browser: '' })).toMatchObject({ page: { total: 1 } })
      expect(respond({ ...page, kind: 'entities', type: 'user', search: 'outra-conta' })).toMatchObject({ page: { total: 1 } })
    }
  })

  it('indexa UserId como identidade registrada quando o evento não informa uma conta', async () => {
    const files = harvestFiles()
    const event = { TimeCreatedUtc: '2026-11-23T12:02:00Z', Platform: 'Windows', LogName: 'System', EventId: 104,
      MachineName: 'host-teste', Account: '', UserId: 'S-1-5-18' }
    files.set('02_events/events.json', JSON.stringify([
      event, { ...event, Account: 'conta-teste', UserId: 'S-1-5-19' }, { ...event, UserId: '-' },
    ]))
    const { batch, collection } = await loadCase(storedZip(files), null, () => {})
    const { respond } = createInvestigation(batch.events, { ...summarizeEvents(batch), collection })
    respond({ kind: 'view', token: 1, filters: emptyFilters, sequence: null })
    const query = { kind: 'entities', token: 2, viewId: 1, offset: 0, limit: 16, type: 'user', search: '' } as const
    expect(respond(query)).toMatchObject({ page: { total: 2, items: [{ label: 'conta-teste' }, { label: 'S-1-5-18' }] } })
    expect(respond({ kind: 'detail', token: 3, viewId: 1, id: '1', minutes: 10 })).toMatchObject({
      detail: { event: { recordedUserId: 'S-1-5-18', user: null } },
    })
    expect(respond({ kind: 'view', token: 4, filters: { ...emptyFilters, user: 's-1-5-18' }, sequence: null }))
      .toMatchObject({ view: { eventCount: 1, triage: { rankings: { recorded: { success: {
        distinct: 1, items: [{ value: 'S-1-5-18', count: 1 }],
      } } } } } })
  })

  it('analisa somente as séries preferidas e preserva os registros iguais da fonte original', async () => {
    const files = harvestFiles()
    addSums(files)
    const { batch, collection } = await loadCase(storedZip(files), null, () => {})
    expect(batch.events).toHaveLength(5)
    expect(batch.uninterpretedCount).toBe(0)
    expect(batch.events.filter(({ rawRef }) => rawRef?.path === '02_events/events.json')).toHaveLength(4)
    expect(batch.events.find(({ action }) => action === 'browser-download')).toMatchObject({ browserActivity: { download: true } })
    expect(collection.integrity).toEqual({ verifiedFiles: files.size - 1, uncheckedCases: 0, uncheckedArtifacts: 0 })
    expect(collection.manifest).toMatchObject({ id: 'INC-1', status: 'Parcial', requestedStart: '2026-11-23T12:00:00.000000000Z' })
    expect(collection.collectedAt).toBe('2026-11-23T13:01:00.000000000Z')
    expect(collection.sources).toEqual(expect.arrayContaining([
      expect.objectContaining({ source: 'Kernel', status: 'denied' }),
      expect.objectContaining({ source: 'PackageManagement', status: 'empty' }),
      expect.objectContaining({ source: 'Authentication', recordCount: 4, message: expect.stringContaining('retenção observada') }),
    ]))
    expect(collection.snapshots).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: 'processos', host: 'srv-demo', os: 'ubuntu', fields: { Pid: 42, Name: 'sshd' },
        collectedAt: '2026-11-23T13:00:04.000000000Z' }),
      expect.objectContaining({ kind: 'unit-files', fields: { value: 'demo.service' } }),
    ]))
    const { result } = await importCase(storedZip(files))
    expect(result).toMatchObject({ type: 'ready', report: { eventCount: 5, findings: [] } })
  })

  it('usa o CSV quando o JSON está inválido e identifica a falta da lista de hashes', async () => {
    const files = harvestFiles()
    files.set('02_events/events.json', 'JSON interrompido')
    const { batch, collection } = await loadCase(storedZip(files), null, () => {})
    expect(batch.events).toHaveLength(5)
    expect(batch.events.filter(({ rawRef }) => rawRef?.path === '02_events/events.csv')).toHaveLength(4)
    expect(collection.integrity).toEqual({ verifiedFiles: 0, uncheckedCases: 1, uncheckedArtifacts: 0 })
    expect(collection.sources).toContainEqual(expect.objectContaining({ path: '02_events/events.json', status: 'error' }))
  })

  it('mostra os artefatos complementares sem hash e os exclui da análise', async () => {
    const files = harvestFiles()
    addSums(files)
    const extra = '03_raw/artifacts/startup-files/desktop.ini'
    files.set(extra, '[.ShellClassInfo]')
    const { batch, collection } = await loadCase(storedZip(files), null, () => {})
    expect(batch.events).toHaveLength(5)
    expect(collection.integrity).toEqual({ verifiedFiles: files.size - 2, uncheckedCases: 0, uncheckedArtifacts: 1 })
    expect(collection.sources).toContainEqual(expect.objectContaining({ path: extra, status: 'partial' }))
  })

  it.each([
    ['alterado', new Map([[rawPath, 'alteração com CRC de ZIP válido']]), /SHA-256 divergente/],
    ['ausente', new Map([[rawPath, null]]), /ausente do ZIP/],
    ['sem hash', new Map([['04_report/extra.txt', 'arquivo inserido']]), /não consta em SHA256SUMS/],
    ['com lista inválida', new Map([[sumsPath, '123  caminho.txt']]), /entrada inválida/],
  ])('rejeita o pacote %s antes de analisar eventos', async (_name, changes, error) => {
    const files = harvestFiles()
    addSums(files)
    for (const [path, value] of changes) {
      if (value === null) files.delete(path)
      else files.set(path, value)
    }
    const { result } = await importCase(storedZip(files))
    expect(result).toMatchObject({ type: 'error', message: expect.stringMatching(error) })
  })
})
