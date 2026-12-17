import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import { ImportCard } from '../features/log-analysis/components/ImportCard'
import { AppShell } from './AppShell'
import { BrandIntro, shouldShowBrandIntro } from './BrandIntro'

export function App() {
  const [introVisible, setIntroVisible] = useState(shouldShowBrandIntro)
  const shouldRestoreFocus = useRef(introVisible)
  const main = useRef<HTMLElement>(null)
  const finishIntro = useCallback(() => setIntroVisible(false), [])
  useLayoutEffect(() => {
    if (!introVisible && shouldRestoreFocus.current) {
      shouldRestoreFocus.current = false
      main.current?.focus()
    }
  }, [introVisible])

  return (
    <>
      <AppShell introVisible={introVisible} mainRef={main}>
        <ImportCard />
      </AppShell>
      {introVisible && <BrandIntro onFinish={finishIntro} />}
    </>
  )
}
