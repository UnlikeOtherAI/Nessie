import { AgentCardSpecSchema, type AgentCardSpec, type SubscriptionModelOption, type UiLanguage } from '@nessie/schemas'

const copy = {
  'en-GB': ['Choose a new model', 'This model is no longer available for your connected account. Choose a replacement below.',
    'Unavailable model', 'New model', 'Use this model', 'I’ll check the new model immediately after saving. Your original request has not been retried.'],
  'en-US': ['Choose a new model', 'This model is no longer available for your connected account. Choose a replacement below.',
    'Unavailable model', 'New model', 'Use this model', 'I’ll check the new model immediately after saving. Your original request has not been retried.'],
  cs: ['Vyberte nový model', 'Tento model již není pro váš připojený účet dostupný. Níže vyberte náhradu.',
    'Nedostupný model', 'Nový model', 'Použít tento model', 'Po uložení nový model ihned ověřím. Původní požadavek zatím nebyl zopakován.'],
  de: ['Neues Modell wählen', 'Dieses Modell ist für Ihr verbundenes Konto nicht mehr verfügbar. Wählen Sie unten einen Ersatz.',
    'Nicht verfügbares Modell', 'Neues Modell', 'Dieses Modell verwenden', 'Ich prüfe das neue Modell sofort nach dem Speichern. Ihre ursprüngliche Anfrage wurde noch nicht wiederholt.'],
  fr: ['Choisir un nouveau modèle', 'Ce modèle n’est plus disponible pour votre compte connecté. Choisissez un remplacement ci-dessous.',
    'Modèle indisponible', 'Nouveau modèle', 'Utiliser ce modèle', 'Je vérifierai le nouveau modèle dès l’enregistrement. Votre demande initiale n’a pas encore été relancée.'],
  it: ['Scegli un nuovo modello', 'Questo modello non è più disponibile per il tuo account collegato. Scegli un sostituto qui sotto.',
    'Modello non disponibile', 'Nuovo modello', 'Usa questo modello', 'Verificherò il nuovo modello subito dopo il salvataggio. La richiesta originale non è ancora stata ripetuta.'],
  es: ['Elige un nuevo modelo', 'Este modelo ya no está disponible para tu cuenta conectada. Elige un sustituto a continuación.',
    'Modelo no disponible', 'Nuevo modelo', 'Usar este modelo', 'Comprobaré el nuevo modelo en cuanto se guarde. La solicitud original aún no se ha vuelto a intentar.'],
} satisfies Record<UiLanguage, string[]>

/** Uses the universal form renderer; account options remain provider-owned. */
export const buildAgentModelReplacementCard = (input: {
  model: string; models: SubscriptionModelOption[]; language?: UiLanguage
}): AgentCardSpec | null => {
  if (!input.models.length) return null
  const [title, message, oldModel, newModel, save, next] = copy[input.language ?? 'en-GB']
  return AgentCardSpecSchema.parse({
    schemaVersion: 1, title, message,
    blocks: [
      { type: 'fields', items: [{ label: oldModel, value: input.model }] },
      { type: 'input', input: 'select', key: 'model', label: newModel, required: true,
        options: input.models.map((row) => ({ value: row.model, label: row.displayName })) },
      { type: 'text', markdown: next },
    ],
    actions: [{ key: 'replace', label: save, style: 'primary', submits: true }],
  })
}
