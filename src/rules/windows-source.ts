import { fold } from '../parsers/normalize'

export function windowsChannel(source: string | null) {
  const key = fold(source ?? '').replace(/[^a-z0-9]/g, '')
  if (['security', 'seguranca', 'windowssecurity', 'microsoftwindowssecurityauditing'].includes(key)) return 'security'
  if (['system', 'sistema', 'windowssystem'].includes(key)) return 'system'
  return null
}
