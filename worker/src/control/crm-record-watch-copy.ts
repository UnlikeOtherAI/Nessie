import type { UiLanguage } from '@nessie/schemas'

/** Default notification language follows the existing push policy; never mirror UOA locale on the server. */
const COPY: Record<UiLanguage, { changed: string; structure: string; open: string }> = {
  'en-GB': { changed: 'Saved CRM changes', structure: 'CRM structure changed', open: 'Open record' },
  'en-US': { changed: 'Saved CRM changes', structure: 'CRM structure changed', open: 'Open record' },
  cs: { changed: 'Uložené změny v CRM', structure: 'Změnila se struktura v CRM', open: 'Otevřít záznam' },
  de: { changed: 'Gespeicherte CRM-Änderungen', structure: 'CRM-Struktur geändert', open: 'Datensatz öffnen' },
  fr: { changed: 'Modifications enregistrées dans le CRM', structure: 'Structure CRM modifiée', open: 'Ouvrir la fiche' },
  it: { changed: 'Modifiche salvate nel CRM', structure: 'Struttura CRM modificata', open: 'Apri scheda' },
  es: { changed: 'Cambios guardados en el CRM', structure: 'Cambió la estructura del CRM', open: 'Abrir ficha' },
}
const ATTENTION: Record<UiLanguage, string> = {
  'en-GB': 'Your CRM watch needs attention. Open the eye on the record to review it.',
  'en-US': 'Your CRM watch needs attention. Open the eye on the record to review it.',
  cs: 'Sledování v CRM vyžaduje pozornost. Zkontrolujte ho pomocí ikony oka u záznamu.',
  de: 'Ihre CRM-Beobachtung erfordert Aufmerksamkeit. Öffnen Sie das Auge am Datensatz, um sie zu prüfen.',
  fr: 'Votre surveillance CRM nécessite votre attention. Ouvrez l’œil sur la fiche pour la vérifier.',
  it: 'Il monitoraggio CRM richiede attenzione. Apri l’occhio nella scheda per verificarlo.',
  es: 'Tu vigilancia del CRM necesita atención. Abre el ojo de la ficha para revisarla.',
}
export const crmWatchNotice = (input: { language: UiLanguage; structure: boolean; summary: string;
  href: string; health?: boolean }) => {
  const copy = COPY[input.language]
  if (input.health) return `${ATTENTION[input.language]}\n\n[${copy.open}](${input.href})`
  return `${input.structure ? copy.structure : copy.changed}${input.summary ? `\n\n${input.summary}` : ''}\n\n[${copy.open}](${input.href})`
}
