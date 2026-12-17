import { Activity } from 'lucide-react'
import type { PropsWithChildren, Ref } from 'react'

export function AppShell({ children, introVisible, mainRef }: PropsWithChildren<{ introVisible: boolean; mainRef: Ref<HTMLElement> }>) {
  return (
    <div className="app-shell grid min-h-dvh grid-rows-[auto_1fr]" inert={introVisible} aria-hidden={introVisible || undefined}>
      <header className="relative mx-auto flex w-full max-w-6xl items-center justify-between gap-4 px-5 py-6 sm:px-9 sm:py-8">
        <div className="flex items-center gap-3 text-lg font-semibold tracking-tight text-white">
          <span className="brand-icon grid size-9 place-items-center rounded-xl">
            <Activity size={20} aria-hidden="true" />
          </span>
          Traceback
        </div>
      </header>
      <main ref={mainRef} tabIndex={-1} className="app-shell__main relative mx-auto flex w-full min-w-0 max-w-6xl flex-col justify-center px-5 pt-10 pb-16 focus:outline-none sm:px-9 sm:pt-12 sm:pb-28">
        {children}
      </main>
    </div>
  )
}
