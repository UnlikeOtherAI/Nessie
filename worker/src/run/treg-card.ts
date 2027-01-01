import { TREG_MAX_CREDITS } from '@nessie/runtime'
import { AgentCardSpecSchema, type UiLanguage } from '@nessie/schemas'

const english = [
  'Would you like me to use this service? Each call costs up to {max} prepaid Nessie credits, including the 30% markup. Account approval covers future calls for you in this team.',
  'Yes, in this session', 'No', 'Yes, for my account',
] as const
const labels: Record<UiLanguage, readonly [string, string, string, string]> = {
  'en-GB': english,
  'en-US': english,
  cs: [
    'Mám tuto službu použít? Každé volání stojí nejvýše {max} předplacených kreditů Nessie včetně 30% přirážky. Souhlas pro účet platí i pro vaše další volání v tomto týmu.',
    'Ano, v této relaci', 'Ne', 'Ano, pro můj účet',
  ],
  de: [
    'Soll ich diesen Dienst nutzen? Jeder Aufruf kostet bis zu {max} vorausbezahlte Nessie-Credits inklusive 30 % Aufschlag. Die Freigabe für dein Konto gilt auch für deine künftigen Aufrufe in diesem Team.',
    'Ja, für diese Sitzung', 'Nein', 'Ja, für mein Konto',
  ],
  fr: [
    'Voulez-vous que j’utilise ce service ? Chaque appel coûte au maximum {max} crédits Nessie prépayés, majoration de 30 % comprise. L’accord pour votre compte couvre vos prochains appels dans cette équipe.',
    'Oui, pour cette session', 'Non', 'Oui, pour mon compte',
  ],
  it: [
    'Vuoi che usi questo servizio? Ogni chiamata costa fino a {max} crediti Nessie prepagati, incluso il ricarico del 30%. Il consenso per il tuo account vale anche per le tue prossime chiamate in questo team.',
    'Sì, per questa sessione', 'No', 'Sì, per il mio account',
  ],
  es: [
    '¿Quieres que use este servicio? Cada consulta cuesta hasta {max} créditos de prepago de Nessie, incluido el recargo del 30 %. La autorización para tu cuenta cubre tus próximas consultas en este equipo.',
    'Sí, en esta sesión', 'No', 'Sí, para mi cuenta',
  ],
}

export const tregCard = (language: UiLanguage, request: { reason: string; operation: string; query: string }) => {
  const [question, session, no, account] = labels[language]
  return AgentCardSpecSchema.parse({
    schemaVersion: 1,
    title: 'Treg · ' + request.operation,
    message: request.reason,
    subtitle: request.query.length > 200 ? request.query.slice(0, 199) + '…' : request.query,
    blocks: [{ type: 'text', markdown: question.replace('{max}', String(TREG_MAX_CREDITS)) }],
    actions: [
      { key: 'session', label: session, style: 'primary', submits: true },
      { key: 'no', label: no, style: 'secondary', submits: false },
      { key: 'account', label: account, style: 'secondary', submits: true },
    ],
  })
}
