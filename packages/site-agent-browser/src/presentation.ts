const LABELS = {
  en: [(name: string) => 'Open ' + name, (name: string) => 'Close ' + name,
    (name: string) => name + ' is unavailable.'],
  cs: [(name: string) => 'Otevřít ' + name, (name: string) => 'Zavřít ' + name,
    (name: string) => name + ' není dostupný.'],
  de: [(name: string) => name + ' öffnen', (name: string) => name + ' schließen',
    (name: string) => name + ' ist nicht verfügbar.'],
  es: [(name: string) => 'Abrir ' + name, (name: string) => 'Cerrar ' + name,
    (name: string) => name + ' no está disponible.'],
  fr: [(name: string) => 'Ouvrir ' + name, (name: string) => 'Fermer ' + name,
    (name: string) => name + ' est indisponible.'],
  it: [(name: string) => 'Apri ' + name, (name: string) => 'Chiudi ' + name,
    (name: string) => name + ' non è disponibile.'],
} as const

/** Presentation is plain text; a host name never changes admission or capabilities. */
export const siteAgentPresentation = (name: string | undefined, language: string) => {
  const title = name === undefined ? 'Nessie' : name.trim()
  if (!title || title.length > 80 || /[\u0000-\u001f\u007f]/u.test(title)) {
    throw new Error('invalid_assistant_name')
  }
  const labels = LABELS[language.split('-')[0] as keyof typeof LABELS] ?? LABELS.en
  return { title, open: labels[0](title), close: labels[1](title), unavailable: labels[2](title) }
}
