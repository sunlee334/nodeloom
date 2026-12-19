export type Language = 'ko' | 'en'

const preference = 'nodeloom.language'

function savedLanguage(): Language {
  try {
    return localStorage.getItem(preference) === 'en' ? 'en' : 'ko'
  } catch {
    return 'ko'
  }
}

let current = savedLanguage()

export function language() {
  return current
}

export function setLanguage(next: Language) {
  current = next
  document.documentElement.lang = next
  try {
    localStorage.setItem(preference, next)
  } catch {
    // Private windows can disable storage. The selection still applies to this tab.
  }
}

export function t(ko: string, en: string) {
  return current === 'en' ? en : ko
}
