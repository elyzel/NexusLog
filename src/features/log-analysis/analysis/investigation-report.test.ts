import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import windows from '../../../../fixtures/analysis/fase4-windows.json?raw'
import ubuntu from '../../../../fixtures/analysis/fase4-ubuntu.txt?raw'
import type { CollectionStatus } from '../model/collection'
import type { LogEvent } from '../model/log'
import { emptyFilters } from '../model/investigation'
import { readCase } from '../workers/read-case'
import { analyzeText, type TextFormat } from './analyze'
import { createInvestigation } from './investigate'
import { completeInvestigationReport } from './investigation-report'

const sample = new URL('../../../../fixtures/analysis/fase4-caso-correlacao.zip', import.meta.url)
function textCase(text: string, format: TextFormat, timeZone: string | null = null, path?: string) {
  let events: LogEvent[] = []
  const initial = analyzeText(text, format, timeZone, () => {}, path, (batch) => { events = batch })
  return { events, initial, report: completeInvestigationReport(events, initial) }
}

describe('regras da Fase 4', () => {
  it('mantém limpeza, força bruta e lacunas e acrescenta detecções Windows com escopo de canal', () => {
    const { report, initial } = textCase(windows, 'json')
    const counts = new Map<string, number>()
    for (const finding of report.findings) counts.set(finding.ruleId, (counts.get(finding.ruleId) ?? 0) + 1)
    expect(Object.fromEntries(counts)).toMatchObject({
      'brute-force': 1, 'cleared-logs': 1, 'windows-rdp': 5, 'windows-lockout': 1, 'windows-account': 2,
      'windows-service': 1, 'windows-task': 1, 'windows-powershell': 1, 'windows-defender': 2, 'windows-wmi': 1, 'windows-stability': 3,
    })
    for (const finding of initial.findings) expect(report.findings).toContainEqual(expect.objectContaining(finding))
    expect(report.coverage.find(({ ruleId }) => ruleId === 'time-gap')?.limitation).toBeNull()
    const groups = report.findings.filter(({ title }) => title === 'Membro adicionado a grupo privilegiado')
    expect(groups).toHaveLength(1)
    expect(report.evidence[groups[0].eventIds[0]].localGroup?.sid).toBe('S-1-5-32-544')
    const rdp = report.findings.filter(({ ruleId }) => ruleId === 'windows-rdp').map(({ eventIds }) => report.evidence[eventIds[0]])
    expect(rdp.filter(({ eventId }) => eventId === '4778')).toMatchObject([{ rdpSession: true }])
    const defender = report.findings.filter(({ ruleId }) => ruleId === 'windows-defender').map(({ eventIds }) => report.evidence[eventIds[0]])
    expect(defender.map(({ eventId }) => eventId)).toEqual(['5001', '5007'])
    expect(defender[1].newSetting).toContain('pasta-teste')
  })

  it('correlaciona SSH e pacotes e distingue alteração de cron da execução rotineira', () => {
    const { report } = textCase(ubuntu, 'txt')
    const rules = [
      ['ubuntu-ssh', 1], ['ubuntu-privilege', 2], ['ubuntu-account', 2], ['ubuntu-schedule', 2],
      ['ubuntu-package', 2], ['ubuntu-oom', 1], ['ubuntu-module', 1],
    ] as const
    for (const [ruleId, count] of rules) {
      expect(report.findings.filter((finding) => finding.ruleId === ruleId), ruleId).toHaveLength(count)
      expect(report.coverage.find((row) => row.ruleId === ruleId)?.limitation, ruleId).toBeNull()
    }
    const ssh = report.findings.find(({ ruleId }) => ruleId === 'ubuntu-ssh')!
    expect(ssh).toMatchObject({ severity: 'high', eventIds: ['1', '2', '3', '4'] })
    const scheduleEvidence = report.findings.flatMap(({ ruleId, eventIds }) => ruleId === 'ubuntu-schedule' ? eventIds : [])
    expect(scheduleEvidence).toEqual(['9', '11'])
    expect(report.findings.filter(({ ruleId }) => ruleId === 'ubuntu-package').map(({ eventIds }) => eventIds)).toEqual([
      ['4', '12'], ['4', '13'],
    ])
  })

  it('interpreta transações do apt/history.log e registros auditd mantendo a origem', () => {
    const apt = textCase('Start-Date: 2026-11-25  13:05:00\nCommandline: rotina de teste\nInstall: pacote-teste (1.0)\nEnd-Date: 2026-11-25  13:05:01', 'txt', 'UTC')
    expect(apt.events).toMatchObject([{ source: 'apt/history.log', action: 'package-install', timestamp: '2026-11-25T13:05:00.000000000Z' }])
    const audit = textCase('node=srv-ipe type=KERN_MODULE msg=audit(1795612020.523:17): name=modulo-teste', 'txt')
    expect(audit.events).toMatchObject([{ source: 'audit', host: 'srv-ipe', action: 'kernel-module-change' }])
    expect(audit.report.findings.some(({ ruleId }) => ruleId === 'ubuntu-module')).toBe(true)
  })

  it('sinaliza ausência, acesso negado e auditoria desligada na cobertura', () => {
    const { events, initial } = textCase('[{"channel":"Security","eventId":4624,"timestamp":"2026-11-25T12:00:00Z","host":"teste"}]', 'json')
    const row = (source: string, status: CollectionStatus['status'], message?: string): CollectionStatus =>
      ({ source, status, message, os: 'windows', recordCount: 0, firstEvent: null, lastEvent: null })
    const report = completeInvestigationReport(events, { ...initial, collection: {
      collectedAt: null, snapshots: [], sources: [
        row('Microsoft-Windows-PowerShell/Operational', 'empty', 'Script Block Logging disabled'),
        row('Microsoft-Windows-Windows Defender/Operational', 'denied'),
        row('Microsoft-Windows-WMI-Activity/Operational', 'absent'),
      ],
    } })
    const find = (id: string) => report.coverage.find(({ ruleId }) => ruleId === id)
    expect(find('windows-powershell')).toMatchObject({ limitation: expect.stringContaining('auditoria desativada'), inputs: expect.any(Array), mitre: expect.any(Array) })
    expect(find('windows-defender')?.limitation).toContain('acesso negado')
    expect(find('windows-wmi')?.limitation).toContain('fonte ausente')
    expect(find('windows-task')?.limitation).toContain('não observados')
    expect(find('browser-execution')?.limitation).toContain('indisponível')
    expect(report.findings).toHaveLength(0)
  })

  it('envia para a sequência todos os registros do ZIP e cruza navegador com auditoria de execução', async () => {
    let events: LogEvent[] = []
    const file = new File([new Uint8Array(readFileSync(sample))], 'fase4-caso-correlacao.zip')
    const initial = await readCase(file, null, () => {}, (batch) => { events = batch })
    const report = completeInvestigationReport(events, initial)
    const browser = report.findings.filter(({ ruleId }) => ruleId === 'browser-execution')
    expect(browser).toHaveLength(1)
    expect(browser[0].eventIds.map((id) => report.evidence[id].action)).toEqual(['browser-download', 'process-create'])
    const chain = report.findings.find(({ ruleId }) => ruleId === 'incident-chain')!
    expect(chain.eventIds.map((id) => chain.steps?.[id])).toEqual([
      ...Array(5).fill('Falha de login'), 'Login bem-sucedido', 'Execução', 'Persistência', 'Limpeza de log',
    ])
    expect([...new Set(chain.eventIds.map((id) => report.evidence[id].source))]).toEqual(['Security', 'System'])
    expect(report.timeline.buckets.reduce((count, bucket) => count + bucket.findings, 0)).toBe(report.findings.length)
    const investigation = createInvestigation(events, report)
    const sequence = report.findings.indexOf(chain)
    investigation.respond({ kind: 'view', token: 1, filters: emptyFilters, sequence })
    const rows = investigation.respond({ kind: 'rows', token: 2, viewId: 1, offset: 0, limit: 20 })
    expect(rows?.kind === 'rows' && rows.rows.map(({ id }) => id)).toEqual(chain.eventIds)
  })

  it('não vincula execução com sessão divergente, outro host ou cadeia de uma só fonte', () => {
    const { initial, events } = textCase(windows, 'json')
    const hasChain = (batch: LogEvent[]) => completeInvestigationReport(batch, initial).findings.some(({ ruleId }) => ruleId === 'incident-chain')
    expect(hasChain(events)).toBe(true)
    expect(hasChain(events.map((event) => event.eventId === '4688'
      ? { ...event, actor: { ...event.actor, logonId: '0x77' } } : event))).toBe(false)
    expect(hasChain(events.map((event) => event.eventId === '4688' ? { ...event, host: 'estacao-pinheiro' } : event))).toBe(false)
    expect(hasChain(events.map((event) => event.eventId === '4688' ? { ...event, host: 'estação-cedro' } : event))).toBe(false)
    expect(hasChain(events.map((event) => ({ ...event, source: 'Security' })))).toBe(false)
    const late = '2026-11-25T12:46:10.000000000Z'
    const outsideWindow = events.map((event) => event.eventId === '7045' ? { ...event, timestamp: late } : event)
    expect(completeInvestigationReport(outsideWindow, { ...initial, end: late }).findings.some(({ ruleId }) => ruleId === 'incident-chain')).toBe(false)
  })

  it('só considera domínio raro com histórico suficiente e execução próxima no mesmo host', () => {
    const host = 'estacao-cedro'
    const visits = Array.from({ length: 4 }, (_, i) => ({
      browser: 'Chrome', host, url: 'https://frequente.example.test/', timestamp: `2026-11-25T12:0${i}:00Z`,
    }))
    const visit = { browser: 'Chrome', host, url: 'https://raro.example.test/', timestamp: '2026-11-25T12:05:00Z' }
    const executable = { channel: 'Security', host, eventId: 4688, timestamp: '2026-11-25T12:06:00Z',
      newProcessName: 'C:\\Users\\teste\\Downloads\\projeto-teste.exe' }
    const analyze = (items: unknown[]) => textCase(JSON.stringify(items), 'json').report.findings.find(({ ruleId }) => ruleId === 'browser-execution')
    expect(analyze([...visits, visit, executable])?.mitre?.[0].technique).toBe('T1204.001')
    expect(analyze([visit, executable])).toBeUndefined()
    expect(analyze([...visits, visit, { ...executable, host: 'outro-host' }])).toBeUndefined()
    expect(analyze([...visits, visit, { ...executable, timestamp: '2026-11-25T12:35:00Z' }])).toBeUndefined()
    expect(analyze([...visits, { ...visit, url: visits[0].url }, executable])).toBeUndefined()
  })
})
