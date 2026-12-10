// Interface language (English / Spanish). The English text is the key: `t('Review a paper')` returns the
// Spanish entry of the dictionary when the language is Spanish, or the English text if there is none.
// Placeholders: `t('{count} files ignored', { count: 3 })`. Plurals: `tp(3, 'main claim')`.
// Context: the same English word can need different Spanish (a claim is "Verificada", a data-check list is
// "Verificado"): `t('Verified', undefined, 'data')` looks up "Verified@data" first.
// The dossier content comes from the backend and is not translated here.

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { ES } from '@/lib/i18n/es'

export type Lang = 'en' | 'es'
export const LANGS: { value: Lang; label: string; name: string }[] = [
  { value: 'en', label: 'EN', name: 'English' },
  { value: 'es', label: 'ES', name: 'Español' },
]

const STORAGE_KEY = 'paper007.lang'

export type Params = Record<string, string | number>

function interpolate(text: string, params?: Params): string {
  if (!params) return text
  return text.replace(/\{(\w+)\}/g, (m, key: string) => (key in params ? String(params[key]) : m))
}

/** Translation of an English text (with optional placeholders and context) into `lang`. */
export function translate(lang: Lang, text: string, params?: Params, context?: string): string {
  const base = lang === 'es' ? ((context ? ES[`${text}@${context}`] : undefined) ?? ES[text] ?? text) : text
  return interpolate(base, params)
}

/** "3 main claims" / "3 afirmaciones principales". `many` defaults to the English `${one}s`. */
export function pluralize(lang: Lang, n: number, one: string, many = `${one}s`): string {
  return `${n} ${translate(lang, n === 1 ? one : many)}`
}

/** BCP 47 locale for dates and numbers. */
export function localeOf(lang: Lang): string {
  return lang === 'es' ? 'es-ES' : 'en-US'
}

function initialLang(): Lang {
  try {
    const saved = localStorage.getItem(STORAGE_KEY)
    if (saved === 'en' || saved === 'es') return saved
  } catch {
    // Storage blocked: fall back to the browser language.
  }
  return typeof navigator !== 'undefined' && navigator.language?.toLowerCase().startsWith('es') ? 'es' : 'en'
}

const LangContext = createContext<{ lang: Lang; setLang: (lang: Lang) => void }>({ lang: 'en', setLang: () => {} })

export function LanguageProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<Lang>(initialLang)
  const setLang = useCallback((next: Lang) => {
    setLangState(next)
    try {
      localStorage.setItem(STORAGE_KEY, next)
    } catch {
      // Not persisted; the choice still applies to this session.
    }
  }, [])
  useEffect(() => {
    document.documentElement.lang = lang
  }, [lang])
  const value = useMemo(() => ({ lang, setLang }), [lang, setLang])
  return <LangContext.Provider value={value}>{children}</LangContext.Provider>
}

export function useLang() {
  return useContext(LangContext)
}

/** `t(text, params)` and `tp(n, one, many)` for the current language. */
export function useT() {
  const { lang } = useLang()
  const t = useCallback((text: string, params?: Params, context?: string) => translate(lang, text, params, context), [lang])
  const tp = useCallback((n: number, one: string, many?: string) => pluralize(lang, n, one, many), [lang])
  return { t, tp, lang, locale: localeOf(lang) }
}
