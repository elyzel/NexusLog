// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import fixture from '../../../../fixtures/analysis/windows-suspeito.csv?raw'
import { analyzeText } from '../analysis/analyze'
import { FindingsTable } from './FindingsTable'

afterEach(cleanup)

describe('filtros dos achados', () => {
  it('combina busca nas evidências com filtros de regra e severidade', () => {
    const report = analyzeText(fixture, 'csv', null, () => {})
    render(<FindingsTable {...report} evidenceTitle="Registros originais" />)

    fireEvent.change(screen.getByRole('combobox', { name: 'Severidade' }), { target: { value: 'high' } })
    expect(screen.getByRole('status').textContent).toContain('3 de 4')
    fireEvent.change(screen.getByRole('combobox', { name: 'Regra' }), { target: { value: 'brute-force' } })
    expect(screen.getByRole('status').textContent).toContain('1 de 4')

    const search = screen.getByRole('searchbox', { name: 'Buscar achados' })
    fireEvent.change(search, { target: { value: 'MÁRINA-TESTE 192.0.2.25' } })
    expect(screen.getByRole('status').textContent).toContain('1 de 4')
    const table = screen.getByRole('table', { name: 'Achados da análise' })
    fireEvent.click(within(table).getByRole('button', { name: 'Falhas de autenticação seguidas de sucesso' }))
    expect(screen.getByRole('heading', { name: 'Registros originais' })).toBeTruthy()
    expect(screen.getAllByText(/Security;4625;marina-teste/)).toHaveLength(5)

    fireEvent.change(search, { target: { value: 'nada a encontrar' } })
    expect(screen.getByText('Nenhum achado corresponde aos filtros.')).toBeTruthy()
    expect(screen.queryByRole('heading', { name: 'Registros originais' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Limpar filtros' }))
    expect(screen.getByRole('status').textContent).toContain('4 de 4')
  })
})
