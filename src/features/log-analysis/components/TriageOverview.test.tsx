// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { triageCounters } from '../analysis/triage'
import { TriageRankings } from './TriageOverview'

afterEach(cleanup)

it('mantém os dados do inventário visíveis ao trocar o resultado dos eventos', () => {
  render(<TriageRankings triage={triageCounters().finish(null)} inventory={{
    users: { distinct: 1, items: [{ value: 'conta-local', count: 1 }] },
    ips: { distinct: 1, items: [{ value: '192.0.2.21', count: 2 }] },
  }} />)

  expect(screen.getByText('Contas no inventário')).toBeTruthy()
  expect(screen.getByText('IPs no inventário')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Falhas · 0' }))
  expect(screen.getByText('conta-local')).toBeTruthy()
  expect(screen.getByText('192.0.2.21')).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Falhas · 0' }).getAttribute('aria-pressed')).toBe('true')
})
