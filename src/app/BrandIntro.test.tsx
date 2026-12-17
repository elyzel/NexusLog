// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { StrictMode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { App } from './App'
import { BrandIntro } from './BrandIntro'

const key = 'traceback:intro-seen'
const tick = (ms: number) => act(() => { vi.advanceTimersByTime(ms) })

describe('abertura do Traceback', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'performance'] })
    sessionStorage.clear()
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('Pré-carregamento indisponível')))
    vi.stubGlobal('matchMedia', vi.fn().mockReturnValue({ matches: false }))
  })

  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('decodifica o logotipo, encerra a abertura e libera o foco do aplicativo', () => {
    const { container } = render(<StrictMode><App /></StrictMode>)
    const logo = screen.getByRole('img', { name: 'Traceback' })
    const shell = container.querySelector('.app-shell')
    expect(logo.textContent).toMatch(/^[01#<>/\\{}$%]{10}$/)
    expect(shell?.hasAttribute('inert')).toBe(true)
    expect(shell?.getAttribute('aria-hidden')).toBe('true')
    expect(document.activeElement).toBe(logo)
    expect(screen.queryByRole('button', { name: 'Pular' })).toBeNull()
    tick(750)
    expect(logo.textContent).toBe('Traceback_')
    tick(1100)
    expect(logo.closest('.brand-intro')?.getAttribute('data-leaving')).toBe('true')
    tick(300)
    expect(screen.queryByRole('img', { name: 'Traceback' })).toBeNull()
    expect(shell?.hasAttribute('inert')).toBe(false)
    expect(shell?.hasAttribute('aria-hidden')).toBe(false)
    expect(document.activeElement).toBe(screen.getByRole('main'))
    expect(sessionStorage.getItem(key)).toBe('1')
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it('respeita a abertura já exibida na sessão', () => {
    sessionStorage.setItem(key, '1')
    render(<App />)
    expect(screen.queryByRole('img', { name: 'Traceback' })).toBeNull()
    expect(screen.getByRole('main')).toBeTruthy()
    expect(fetch).not.toHaveBeenCalled()
  })

  it('encerra imediatamente por Escape e grava a flag', () => {
    render(<App />)
    fireEvent.keyDown(screen.getByRole('img', { name: 'Traceback' }), { key: 'Escape' })
    expect(screen.queryByRole('img', { name: 'Traceback' })).toBeNull()
    expect(sessionStorage.getItem(key)).toBe('1')
    expect(document.activeElement).toBe(screen.getByRole('main'))
  })

  it('mostra a marca estática por 600 ms com movimento reduzido', () => {
    vi.mocked(window.matchMedia).mockReturnValue({ matches: true } as MediaQueryList)
    const { container } = render(<App />)
    expect(screen.getByRole('img', { name: 'Traceback' }).textContent).toBe('Traceback_')
    expect(container.querySelector('.brand-intro__scan')).toBeNull()
    tick(599)
    expect(screen.getByRole('img', { name: 'Traceback' })).toBeTruthy()
    tick(1)
    expect(screen.queryByRole('img', { name: 'Traceback' })).toBeNull()
  })

  it('funciona mesmo quando a leitura e a gravação no storage falham', () => {
    const blocked = () => { throw new DOMException('Bloqueado', 'SecurityError') }
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(blocked)
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(blocked)
    render(<App />)
    expect(screen.getByRole('img', { name: 'Traceback' })).toBeTruthy()
    tick(2150)
    expect(screen.queryByRole('img', { name: 'Traceback' })).toBeNull()
    expect(screen.getByRole('main')).toBeTruthy()
  })

  it('chama o callback de término uma vez mesmo com acionamentos repetidos', () => {
    const onFinish = vi.fn()
    render(<StrictMode><BrandIntro onFinish={onFinish} /></StrictMode>)
    fireEvent.keyDown(window, { key: 'Escape' })
    fireEvent.keyDown(window, { key: 'Escape' })
    tick(2150)
    expect(onFinish).toHaveBeenCalledOnce()
  })
})
