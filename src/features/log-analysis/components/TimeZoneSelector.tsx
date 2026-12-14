import { useEffect, useId, useMemo, useState } from 'react'
import { isTimeZone } from '../model/temporal'
import regionData from './time-zone-regions.json'

const names: Record<string, string> = {
  UTC: 'UTC — Tempo Universal Coordenado',
  'America/Sao_Paulo': 'Brasília, Brasil',
  'America/Bahia': 'Salvador, Brasil',
  'America/Belem': 'Belém, Brasil',
  'America/Manaus': 'Manaus, Brasil',
  'America/Rio_Branco': 'Rio Branco, Brasil',
  'America/Cuiaba': 'Cuiabá, Brasil',
  'America/Porto_Velho': 'Porto Velho, Brasil',
  'America/Boa_Vista': 'Boa Vista, Brasil',
  'America/Recife': 'Recife, Brasil',
  'America/Fortaleza': 'Fortaleza, Brasil',
  'America/New_York': 'Nova York, Estados Unidos',
  'America/Los_Angeles': 'Los Angeles, Estados Unidos',
  'Europe/London': 'Londres, Reino Unido',
  'Europe/Lisbon': 'Lisboa, Portugal',
  'Europe/Paris': 'Paris, França',
  'Asia/Tokyo': 'Tóquio, Japão',
}
const regions = new Intl.DisplayNames('pt-BR', { type: 'region' })
const locations = new Map<string, string[]>()
// Country and territory associations from the IANA tzdb zone.tab index.
for (const [code, zones] of Object.entries(regionData)) {
  const name = regions.of(code) ?? code
  for (const zone of zones) {
    const countries = locations.get(zone) ?? []
    countries.push(name)
    locations.set(zone, countries)
  }
}
const systemZones = new Set(Intl.supportedValuesOf('timeZone'))
const namedTimeZones = [...new Set(['UTC', ...Object.keys(names), ...systemZones, ...locations.keys()])]
  .filter((zone) => systemZones.has(zone) || isTimeZone(zone))
export function timeZoneLabel(zone: string) {
  const city = zone.split('/').at(-1)?.replaceAll('_', ' ') ?? zone
  return names[zone] ?? [city, ...locations.get(zone) ?? []].join(', ')
}
const foldSearch = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[−–]/g, '-').trim()

export function TimeZoneSelector({ label, value, onChange, sample }: {
  label: string; value: string; onChange: (value: string) => void; sample?: string
}) {
  const id = useId()
  const [search, setSearch] = useState('')
  const [offsetResult, setOffsetResult] = useState<{ key: string; zones: string[]; failed?: boolean }>()
  const term = foldSearch(search)
  const offset = /^(?:utc\s*)?([+-])\s*(\d{1,2})(?::?(\d{2}))?$/.exec(term)
  const expected = offset ? offset[1] + offset[2].padStart(2, '0') + ':' + (offset[3] ?? '00') : null
  const offsetKey = expected && sample ? expected + '|' + sample : null
  useEffect(() => {
    if (!offsetKey || !sample) return
    let active = true
    void import('../parsers/timestamp').then(({ parseTimestamp }) => {
      if (!active) return
      const zones = namedTimeZones.filter((zone) =>
        parseTimestamp(sample, zone, undefined, 'earlier').offset === expected
        || parseTimestamp(sample, zone, undefined, 'later').offset === expected)
      setOffsetResult({ key: offsetKey, zones })
    }).catch(() => { if (active) setOffsetResult({ key: offsetKey, zones: [], failed: true }) })
    return () => { active = false }
  }, [expected, offsetKey, sample])
  const zones = useMemo(() => {
    if (!term) return namedTimeZones
    if (offsetKey) return offsetResult?.key === offsetKey ? offsetResult.zones : []
    return namedTimeZones.filter((zone) => foldSearch([zone, timeZoneLabel(zone), ...locations.get(zone) ?? []].join(' ')).includes(term))
  }, [offsetKey, offsetResult, term])
  const loading = !!offsetKey && offsetResult?.key !== offsetKey
  return <div className="min-w-0 space-y-1.5">
    <label htmlFor={id + '-search'} className="block text-xs text-slate-300">Buscar · {label}</label>
    <input id={id + '-search'} className="report-field" value={search} placeholder="Cidade, país, IANA ou UTC−03:00"
      type="search" onChange={(event) => setSearch(event.target.value)} />
    <label htmlFor={id} className="block text-sm font-medium text-slate-100">{label}</label>
    <select id={id} className="report-field" value={value} onChange={(event) => onChange(event.target.value)}>
      <option value="">Selecione o fuso horário</option>
      {value && !zones.includes(value) && <option value={value}>{timeZoneLabel(value)} · {value}</option>}
      {zones.map((zone) => <option key={zone} value={zone}>{timeZoneLabel(zone)}{zone !== 'UTC' && ' · ' + zone}</option>)}
    </select>
    {loading ? <p role="status" className="text-xs text-slate-300">Consultando os deslocamentos históricos…</p>
      : offsetKey && offsetResult?.failed ? <p role="alert" className="text-xs text-amber-200">Busca por deslocamento indisponível. Pesquise por país, cidade ou IANA.</p>
      : term && !zones.length && <p role="status" className="text-xs text-amber-200">Nenhum fuso encontrado para a busca.</p>}
  </div>
}
