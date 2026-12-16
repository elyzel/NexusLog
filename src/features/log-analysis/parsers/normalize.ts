import type { EventOs, EventOutcome, LogEvent } from '../model/log'
import { classifyEvent } from './event-catalog'
import type { ParsedRecord } from './records'
import { parseTimestamp, type BrowserEpoch, type ParsedTimestamp } from './timestamp'

type Fields = Map<string, unknown>

export function fold(value: string) {
  return value.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
}

function fieldKey(value: string) {
  return fold(value).replace(/[^a-z0-9]/g, '')
}

function indexFields(value: unknown): Fields {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return new Map()
  return new Map(Object.entries(value).map(([key, field]) => [fieldKey(key), field]))
}

function text(value: unknown): string | null {
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : null
  if (typeof value !== 'string') return null

  const trimmed = value.trim()
  return trimmed && trimmed !== '-' ? trimmed : null
}

function pick(fields: Fields, ...keys: string[]) {
  for (const key of keys) {
    const value = text(fields.get(key))
    if (value !== null) return value
  }
  return null
}

function pickTimestamp(fields: Fields, ...keys: string[]) {
  for (const key of keys) {
    const value = fields.get(key)
    if (text(value) !== null) return String(value)
  }
  return null
}

export function normalizeOs(value: string | null | undefined): EventOs | undefined {
  const name = value?.toLowerCase() ?? ''
  if (/\bwindows\b/.test(name)) return 'windows'
  if (/\bubuntu\b/.test(name)) return 'ubuntu'
  if (/\blinux\b/.test(name)) return 'linux'
}

function number(value: string | null, maximum = Number.MAX_SAFE_INTEGER) {
  if (value === null || !/^(?:\d+|0x[\da-f]+)$/i.test(value)) return undefined
  const result = Number(value)
  return Number.isSafeInteger(result) && result <= maximum ? result : undefined
}

function eventOutcome(value: string | null): EventOutcome | undefined {
  if (!value) return undefined
  const key = fold(value)
  if (/^(?:success|successful|succeeded|ok|sucesso)$/.test(key)) return 'success'
  if (/^(?:failure|failed|denied|fail|falha|erro)$/.test(key)) return 'failure'
  return 'unknown'
}

function browserEpoch(hint: string): BrowserEpoch | undefined {
  hint = hint.replaceAll('_', ' ')
  if (/\b(?:firefox|prtime|unix[-_ ]?microseconds)\b/i.test(hint)) return 'firefox'
  if (/\b(?:chromium|chrome|msedge|edge|brave|vivaldi|opera|webkit|windows[-_ ]?(?:epoch|microseconds))\b/i.test(hint)) return 'chromium'
}

export interface EventContext {
  path?: string
  source?: string
  host?: string
  os?: EventOs
  browser?: string
  epoch?: BrowserEpoch
  row?: number
}

function eventDataFields(value: unknown) {
  const fields = indexFields(value)
  const data = fields.get('data')
  for (const entry of Array.isArray(data) ? data : [data]) {
    const node = indexFields(entry)
    const name = pick(node, 'name') ?? pick(indexFields(node.get('attributes')), 'name')
    if (name) fields.set(fieldKey(name), pick(node, 'text', 'value', 'content'))
  }
  return fields
}

