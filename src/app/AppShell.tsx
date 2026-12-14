import { Activity } from 'lucide-react'
import type { PropsWithChildren } from 'react'

export function AppShell({ children }: PropsWithChildren) {
  return (
    <div className="app-shell grid min-h-dvh grid-rows-[auto_1fr]">
      <header className="relative mx-auto flex w-full max-w-6xl items-center justify-between gap-4 px-5 py-6 sm:px-9 sm:py-8">
        <div className="flex items-center gap-3 text-lg font-semibold tracking-tight text-white">
          <span className="brand-icon grid size-9 place-items-center rounded-xl">
            <Activity size={20} aria-hidden="true" />
          </span>
          NexusLog
        </div>
        <span className="local-status flex items-center gap-2 rounded-full px-3 py-1.5 text-xs font-medium">
          <span className="size-1.5 rounded-full bg-current" aria-hidden="true" />
          Modo local
        </span>
      </header>
      <main className="app-shell__main relative mx-auto flex w-full min-w-0 max-w-6xl flex-col justify-center px-5 pt-10 pb-16 sm:px-9 sm:pt-12 sm:pb-28">
        {children}
      </main>
    </div>
  )
}
