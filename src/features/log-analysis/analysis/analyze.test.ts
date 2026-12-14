import { describe, expect, it } from 'vitest'
import corruptJson from '../../../../fixtures/analysis/json-corrompido.json?raw'
import normalJson from '../../../../fixtures/analysis/servidor-normal.json?raw'
import suspiciousJson from '../../../../fixtures/analysis/servidor-suspeito.json?raw'
import normalCsv from '../../../../fixtures/analysis/windows-normal.csv?raw'
import suspiciousCsv from '../../../../fixtures/analysis/windows-suspeito.csv?raw'
import { detectTimeGaps } from '../rules/time-gap'
import { analyzeText } from './analyze'

const ignoreProgress = () => {}

describe('análise de registros fictícios', () => {
  it('detecta força bruta com sucesso, os dois canais de limpeza e a lacuna no CSV', () => {
    const report = analyzeText(suspiciousCsv, 'csv', null, ignoreProgress)

    expect(report.eventCount).toBe(9)
    expect(report.uninterpretedCount).toBe(1)
    expect(report.start).toBe('2026-11-23T12:00:00.000000000Z')
    expect(report.end).toBe('2026-11-23T19:11:00.000000000Z')
    expect(report.findings.map(({ ruleId, severity, eventIds }) => ({ ruleId, severity, eventIds }))).toEqual([
      { ruleId: 'brute-force', severity: 'high', eventIds: ['1', '2', '3', '4', '5', '6'] },
      { ruleId: 'cleared-logs', severity: 'high', eventIds: ['7'] },
      { ruleId: 'cleared-logs', severity: 'high', eventIds: ['8'] },
      { ruleId: 'time-gap', severity: 'low', eventIds: ['8', '10'] },
    ])
    expect(report.evidence['3'].raw).toBe(suspiciousCsv.split(/\r?\n/)[3])
    expect(report.evidence['8']).toMatchObject({ eventId: '104', source: 'System' })
    expect(report.coverage.every(({ limitation }) => limitation === null)).toBe(true)
  })

  it.each([[normalCsv, 'csv'], [normalJson, 'json']] as const)('mantém logs normais sem alertas', (content, format) => {
    const report = analyzeText(content, format, null, ignoreProgress)

    expect(report.findings).toEqual([])
    expect(report.coverage.every(({ limitation }) => limitation === null)).toBe(true)
  })

  it('mantém datas locais sem UTC até a escolha de um fuso e usa palavras-chave', () => {
    const noZone = analyzeText(suspiciousJson, 'json', null, ignoreProgress)
    expect(noZone.localTimestampCount).toBe(8)
    expect(noZone.invalidTimestampCount).toBe(0)
    expect(noZone.start).toBeNull()
    expect(noZone.findings.map(({ ruleId }) => ruleId)).toEqual(['cleared-logs'])
    expect(noZone.coverage.filter(({ limitation }) => limitation).map(({ ruleId }) => ruleId)).toEqual(['brute-force', 'time-gap'])

    const report = analyzeText(suspiciousJson, 'json', 'America/Sao_Paulo', ignoreProgress)
    expect(report.start).toBe('2026-11-23T12:00:00.000000000Z')
    expect(report.findings.map(({ ruleId, severity }) => [ruleId, severity])).toEqual([
      ['brute-force', 'medium'], ['cleared-logs', 'high'], ['time-gap', 'low'],
    ])
    expect(report.evidence['1']).toMatchObject({ user: 'conta-teste', ip: '198.51.100.20' })
    expect(report.evidence['7'].raw).toBe(suspiciousJson.split(/\r?\n/)[8].trim().replace(/,$/, ''))
  })

  it('mostra indisponibilidade quando faltam dados para avaliar as regras', () => {
    const report = analyzeText('[{"message":"Serviço iniciado"}, {"ignorar":true}, false]', 'json', null, ignoreProgress)
    expect(report).toMatchObject({ eventCount: 1, uninterpretedCount: 2, start: null, end: null, findings: [] })
    expect(report.coverage.every(({ limitation }) => limitation !== null)).toBe(true)
  })

  it('reconhece JSON de evento Windows aninhado e mantém o registro original', () => {
    const raw = '{"Event":{"System":{"Channel":"Security","EventID":{"#text":1102},"Computer":"pc-teste","TimeCreated":{"@SystemTime":"2026-11-23T09:00:00-03:00"}},"EventData":{"Data":[{"@Name":"SubjectUserName","#text":"operador-teste"}]}}}'
    const report = analyzeText(raw, 'json', 'UTC', ignoreProgress)

    expect(report.evidence['1']).toMatchObject({ raw, user: 'operador-teste', host: 'pc-teste', source: 'Security' })
    expect(report.start).toBe('2026-11-23T12:00:00.000000000Z')
  })

  it('preserva campos CSV cotados com quebras de linha e aspas duplicadas', () => {
    const row = '1102,Security,"Log limpo, nota \"\"fictícia\"\"\r\nsegunda linha"'
    const report = analyzeText(`\uFEFFeventId,source,message\r\n${row}\r\n`, 'csv', null, ignoreProgress)

    expect(report.evidence['1']).toMatchObject({ raw: row, message: 'Log limpo, nota "fictícia"\r\nsegunda linha' })
  })

  it('calcula lacunas em ordem cronológica e respeita o limite da regra', () => {
    const report = analyzeText('eventId,source,timestamp\n1102,Security,2026-11-23T20:00:00Z\n1102,Security,2026-11-23T12:00:00Z', 'csv', null, ignoreProgress)
    const events = Object.values(report.evidence)

    expect(detectTimeGaps(events, { minimumGapMs: 8 * 60 * 60_000 }).findings[0].eventIds).toEqual(['2', '1'])
    expect(detectTimeGaps(events, { minimumGapMs: 8 * 60 * 60_000 + 1 }).findings).toEqual([])
  })

  it('não inventa horário para datas inválidas ou ambíguas em horário de verão', () => {
    const csv = 'timestamp,message\n2026-02-30 10:00:00,Data inválida\n2026-11-01 01:30:00,Horário repetido'
    const report = analyzeText(csv, 'csv', 'America/New_York', ignoreProgress)

    expect(report).toMatchObject({ eventCount: 2, start: null, invalidTimestampCount: 2, findings: [] })
  })

  it.each([
    [corruptJson, 'json', 'JSON inválido'],
    ['[]', 'json', 'JSON não contém registros'],
    ['eventId,source\n1102,"Security', 'csv', 'CSV inválido'],
    ['eventId,source,eventId\n1102,Security,104', 'csv', 'cabeçalho'],
    ['eventId,source\r\n', 'csv', 'CSV não contém registros'],
    ['  \r\n', 'csv', 'arquivo está vazio'],
  ] as const)('rejeita conteúdo corrompido ou sem registros', (content, format, error) => {
    expect(() => analyzeText(content, format, null, ignoreProgress)).toThrow(error)
  })
})