export function normalizeRecord(record: ParsedRecord, id: string, timeZone: string | null, context: EventContext = {}):
  { event: LogEvent; time: ParsedTimestamp } | null {
  if (!record.fields) return null

  const fields = indexFields(record.fields)
  const nested = indexFields(fields.get('event'))
  const windows = nested.has('system') ? nested : fields
  const system = indexFields(windows.get('system'))
  const details = eventDataFields(windows.get('eventdata'))
  const userData = indexFields(windows.get('userdata'))
  for (const section of userData.values()) {
    for (const [key, value] of indexFields(section)) {
      if (!details.has(key)) details.set(key, value)
    }
  }
  const rendering = indexFields(windows.get('renderinginfo'))
  const created = indexFields(system.get('timecreated'))
  const provider = indexFields(system.get('provider'))
  const providerName = pick(fields, 'provider', 'providername', 'syslogidentifier', 'comm', 'systemdunit')
    ?? pick(provider, 'name') ?? pick(indexFields(provider.get('attributes')), 'name')
    ?? pick(indexFields(system.get('providerattributes')), 'name')
  const browserName = pick(fields, 'browser', 'browsername') ?? context.browser
  const encoding = context.epoch ?? browserEpoch(pick(fields, 'timestampencoding', 'timeencoding', 'epoch') ?? '')
  const browserDate = pickTimestamp(fields, 'visitdate', 'visittime', 'lastvisittime', 'lastvisitdate', 'prtime', 'downloadtime', 'downloadstarttime', 'starttime')
  const browserHint = browserEpoch(`${pick(fields, 'source') ?? ''} ${context.path ?? ''}`)
  const url = pick(fields, 'url', 'downloadurl', 'visiturl', 'taburl')
  const browser = browserName ?? (browserDate || url ? browserHint : undefined)
  const download = !!(browser && (/(?:^|\/)browser-downloads\.(?:csv|json)$/i.test(context.path ?? '')
    || pick(fields, 'downloadid', 'downloadurl', 'downloadpath', 'targetpath', 'currentpath', 'downloadtime', 'downloadstarttime')
    || /^(?:file[-_ ]?)?download(?:ed)?$/i.test(pick(fields, 'action', 'type', 'eventaction') ?? '')))
  const mainDate = pickTimestamp(fields, 'timestamp', 'timecreatedutc', 'datetime', 'dateandtime', 'timecreated', 'eventtime', 'timegenerated', 'datetimelog', 'horario', 'date', 'datahora', 'dataehora', 'time')
    ?? pickTimestamp(created, 'systemtime') ?? pickTimestamp(indexFields(created.get('attributes')), 'systemtime')
    ?? pickTimestamp(indexFields(system.get('timecreatedattributes')), 'systemtime') ?? record.fallbackTimestamp ?? null
  const journalDate = pickTimestamp(fields, 'realtimetimestamp', 'sourcerealtimetimestamp')
  const date = mainDate ?? browserDate ?? journalDate
  const unixTimestamp = mainDate && /^(?:\d{10}|\d{13})$/.test(mainDate.trim())
  const journalOrPrtime = !mainDate && (date === journalDate && !!journalDate || date === pickTimestamp(fields, 'prtime') && !!date)
  const epoch = encoding ?? (unixTimestamp ? undefined
    : browserEpoch(browser ?? '') ?? browserHint ?? (journalOrPrtime ? 'firefox' : undefined))

  const observedSource = pick(fields, 'channel', 'logname', 'canal') ?? pick(system, 'channel')
    ?? pick(fields, 'source', 'fonte', 'origem', 'provider', 'aplicacao', 'program', 'service')
    ?? providerName
  const source = observedSource ?? context.source ?? null
  const legacyWindowsExport = fields.has('timecreated') && fields.has('logname') && fields.has('machinename')
  const eventId = pick(fields, 'eventid', 'eventcode', 'iddoevento', 'iddelevento', 'eventidnumber', 'codigo')
    ?? pick(system, 'eventid') ?? pick(indexFields(system.get('eventid')), 'text', 'value')
    ?? pick(nested, 'code', 'id') ?? (legacyWindowsExport ? pick(fields, 'id') : null)
  const message = pick(fields, 'message', 'mensagem', 'msg', 'description', 'descricao') ?? pick(rendering, 'message')
    ?? (browser ? url ?? pick(fields, 'title') : null)
  const ssh = message?.match(/\b(?:failed|accepted) (?:password|publickey|keyboard-interactive) for (?:invalid user )?(\S{1,256}) from ([\da-f:.]{1,64})(?: port (\d{1,5}))?(?=\s|$)/i)
  const user = pick(fields, 'targetusername', 'user', 'username', 'usuario', 'nomedeusuario', 'account', 'accountname', 'subjectusername')
    ?? pick(details, 'targetusername', 'subjectusername', 'username', 'user') ?? pick(indexFields(fields.get('user')), 'name', 'id')
    ?? ssh?.[1] ?? null
  const ip = pick(fields, 'ip', 'ipaddress', 'sourceip', 'srcip', 'enderecoip', 'enderecoderedeorigem', 'clientip', 'remoteaddr', 'remoteaddress', 'remoteip')
    ?? pick(details, 'ipaddress', 'sourceip', 'address') ?? pick(indexFields(fields.get('source')), 'ip', 'address')
    ?? ssh?.[2] ?? null
  const observedHost = pick(fields, 'host', 'hostname', 'computer', 'computername', 'computador', 'maquina')
    ?? pick(fields, 'machinename') ?? pick(system, 'computer') ?? pick(indexFields(fields.get('host')), 'name', 'hostname')
  const host = observedHost ?? context.host ?? null
  const action = pick(fields, 'action', 'eventaction', 'acao') ?? pick(nested, 'action', 'type')
  const outcome = pick(fields, 'outcome', 'eventoutcome', 'result', 'resultado', 'status') ?? pick(nested, 'outcome')
  const normalizedOutcome = eventOutcome(outcome)

  if (!(date || eventId || user || ip || message || action || outcome || observedSource || observedHost)) return null

  const field = (...keys: string[]) => pick(fields, ...keys) ?? pick(details, ...keys)
  const actorFields = indexFields(fields.get('actor'))
  const targetFields = indexFields(fields.get('target'))
  const processFields = indexFields(fields.get('process'))
  const actorUser = pick(actorFields, 'user', 'name', 'username') ?? field('subjectusername', 'actorusername') ?? user
  const actorDomain = pick(actorFields, 'domain') ?? field('subjectdomainname', 'actordomain', 'domain')
  const actorSid = pick(actorFields, 'sid') ?? field('subjectusersid', 'actorusersid', 'sid')
  const actorLogon = pick(actorFields, 'logonid') ?? field('subjectlogonid', 'logonid')
  const targetUser = pick(targetFields, 'user', 'name', 'username') ?? field('targetusername', 'targetuser', 'membername')
  const targetDomain = pick(targetFields, 'domain') ?? field('targetdomainname', 'targetdomain')
  const targetSid = pick(targetFields, 'sid') ?? field('targetusersid', 'targetsid', 'groupsid', 'membersid')
  const recordedUserId = !actorUser && !actorSid && !targetUser && !targetSid ? pick(fields, 'userid') : null
  const targetLogon = pick(targetFields, 'logonid') ?? field('targetlogonid')
  const logonType = number(pick(actorFields, 'logontype') ?? field('logontype'), 255)
  const pid = number(pick(processFields, 'pid') ?? field('newprocessid', 'processid', 'pid'))
  const ppid = number(pick(processFields, 'ppid') ?? field('parentprocessid', 'creatorprocessid', 'ppid'))
  const image = pick(processFields, 'image', 'executable') ?? field('newprocessname', 'image', 'processname', 'executable')
  const commandLine = pick(processFields, 'commandline') ?? field('commandline', 'processcommandline')
  const hash = pick(processFields, 'hash', 'hashes') ?? field('hashes', 'hash', 'sha256')
  const dstIp = field('dstip', 'destinationip', 'destip')
  const port = number(field('destinationport', 'dstport', 'destport', 'sourceport', 'srcport', 'ipport', 'port') ?? ssh?.[3] ?? null, 65535)
  const recordId = field('recordid', 'eventrecordid', 'recordnumber') ?? pick(system, 'eventrecordid')
  const scriptBlock = field('scriptblocktext', 'scriptblock', 'scripttext')
  const newSetting = field('newvalue', 'newsetting', 'newconfiguration')
  const sessionName = field('sessionname', 'windowstation')
  const groupName = eventId === '4732' ? field('groupname', 'targetusername') ?? pick(targetFields, 'name', 'user') : null
  const groupSid = eventId === '4732' ? field('groupsid', 'targetsid', 'targetusersid') ?? pick(targetFields, 'sid') : null
  const classification = classifyEvent({
    os: normalizeOs(pick(fields, 'os', 'platform', 'operatingsystem')) ?? context.os,
    source, provider: providerName, path: context.path, eventId, message, browser,
    resultCode: field('status', 'statuscode', 'errorcode', 'resultcode'),
  })
  const os = classification?.os ?? normalizeOs(pick(fields, 'os', 'platform', 'operatingsystem')) ?? context.os
    ?? (system.size ? 'windows' : undefined)
  const time = parseTimestamp(date, timeZone, epoch)
  const resourceName = classification?.action === 'service-install' ? field('servicename')
    : classification?.action === 'scheduled-task-create' ? field('taskname')
    : classification?.action === 'account-create' ? targetUser ?? /\bnew user:\s*name=([^,\s]+)/i.exec(message ?? '')?.[1]
    : undefined

  return {
    time,
    event: {
      id, timestamp: time.timestamp, source, eventId, user, ip, host, message, raw: record.raw,
      ...(recordedUserId ? { recordedUserId } : {}),
      ...(providerName ? { provider: providerName } : {}),
      tsUtc: time.timestamp, tsOriginal: date, tzAssumed: time.tzAssumed, precision: time.precision,
      timeStatus: time.status,
      ...(time.zone ? time.local ? { timeZoneApplied: time.zone } : { timeZoneOriginal: time.zone } : {}),
      ...(time.offset ? { timeOffset: time.offset } : {}),
      rawRef: { ...(context.path ? { path: context.path } : {}), row: context.row ?? Number(id) },
      ...(os ? { os } : {}),
      ...(recordId ? { recordId } : {}),
      category: classification?.category ?? 'other',
      action: download ? 'browser-download' : classification?.action ?? action ?? undefined,
      outcome: (normalizedOutcome === 'unknown' ? undefined : normalizedOutcome) ?? classification?.outcome ?? 'unknown',
      ...(action ? { reportedAction: action } : {}),
      ...(outcome ? { reportedOutcome: outcome } : {}),
      ...(classification?.mitre ? { mitre: classification.mitre } : {}),
      ...(scriptBlock ? { scriptBlock } : {}),
      ...(newSetting ? { newSetting } : {}),
      ...(resourceName ? { resourceName } : {}),
      ...(sessionName && /^rdp(?:-tcp)?(?:#\d+)?$/i.test(sessionName) ? { rdpSession: true } : {}),
      ...(groupName || groupSid ? { localGroup: { name: groupName ?? undefined, sid: groupSid ?? undefined } } : {}),
      ...(browser ? { browserActivity: {
        browser: browserName ?? (browser === 'firefox' ? 'Firefox' : 'Família Chromium'),
        url: url ?? undefined, finalUrl: pick(fields, 'finalurl') ?? undefined,
        title: pick(fields, 'title', 'pagetitle') ?? undefined,
        target: download ? pick(fields, 'target', 'targetpath', 'currentpath', 'downloadpath', 'destinationpath') ?? undefined : undefined,
        fileName: download ? pick(fields, 'filename', 'downloadfilename') ?? undefined : undefined,
        download,
      } } : {}),
      ...(classification ? { confidence: classification.confidence } : {}),
      ...(actorUser || actorDomain || actorSid || actorLogon || logonType !== undefined ? { actor: {
        user: actorUser ?? undefined, domain: actorDomain ?? undefined, sid: actorSid ?? undefined,
        logonId: actorLogon ?? undefined, logonType,
      } } : {}),
      ...(targetUser || targetDomain || targetSid || targetLogon ? { target: {
        user: targetUser ?? undefined, domain: targetDomain ?? undefined, sid: targetSid ?? undefined,
        logonId: targetLogon ?? undefined, logonType,
      } } : {}),
      ...(pid !== undefined || ppid !== undefined || image || commandLine || hash ? { process: {
        pid, ppid, image: image ?? undefined, commandLine: commandLine ?? undefined, hash: hash ?? undefined,
      } } : {}),
      ...(ip ? { srcIp: ip } : {}),
      ...(dstIp ? { dstIp } : {}),
      ...(port !== undefined ? { port } : {}),
    },
  }
}
