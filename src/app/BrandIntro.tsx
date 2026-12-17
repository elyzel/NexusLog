import { useCallback, useEffect, useRef, useState } from 'react'
import workerUrl from '../features/log-analysis/workers/import.worker?worker&url'
import wasmUrl from '../features/log-analysis/parsers/evtx-wasm/evtx_wasm_bg.wasm?url'

const storageKey = 'traceback:intro-seen'
const wordmark = 'Traceback_'
const glyphs = '01#<>/\\{}$%'
const fadeAt = 1850
const finishAt = 2150

export function shouldShowBrandIntro() {
  try { return sessionStorage.getItem(storageKey) !== '1' }
  catch { return true }
}

export function BrandIntro({ onFinish }: { onFinish: () => void }) {
  const [reducedMotion] = useState(() => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false)
  const [letters, setLetters] = useState<string>(() => reducedMotion ? wordmark : scramble(0))
  const [leaving, setLeaving] = useState(false)
  const logo = useRef<HTMLDivElement>(null)
  const finished = useRef(false)
  const warmed = useRef(false)

  const finish = useCallback(() => {
    if (finished.current) return
    finished.current = true
    try { sessionStorage.setItem(storageKey, '1') }
    catch { /* The intro works without session storage. */ }
    onFinish()
  }, [onFinish])

  useEffect(() => {
    logo.current?.focus()
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        finish()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [finish])

  useEffect(() => {
    if (warmed.current) return
    warmed.current = true
    for (const url of [workerUrl, wasmUrl]) {
      void fetch(url, { mode: 'same-origin', priority: 'low' })
        .then((response) => response.arrayBuffer()).catch(() => {})
    }
  }, [])

  useEffect(() => {
    if (reducedMotion) {
      const timer = window.setTimeout(finish, 600)
      return () => window.clearTimeout(timer)
    }
    const started = performance.now()
    const decoding = window.setInterval(() => {
      const elapsed = performance.now() - started
      setLetters(scramble(elapsed))
      if (elapsed >= 250 + 55 * (wordmark.length - 1)) window.clearInterval(decoding)
    }, 50)
    const fade = window.setTimeout(() => setLeaving(true), fadeAt)
    const end = window.setTimeout(finish, finishAt)
    return () => {
      window.clearInterval(decoding)
      window.clearTimeout(fade)
      window.clearTimeout(end)
    }
  }, [finish, reducedMotion])

  return (
    <div className="brand-intro" data-leaving={leaving} data-static={reducedMotion}>
      {!reducedMotion && <div className="brand-intro__scan" aria-hidden="true" />}
      <div ref={logo} role="img" aria-label="Traceback" tabIndex={-1} className="focus:outline-none">
        <div className="brand-intro__logo" aria-hidden="true">
          <span>{letters.slice(0, 5)}</span>
          <span className="brand-intro__accent">{letters.slice(5, 9)}</span>
          <span className="brand-intro__accent" data-cursor={letters === wordmark}>{letters[9]}</span>
        </div>
      </div>
      <p className="brand-intro__tagline">LOG INVESTIGATION &amp; ANALYSIS</p>
    </div>
  )
}

function scramble(elapsed: number) {
  return [...wordmark].map((letter, index) =>
    elapsed >= 250 + 55 * index ? letter : glyphs[Math.floor(Math.random() * glyphs.length)]).join('')
}
