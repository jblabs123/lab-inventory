import { createContext, useCallback, useContext, useState, type ReactNode } from 'react'

type Kind = 'success' | 'error' | 'notice'
interface Toast { id: number; kind: Kind; text: string }

const ToastContext = createContext<(kind: Kind, text: string) => void>(() => {})

const STYLE: Record<Kind, string> = {
  success: 'border-emerald-300 bg-emerald-50 text-emerald-900',
  error: 'border-red-300 bg-red-50 text-red-900',
  notice: 'border-amber-300 bg-amber-50 text-amber-900',
}

let nextId = 1

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([])

  const dismiss = (id: number) => setToasts((t) => t.filter((x) => x.id !== id))

  const push = useCallback((kind: Kind, text: string) => {
    const id = nextId++
    setToasts((t) => [...t, { id, kind, text }])
    // notices (e.g. "this item is on the missing list") stay longer
    setTimeout(() => dismiss(id), kind === 'success' ? 3500 : 9000)
  }, [])

  return (
    <ToastContext.Provider value={push}>
      {children}
      <div className="fixed right-4 bottom-4 z-[100] flex w-96 max-w-[calc(100vw-2rem)] flex-col gap-2" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`flex items-start gap-3 rounded-md border px-3 py-2.5 shadow-sm ${STYLE[t.kind]}`}>
            <p className="flex-1">{t.text}</p>
            <button className="text-xs opacity-60 hover:opacity-100" onClick={() => dismiss(t.id)}>Close</button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  )
}

// eslint-disable-next-line react-refresh/only-export-components
export const useToast = () => useContext(ToastContext)
