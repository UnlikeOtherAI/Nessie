import type { UiLanguage } from '@nessie/schemas'
import type { DeepWaterNoticeKind } from '@nessie/schemas'

export type PushCopyKey =
  | 'someone'
  | 'genericReply'
  | 'newMessage'
  | 'mentionedChannel'
  | 'budgetThresholdTitle'
  | 'budgetThresholdWithPercentTitle'
  | 'budgetBlockedTitle'
  | 'budgetThresholdBody'
  | 'budgetEstimatePrefix'
  | 'budgetSpendUsd'
  | 'budgetSpendTokens'
  | 'budgetLegacyBody'
  | 'budgetTeamScope'
  | 'budgetProjectScope'
  | 'budgetOrganizationScope'
  | 'budgetTeamDefault'
  | 'budgetProjectDefault'
  | 'budgetOrganizationDefault'
  | 'workAssignedTitle'
  | 'workAssignedBody'
  | 'workAssignedUntitledBody'
  | 'knowledgePublishedTitle'
  | 'knowledgePublishedBody'
  | 'missedCallTitle'
  | 'missedCallBody'
  | 'workflowFailedTitle'
  | 'workflowFailedNamedTitle'
  | 'workflowFailedBody'
  | 'triggerReauthTitle'
  | 'triggerStoppedTitle'
  | 'triggerReauthBody'
  | 'triggerStoppedBody'
  | 'clientsReconnectTitle'
  | 'clientsHelpTitle'
  | 'clientsPausedTitle'
  | 'clientsServicePausedTitle'
  | 'clientsWebsiteChatBusyTitle'
  | 'clientsCustomerAttentionTitle'
  | 'clientsAttentionBody'
  | 'codingSessionWaitingTitle'
  | 'codingSessionTurnTitle'
  | 'codingSessionFailedTitle'
  | 'codingSessionClosedTitle'
  | 'codingSessionBody'
  | 'supervisorConcernTitle'
  | 'supervisorConcernBody'
  | 'shiftPublishedTitle'
  | 'shiftsPublishedTitle'
  | 'shiftChangedTitle'
  | 'shiftsChangedTitle'
  | 'shiftRemovedTitle'
  | 'shiftsRemovedTitle'
  | 'shiftDeclinedTitle'
  | 'shiftTakenTitle'
  | 'shiftBody'
  | 'shiftsBody'
  | 'shiftDeclinedBody'
  | 'shiftTakenBody'
  | 'incomingCallTitle'
  | 'incomingCallBody'
  | 'deepwaterResult'
  | 'deepwaterFailed'
  | 'deepwaterBlocked'
  | 'deepwaterIdentityChanged'
  | 'deepwaterStartUnconfirmed'
  | 'deepwaterStartIdentityChanged'
  | 'deepwaterWakeUnreachable'
  | 'deepwaterWakeCap'

type CopyValues = Record<string, string | number>

const catalogs: Record<UiLanguage, Record<PushCopyKey, string>> = {
  'en-GB': {
    someone: 'Someone',
    genericReply: 'An agent reply is ready.', newMessage: 'New message', mentionedChannel: 'mentioned you in # {{channel}}',
    budgetThresholdTitle: 'Budget alert — {{scope}}', budgetBlockedTitle: 'Budget reached — {{scope}} runs blocked',
    budgetThresholdWithPercentTitle: 'Budget alert — {{scope}} at {{percent}}%',
    budgetThresholdBody: '{{scope}} has used {{percent}}{{spend}} {{period}}.',
    budgetEstimatePrefix: 'an estimated ', budgetTeamScope: 'Team {{name}}', budgetProjectScope: 'Project {{name}}', budgetOrganizationScope: '{{name}}',
    budgetSpendUsd: '{{spent}} of {{limit}}', budgetSpendTokens: '{{spent}} of {{limit}} tokens',
    budgetLegacyBody: 'Open Usage and limits to review this budget.',
    budgetTeamDefault: 'Team budget', budgetProjectDefault: 'Project budget', budgetOrganizationDefault: 'Organisation budget',
    workAssignedTitle: 'Work assigned to you', workAssignedBody: '{{actor}} assigned “{{title}}” to you',
    workAssignedUntitledBody: '{{actor}} assigned work to you',
    knowledgePublishedTitle: 'New knowledge published', knowledgePublishedBody: '{{actor}} published “{{title}}”',
    missedCallTitle: 'Missed call', missedCallBody: '{{actor}} called in {{channel}}',
    workflowFailedTitle: 'Workflow run failed', workflowFailedNamedTitle: 'Workflow run failed — {{name}}',
    workflowFailedBody: 'A workflow run failed. Open the run to inspect what happened.',
    triggerReauthTitle: '{{name}} needs reauthorising', triggerStoppedTitle: '{{name}} stopped running',
    triggerReauthBody: 'It can no longer prove the identity it was created with, so it has stopped.',
    triggerStoppedBody: 'It cannot run and has stopped. Open it to see what needs fixing.',
    clientsReconnectTitle: 'A Clients channel needs reconnecting', clientsHelpTitle: 'An agent needs help with a customer',
    clientsServicePausedTitle: 'A customer service stopped',
    clientsWebsiteChatBusyTitle: 'Your website chat is busy today',
    clientsCustomerAttentionTitle: 'A customer conversation needs a look',
    clientsPausedTitle: 'Automatic replies to a customer are paused', clientsAttentionBody: 'Open it to see what needs doing.',
    codingSessionWaitingTitle: 'A coding session needs your answer', codingSessionTurnTitle: 'A coding session finished its turn',
    codingSessionFailedTitle: 'A coding session failed', codingSessionClosedTitle: 'A coding session ended', codingSessionBody: 'Open it to see where it stands.',
    supervisorConcernTitle: 'Something you should know', supervisorConcernBody: 'A conversation of someone you look after needs your attention.',
    shiftPublishedTitle: 'You have a new shift',
    shiftsPublishedTitle: 'You have new shifts',
    shiftChangedTitle: 'Your shift changed',
    shiftsChangedTitle: 'Your shifts changed',
    shiftRemovedTitle: 'A shift is no longer yours',
    shiftsRemovedTitle: 'Some shifts are no longer yours',
    shiftDeclinedTitle: 'Somebody cannot make a shift',
    shiftTakenTitle: 'Somebody took an open shift',
    shiftBody: '{{title}} · {{when}}',
    shiftsBody: '{{count}} in all, the first {{when}}: {{title}}',
    shiftDeclinedBody: '{{actor}} cannot make “{{title}}”, {{when}}',
    shiftTakenBody: '{{actor}} took a place on “{{title}}”, {{when}}',
    incomingCallTitle: 'Incoming call', incomingCallBody: '{{actor}} is calling in {{channel}}',
    deepwaterResult: 'Your DeepWater research has finished.', deepwaterFailed: 'Your DeepWater research didn’t finish.',
    deepwaterBlocked: 'Your DeepWater research needs you before it can be saved.', deepwaterIdentityChanged: 'Sign in again so your DeepWater research can carry on.',
    deepwaterStartUnconfirmed: 'DeepWater didn’t confirm your research brief.', deepwaterStartIdentityChanged: 'Your DeepWater research brief was closed because your sign-in has changed.',
    deepwaterWakeUnreachable: 'There’s news about your DeepWater research.', deepwaterWakeCap: 'Your agent is still planning your DeepWater research.',
  },
  'en-US': {
    someone: 'Someone',
    genericReply: 'An agent reply is ready.', newMessage: 'New message', mentionedChannel: 'mentioned you in # {{channel}}',
    budgetThresholdTitle: 'Budget alert — {{scope}}', budgetBlockedTitle: 'Budget reached — {{scope}} runs blocked',
    budgetThresholdWithPercentTitle: 'Budget alert — {{scope}} at {{percent}}%',
    budgetThresholdBody: '{{scope}} has used {{percent}}{{spend}} {{period}}.',
    budgetEstimatePrefix: 'an estimated ', budgetTeamScope: 'Team {{name}}', budgetProjectScope: 'Project {{name}}', budgetOrganizationScope: '{{name}}',
    budgetSpendUsd: '{{spent}} of {{limit}}', budgetSpendTokens: '{{spent}} of {{limit}} tokens',
    budgetLegacyBody: 'Open Usage and limits to review this budget.',
    budgetTeamDefault: 'Team budget', budgetProjectDefault: 'Project budget', budgetOrganizationDefault: 'Organization budget',
    workAssignedTitle: 'Work assigned to you', workAssignedBody: '{{actor}} assigned “{{title}}” to you',
    workAssignedUntitledBody: '{{actor}} assigned work to you',
    knowledgePublishedTitle: 'New knowledge published', knowledgePublishedBody: '{{actor}} published “{{title}}”',
    missedCallTitle: 'Missed call', missedCallBody: '{{actor}} called in {{channel}}',
    workflowFailedTitle: 'Workflow run failed', workflowFailedNamedTitle: 'Workflow run failed — {{name}}',
    workflowFailedBody: 'A workflow run failed. Open the run to inspect what happened.',
    triggerReauthTitle: '{{name}} needs reauthorizing', triggerStoppedTitle: '{{name}} stopped running',
    triggerReauthBody: 'It can no longer prove the identity it was created with, so it has stopped.',
    triggerStoppedBody: 'It cannot run and has stopped. Open it to see what needs fixing.',
    clientsReconnectTitle: 'A Clients channel needs reconnecting', clientsHelpTitle: 'An agent needs help with a customer',
    clientsServicePausedTitle: 'A customer service stopped',
    clientsWebsiteChatBusyTitle: 'Your website chat is busy today',
    clientsCustomerAttentionTitle: 'A customer conversation needs a look',
    clientsPausedTitle: 'Automatic replies to a customer are paused', clientsAttentionBody: 'Open it to see what needs doing.',
    codingSessionWaitingTitle: 'A coding session needs your answer', codingSessionTurnTitle: 'A coding session finished its turn',
    codingSessionFailedTitle: 'A coding session failed', codingSessionClosedTitle: 'A coding session ended', codingSessionBody: 'Open it to see where it stands.',
    supervisorConcernTitle: 'Something you should know', supervisorConcernBody: 'A conversation of someone you look after needs your attention.',
    shiftPublishedTitle: 'You have a new shift',
    shiftsPublishedTitle: 'You have new shifts',
    shiftChangedTitle: 'Your shift changed',
    shiftsChangedTitle: 'Your shifts changed',
    shiftRemovedTitle: 'A shift is no longer yours',
    shiftsRemovedTitle: 'Some shifts are no longer yours',
    shiftDeclinedTitle: 'Somebody cannot make a shift',
    shiftTakenTitle: 'Somebody took an open shift',
    shiftBody: '{{title}} · {{when}}',
    shiftsBody: '{{count}} in all, the first {{when}}: {{title}}',
    shiftDeclinedBody: '{{actor}} cannot make “{{title}}”, {{when}}',
    shiftTakenBody: '{{actor}} took a place on “{{title}}”, {{when}}',
    incomingCallTitle: 'Incoming call', incomingCallBody: '{{actor}} is calling in {{channel}}',
    deepwaterResult: 'Your DeepWater research has finished.', deepwaterFailed: 'Your DeepWater research didn’t finish.',
    deepwaterBlocked: 'Your DeepWater research needs you before it can be saved.', deepwaterIdentityChanged: 'Sign in again so your DeepWater research can carry on.',
    deepwaterStartUnconfirmed: 'DeepWater didn’t confirm your research brief.', deepwaterStartIdentityChanged: 'Your DeepWater research brief was closed because your sign-in has changed.',
    deepwaterWakeUnreachable: 'There’s news about your DeepWater research.', deepwaterWakeCap: 'Your agent is still planning your DeepWater research.',
  },
  cs: {
    someone: 'Někdo',
    genericReply: 'Odpověď agenta je připravena.', newMessage: 'Nová zpráva', mentionedChannel: 'zmínil/a vás v kanálu # {{channel}}',
    budgetThresholdTitle: 'Upozornění na rozpočet — {{scope}}', budgetBlockedTitle: 'Rozpočet vyčerpán — {{scope}}: běhy blokovány',
    budgetThresholdWithPercentTitle: 'Upozornění na rozpočet — {{scope}} při {{percent}} %',
    budgetThresholdBody: 'Čerpání rozpočtu: {{scope}} — {{percent}}{{spend}} {{period}}.',
    budgetEstimatePrefix: 'odhadovaných ', budgetTeamScope: 'Tým {{name}}', budgetProjectScope: 'Projekt {{name}}', budgetOrganizationScope: '{{name}}',
    budgetSpendUsd: '{{spent}} z {{limit}}', budgetSpendTokens: '{{spent}} z {{limit}} tokenů',
    budgetLegacyBody: 'Podrobnosti o rozpočtu najdete ve Využití a limitech.',
    budgetTeamDefault: 'Rozpočet týmu', budgetProjectDefault: 'Rozpočet projektu', budgetOrganizationDefault: 'Rozpočet organizace',
    workAssignedTitle: 'Byla vám přiřazena práce', workAssignedBody: '{{actor}} vám přiřadil/a „{{title}}“',
    workAssignedUntitledBody: '{{actor}} vám přiřadil/a práci',
    knowledgePublishedTitle: 'Byly zveřejněny nové znalosti', knowledgePublishedBody: '{{actor}} zveřejnil/a „{{title}}“',
    missedCallTitle: 'Zmeškaný hovor', missedCallBody: '{{actor}} volal/a v kanálu {{channel}}',
    workflowFailedTitle: 'Běh pracovního postupu selhal', workflowFailedNamedTitle: 'Běh pracovního postupu selhal — {{name}}',
    workflowFailedBody: 'Běh pracovního postupu selhal. Otevřete jej a zjistěte, co se stalo.',
    triggerReauthTitle: 'U triggeru {{name}} je potřeba znovu ověřit přístup', triggerStoppedTitle: 'Trigger {{name}} přestal běžet',
    triggerReauthBody: 'Už nemůže ověřit identitu, se kterou byl vytvořen, a proto se zastavil.',
    triggerStoppedBody: 'Nemůže běžet a zastavil se. Otevřete ho a zjistěte, co je potřeba opravit.',
    clientsReconnectTitle: 'Kanál v sekci Klienti je třeba znovu připojit', clientsHelpTitle: 'Agent potřebuje pomoc se zákazníkem',
    clientsServicePausedTitle: 'Zákaznická služba se zastavila',
    clientsWebsiteChatBusyTitle: 'Váš chat na webu má dnes hodně provozu',
    clientsCustomerAttentionTitle: 'Konverzace se zákazníkem potřebuje pozornost',
    clientsPausedTitle: 'Automatické odpovědi zákazníkovi jsou pozastavené', clientsAttentionBody: 'Otevřete upozornění a zjistěte, co je potřeba udělat.',
    codingSessionWaitingTitle: 'Programovací relace čeká na vaši odpověď', codingSessionTurnTitle: 'Programovací relace dokončila svůj krok',
    codingSessionFailedTitle: 'Programovací relace selhala', codingSessionClosedTitle: 'Programovací relace skončila', codingSessionBody: 'Otevřete ji a podívejte se, jak na tom je.',
    supervisorConcernTitle: 'Něco, o čem byste měli vědět', supervisorConcernBody: 'Konverzace někoho, o koho se staráte, potřebuje vaši pozornost.',
    shiftPublishedTitle: 'Máte novou směnu',
    shiftsPublishedTitle: 'Máte nové směny',
    shiftChangedTitle: 'Vaše směna se změnila',
    shiftsChangedTitle: 'Vaše směny se změnily',
    shiftRemovedTitle: 'Směna už není vaše',
    shiftsRemovedTitle: 'Některé směny už nejsou vaše',
    shiftDeclinedTitle: 'Někdo na směnu nemůže',
    shiftTakenTitle: 'Někdo si převzal volnou směnu',
    shiftBody: '{{title}} · {{when}}',
    shiftsBody: 'Celkem {{count}}, první {{when}}: {{title}}',
    shiftDeclinedBody: '{{actor}} nemůže na „{{title}}“, {{when}}',
    shiftTakenBody: 'Místo na „{{title}}“ je obsazeno ({{actor}}), {{when}}',
    incomingCallTitle: 'Příchozí hovor', incomingCallBody: '{{actor}} vám volá v kanálu {{channel}}',
    deepwaterResult: 'Výzkum DeepWater byl dokončen.', deepwaterFailed: 'Výzkum DeepWater nebyl dokončen.',
    deepwaterBlocked: 'Výzkum DeepWater vyžaduje vaši pozornost, než jej bude možné uložit.', deepwaterIdentityChanged: 'Znovu se přihlaste, aby mohl výzkum DeepWater pokračovat.',
    deepwaterStartUnconfirmed: 'DeepWater nepotvrdil zadání výzkumu.', deepwaterStartIdentityChanged: 'Zadání výzkumu DeepWater bylo uzavřeno, protože se změnilo vaše přihlášení.',
    deepwaterWakeUnreachable: 'Ohledně vašeho výzkumu DeepWater jsou novinky.', deepwaterWakeCap: 'Váš agent stále plánuje výzkum DeepWater.',
  },
  de: {
    someone: 'Jemand',
    genericReply: 'Eine Agentenantwort ist verfügbar.', newMessage: 'Neue Nachricht', mentionedChannel: 'hat dich in # {{channel}} erwähnt',
    budgetThresholdTitle: 'Budgetwarnung — {{scope}}', budgetBlockedTitle: 'Budget erreicht — Läufe für {{scope}} blockiert',
    budgetThresholdWithPercentTitle: 'Budgetwarnung — {{scope}} bei {{percent}} %',
    budgetThresholdBody: '{{scope}} hat {{percent}}{{spend}} {{period}} verbraucht.',
    budgetEstimatePrefix: 'geschätzt ', budgetTeamScope: 'Team {{name}}', budgetProjectScope: 'Projekt {{name}}', budgetOrganizationScope: '{{name}}',
    budgetSpendUsd: '{{spent}} von {{limit}}', budgetSpendTokens: '{{spent}} von {{limit}} Token',
    budgetLegacyBody: 'Öffnen Sie Nutzung und Limits, um dieses Budget zu prüfen.',
    budgetTeamDefault: 'Team-Budget', budgetProjectDefault: 'Projektbudget', budgetOrganizationDefault: 'Organisationsbudget',
    workAssignedTitle: 'Arbeit wurde dir zugewiesen', workAssignedBody: '{{actor}} hat dir „{{title}}“ zugewiesen',
    workAssignedUntitledBody: '{{actor}} hat dir Arbeit zugewiesen',
    knowledgePublishedTitle: 'Neues Wissen veröffentlicht', knowledgePublishedBody: '{{actor}} hat „{{title}}“ veröffentlicht',
    missedCallTitle: 'Verpasster Anruf', missedCallBody: '{{actor}} hat in {{channel}} angerufen',
    workflowFailedTitle: 'Workflow-Ausführung fehlgeschlagen', workflowFailedNamedTitle: 'Workflow-Ausführung fehlgeschlagen — {{name}}',
    workflowFailedBody: 'Eine Workflow-Ausführung ist fehlgeschlagen. Öffne sie, um die Ursache zu prüfen.',
    triggerReauthTitle: '{{name}} muss erneut autorisiert werden', triggerStoppedTitle: '{{name}} wurde angehalten',
    triggerReauthBody: 'Die bei der Erstellung verwendete Identität kann nicht mehr bestätigt werden. Der Trigger wurde angehalten.',
    triggerStoppedBody: 'Der Trigger kann nicht ausgeführt werden und wurde angehalten. Öffne ihn, um das Problem zu beheben.',
    clientsReconnectTitle: 'Ein Kanal in Klienten muss neu verbunden werden', clientsHelpTitle: 'Ein Agent braucht Hilfe bei einer Kundenanfrage',
    clientsServicePausedTitle: 'Ein Kundenservice wurde angehalten',
    clientsWebsiteChatBusyTitle: 'Dein Website-Chat hat heute viel zu tun',
    clientsCustomerAttentionTitle: 'Ein Kundengespräch braucht Aufmerksamkeit',
    clientsPausedTitle: 'Automatische Antworten in einem Kundengespräch sind pausiert', clientsAttentionBody: 'Öffne die Benachrichtigung, um zu sehen, was zu tun ist.',
    codingSessionWaitingTitle: 'Eine Coding-Sitzung wartet auf deine Antwort', codingSessionTurnTitle: 'Eine Coding-Sitzung hat ihren Schritt abgeschlossen',
    codingSessionFailedTitle: 'Eine Coding-Sitzung ist fehlgeschlagen', codingSessionClosedTitle: 'Eine Coding-Sitzung wurde beendet', codingSessionBody: 'Öffne sie, um den aktuellen Stand zu sehen.',
    supervisorConcernTitle: 'Etwas, das Sie wissen sollten', supervisorConcernBody: 'Ein Gespräch einer Person, um die Sie sich kümmern, braucht Ihre Aufmerksamkeit.',
    shiftPublishedTitle: 'Sie haben eine neue Schicht',
    shiftsPublishedTitle: 'Sie haben neue Schichten',
    shiftChangedTitle: 'Ihre Schicht hat sich geändert',
    shiftsChangedTitle: 'Ihre Schichten haben sich geändert',
    shiftRemovedTitle: 'Eine Schicht gehört nicht mehr Ihnen',
    shiftsRemovedTitle: 'Einige Schichten gehören nicht mehr Ihnen',
    shiftDeclinedTitle: 'Jemand kann eine Schicht nicht übernehmen',
    shiftTakenTitle: 'Jemand hat eine offene Schicht übernommen',
    shiftBody: '{{title}} · {{when}}',
    shiftsBody: '{{count}} insgesamt, die erste {{when}}: {{title}}',
    shiftDeclinedBody: '{{actor}} kann „{{title}}“ nicht, {{when}}',
    shiftTakenBody: '{{actor}} hat einen Platz bei „{{title}}“ übernommen, {{when}}',
    incomingCallTitle: 'Eingehender Anruf', incomingCallBody: '{{actor}} ruft in {{channel}} an',
    deepwaterResult: 'Deine DeepWater-Recherche ist abgeschlossen.', deepwaterFailed: 'Deine DeepWater-Recherche wurde nicht abgeschlossen.',
    deepwaterBlocked: 'Deine DeepWater-Recherche benötigt deine Aufmerksamkeit, bevor sie gespeichert werden kann.', deepwaterIdentityChanged: 'Melde dich erneut an, damit deine DeepWater-Recherche fortgesetzt werden kann.',
    deepwaterStartUnconfirmed: 'DeepWater hat dein Recherchebriefing nicht bestätigt.', deepwaterStartIdentityChanged: 'Dein DeepWater-Recherchebriefing wurde geschlossen, weil sich deine Anmeldung geändert hat.',
    deepwaterWakeUnreachable: 'Es gibt Neuigkeiten zu deiner DeepWater-Recherche.', deepwaterWakeCap: 'Dein Agent plant deine DeepWater-Recherche noch.',
  },
  fr: {
    someone: 'Quelqu’un',
    genericReply: 'Une réponse de l’agent est prête.', newMessage: 'Nouveau message', mentionedChannel: 'vous a mentionné dans # {{channel}}',
    budgetThresholdTitle: 'Alerte de budget — {{scope}}', budgetBlockedTitle: 'Budget atteint — {{scope}} : exécutions bloquées',
    budgetThresholdWithPercentTitle: 'Alerte de budget — {{scope}} à {{percent}} %',
    budgetThresholdBody: '{{scope}} a utilisé {{percent}}{{spend}} {{period}}.',
    budgetEstimatePrefix: 'environ ', budgetTeamScope: 'Équipe {{name}}', budgetProjectScope: 'Projet {{name}}', budgetOrganizationScope: '{{name}}',
    budgetSpendUsd: '{{spent}} sur {{limit}}', budgetSpendTokens: '{{spent}} sur {{limit}} jetons',
    budgetLegacyBody: 'Ouvrez Utilisation et limites pour consulter ce budget.',
    budgetTeamDefault: 'Budget de l’équipe', budgetProjectDefault: 'Budget du projet', budgetOrganizationDefault: 'Budget de l’organisation',
    workAssignedTitle: 'Travail qui vous est attribué', workAssignedBody: '{{actor}} vous a attribué « {{title}} »',
    workAssignedUntitledBody: '{{actor}} vous a attribué du travail',
    knowledgePublishedTitle: 'Nouveau contenu publié', knowledgePublishedBody: '{{actor}} a publié « {{title}} »',
    missedCallTitle: 'Appel manqué', missedCallBody: '{{actor}} a appelé dans {{channel}}',
    workflowFailedTitle: 'Échec de l’exécution du workflow', workflowFailedNamedTitle: 'Échec de l’exécution du workflow — {{name}}',
    workflowFailedBody: 'Une exécution du workflow a échoué. Ouvrez-la pour examiner le problème.',
    triggerReauthTitle: '{{name}} doit être autorisé à nouveau', triggerStoppedTitle: '{{name}} a cessé de fonctionner',
    triggerReauthBody: 'Il ne peut plus vérifier l’identité utilisée lors de sa création et s’est arrêté.',
    triggerStoppedBody: 'Il ne peut pas s’exécuter et s’est arrêté. Ouvrez-le pour voir ce qui doit être corrigé.',
    clientsReconnectTitle: 'Un canal de Clients doit être reconnecté', clientsHelpTitle: 'Un agent a besoin d’aide avec un client',
    clientsServicePausedTitle: 'Un service client s’est arrêté',
    clientsWebsiteChatBusyTitle: 'Votre chat de site web est très sollicité aujourd’hui',
    clientsCustomerAttentionTitle: 'Une conversation client demande votre attention',
    clientsPausedTitle: 'Les réponses automatiques à un client sont en pause', clientsAttentionBody: 'Ouvrez la notification pour voir ce qu’il faut faire.',
    codingSessionWaitingTitle: 'Une session de code attend votre réponse', codingSessionTurnTitle: 'Une session de code a terminé son tour',
    codingSessionFailedTitle: 'Une session de code a échoué', codingSessionClosedTitle: 'Une session de code est terminée', codingSessionBody: 'Ouvrez-la pour voir où elle en est.',
    supervisorConcernTitle: 'Quelque chose que vous devriez savoir', supervisorConcernBody: 'Une conversation d’une personne dont vous vous occupez demande votre attention.',
    shiftPublishedTitle: 'Vous avez un nouveau créneau',
    shiftsPublishedTitle: 'Vous avez de nouveaux créneaux',
    shiftChangedTitle: 'Votre créneau a changé',
    shiftsChangedTitle: 'Vos créneaux ont changé',
    shiftRemovedTitle: 'Un créneau ne vous revient plus',
    shiftsRemovedTitle: 'Certains créneaux ne vous reviennent plus',
    shiftDeclinedTitle: 'Quelqu’un ne peut pas prendre un créneau',
    shiftTakenTitle: 'Quelqu’un a pris un créneau libre',
    shiftBody: '{{title}} · {{when}}',
    shiftsBody: '{{count}} au total, le premier {{when}} : {{title}}',
    shiftDeclinedBody: '{{actor}} ne peut pas prendre « {{title}} », {{when}}',
    shiftTakenBody: '{{actor}} a pris une place sur « {{title}} », {{when}}',
    incomingCallTitle: 'Appel entrant', incomingCallBody: '{{actor}} vous appelle dans {{channel}}',
    deepwaterResult: 'Votre recherche DeepWater est terminée.', deepwaterFailed: 'Votre recherche DeepWater n’est pas terminée.',
    deepwaterBlocked: 'Votre recherche DeepWater a besoin de vous avant de pouvoir être enregistrée.', deepwaterIdentityChanged: 'Reconnectez-vous pour permettre à votre recherche DeepWater de continuer.',
    deepwaterStartUnconfirmed: 'DeepWater n’a pas confirmé votre brief de recherche.', deepwaterStartIdentityChanged: 'Votre brief de recherche DeepWater a été fermé car votre connexion a changé.',
    deepwaterWakeUnreachable: 'Il y a des nouvelles concernant votre recherche DeepWater.', deepwaterWakeCap: 'Votre agent prépare encore votre recherche DeepWater.',
  },
  it: {
    someone: 'Qualcuno',
    genericReply: 'La risposta dell’agente è pronta.', newMessage: 'Nuovo messaggio', mentionedChannel: 'ti ha menzionato in # {{channel}}',
    budgetThresholdTitle: 'Avviso budget — {{scope}}', budgetBlockedTitle: 'Budget raggiunto — {{scope}}: esecuzioni bloccate',
    budgetThresholdWithPercentTitle: 'Avviso budget — {{scope}} al {{percent}}%',
    budgetThresholdBody: '{{scope}} ha utilizzato {{percent}}{{spend}} {{period}}.',
    budgetEstimatePrefix: 'circa ', budgetTeamScope: 'Team {{name}}', budgetProjectScope: 'Progetto {{name}}', budgetOrganizationScope: '{{name}}',
    budgetSpendUsd: '{{spent}} su {{limit}}', budgetSpendTokens: '{{spent}} su {{limit}} token',
    budgetLegacyBody: 'Apri Utilizzo e limiti per controllare questo budget.',
    budgetTeamDefault: 'Budget del team', budgetProjectDefault: 'Budget del progetto', budgetOrganizationDefault: 'Budget dell’organizzazione',
    workAssignedTitle: 'Lavoro assegnato a te', workAssignedBody: '{{actor}} ti ha assegnato “{{title}}”',
    workAssignedUntitledBody: '{{actor}} ti ha assegnato del lavoro',
    knowledgePublishedTitle: 'Nuove informazioni pubblicate', knowledgePublishedBody: '{{actor}} ha pubblicato “{{title}}”',
    missedCallTitle: 'Chiamata persa', missedCallBody: '{{actor}} ha chiamato in {{channel}}',
    workflowFailedTitle: 'Esecuzione del workflow non riuscita', workflowFailedNamedTitle: 'Esecuzione del workflow non riuscita — {{name}}',
    workflowFailedBody: 'Un’esecuzione del workflow non è riuscita. Aprila per verificare cosa è successo.',
    triggerReauthTitle: '{{name}} richiede una nuova autorizzazione', triggerStoppedTitle: '{{name}} ha smesso di funzionare',
    triggerReauthBody: 'Non può più verificare l’identità con cui è stato creato e si è arrestato.',
    triggerStoppedBody: 'Non può funzionare e si è arrestato. Aprilo per vedere cosa occorre correggere.',
    clientsReconnectTitle: 'Un canale di Clienti deve essere ricollegato', clientsHelpTitle: 'Un agente ha bisogno di aiuto con un cliente',
    clientsServicePausedTitle: 'Un servizio clienti si è fermato',
    clientsWebsiteChatBusyTitle: 'La chat del tuo sito è molto attiva oggi',
    clientsCustomerAttentionTitle: 'Una conversazione con un cliente richiede attenzione',
    clientsPausedTitle: 'Le risposte automatiche a un cliente sono in pausa', clientsAttentionBody: 'Apri la notifica per vedere cosa occorre fare.',
    codingSessionWaitingTitle: 'Una sessione di codice attende la tua risposta', codingSessionTurnTitle: 'Una sessione di codice ha terminato il suo turno',
    codingSessionFailedTitle: 'Una sessione di codice non è riuscita', codingSessionClosedTitle: 'Una sessione di codice è terminata', codingSessionBody: 'Aprila per vedere a che punto è.',
    supervisorConcernTitle: 'Qualcosa che dovresti sapere', supervisorConcernBody: 'Una conversazione di una persona di cui ti occupi richiede la tua attenzione.',
    shiftPublishedTitle: 'Hai un nuovo turno',
    shiftsPublishedTitle: 'Hai nuovi turni',
    shiftChangedTitle: 'Il tuo turno è cambiato',
    shiftsChangedTitle: 'I tuoi turni sono cambiati',
    shiftRemovedTitle: 'Un turno non è più tuo',
    shiftsRemovedTitle: 'Alcuni turni non sono più tuoi',
    shiftDeclinedTitle: 'Qualcuno non può fare un turno',
    shiftTakenTitle: 'Qualcuno ha preso un turno aperto',
    shiftBody: '{{title}} · {{when}}',
    shiftsBody: '{{count}} in tutto, il primo {{when}}: {{title}}',
    shiftDeclinedBody: '{{actor}} non può fare «{{title}}», {{when}}',
    shiftTakenBody: '{{actor}} ha preso un posto su «{{title}}», {{when}}',
    incomingCallTitle: 'Chiamata in arrivo', incomingCallBody: '{{actor}} ti sta chiamando in {{channel}}',
    deepwaterResult: 'La tua ricerca DeepWater è terminata.', deepwaterFailed: 'La tua ricerca DeepWater non è terminata.',
    deepwaterBlocked: 'La tua ricerca DeepWater ha bisogno di te prima di poter essere salvata.', deepwaterIdentityChanged: 'Accedi di nuovo per permettere alla tua ricerca DeepWater di continuare.',
    deepwaterStartUnconfirmed: 'DeepWater non ha confermato il brief della ricerca.', deepwaterStartIdentityChanged: 'Il brief della ricerca DeepWater è stato chiuso perché il tuo accesso è cambiato.',
    deepwaterWakeUnreachable: 'Ci sono aggiornamenti sulla tua ricerca DeepWater.', deepwaterWakeCap: 'Il tuo agente sta ancora pianificando la tua ricerca DeepWater.',
  },
  es: {
    someone: 'Alguien',
    genericReply: 'La respuesta del agente está lista.', newMessage: 'Mensaje nuevo', mentionedChannel: 'te mencionó en # {{channel}}',
    budgetThresholdTitle: 'Aviso de presupuesto — {{scope}}', budgetBlockedTitle: 'Presupuesto alcanzado — {{scope}}: ejecuciones bloqueadas',
    budgetThresholdWithPercentTitle: 'Aviso de presupuesto — {{scope}} al {{percent}} %',
    budgetThresholdBody: '{{scope}} ha usado {{percent}}{{spend}} {{period}}.',
    budgetEstimatePrefix: 'unos ', budgetTeamScope: 'Equipo {{name}}', budgetProjectScope: 'Proyecto {{name}}', budgetOrganizationScope: '{{name}}',
    budgetSpendUsd: '{{spent}} de {{limit}}', budgetSpendTokens: '{{spent}} de {{limit}} tokens',
    budgetLegacyBody: 'Abre Uso y límites para revisar este presupuesto.',
    budgetTeamDefault: 'Presupuesto del equipo', budgetProjectDefault: 'Presupuesto del proyecto', budgetOrganizationDefault: 'Presupuesto de la organización',
    workAssignedTitle: 'Trabajo asignado a ti', workAssignedBody: '{{actor}} te asignó «{{title}}»',
    workAssignedUntitledBody: '{{actor}} te asignó trabajo',
    knowledgePublishedTitle: 'Nuevo conocimiento publicado', knowledgePublishedBody: '{{actor}} publicó «{{title}}»',
    missedCallTitle: 'Llamada perdida', missedCallBody: '{{actor}} llamó en {{channel}}',
    workflowFailedTitle: 'La ejecución del flujo de trabajo falló', workflowFailedNamedTitle: 'La ejecución del flujo de trabajo falló — {{name}}',
    workflowFailedBody: 'La ejecución de un flujo de trabajo falló. Ábrela para revisar qué ocurrió.',
    triggerReauthTitle: '{{name}} necesita una nueva autorización', triggerStoppedTitle: '{{name}} dejó de ejecutarse',
    triggerReauthBody: 'Ya no puede confirmar la identidad con la que se creó y se ha detenido.',
    triggerStoppedBody: 'No puede ejecutarse y se ha detenido. Ábrelo para ver qué debes corregir.',
    clientsReconnectTitle: 'Hay que volver a conectar un canal de Clientes', clientsHelpTitle: 'Un agente necesita ayuda con un cliente',
    clientsServicePausedTitle: 'Un servicio para clientes se ha detenido',
    clientsWebsiteChatBusyTitle: 'El chat de tu web tiene mucha actividad hoy',
    clientsCustomerAttentionTitle: 'Una conversación con un cliente necesita atención',
    clientsPausedTitle: 'Las respuestas automáticas a un cliente están en pausa', clientsAttentionBody: 'Abre la notificación para ver qué hay que hacer.',
    codingSessionWaitingTitle: 'Una sesión de código espera tu respuesta', codingSessionTurnTitle: 'Una sesión de código terminó su turno',
    codingSessionFailedTitle: 'Una sesión de código falló', codingSessionClosedTitle: 'Una sesión de código se cerró', codingSessionBody: 'Ábrela para ver cómo va.',
    supervisorConcernTitle: 'Algo que deberías saber', supervisorConcernBody: 'Una conversación de alguien a quien cuidas necesita tu atención.',
    shiftPublishedTitle: 'Tienes un turno nuevo',
    shiftsPublishedTitle: 'Tienes turnos nuevos',
    shiftChangedTitle: 'Tu turno ha cambiado',
    shiftsChangedTitle: 'Tus turnos han cambiado',
    shiftRemovedTitle: 'Un turno ya no es tuyo',
    shiftsRemovedTitle: 'Algunos turnos ya no son tuyos',
    shiftDeclinedTitle: 'Alguien no puede hacer un turno',
    shiftTakenTitle: 'Alguien ha cubierto un turno libre',
    shiftBody: '{{title}} · {{when}}',
    shiftsBody: '{{count}} en total, el primero {{when}}: {{title}}',
    shiftDeclinedBody: '{{actor}} no puede hacer “{{title}}”, {{when}}',
    shiftTakenBody: '{{actor}} ha cubierto un hueco en “{{title}}”, {{when}}',
    incomingCallTitle: 'Llamada entrante', incomingCallBody: '{{actor}} te está llamando en {{channel}}',
    deepwaterResult: 'Tu investigación de DeepWater ha terminado.', deepwaterFailed: 'Tu investigación de DeepWater no ha terminado.',
    deepwaterBlocked: 'Tu investigación de DeepWater necesita tu atención antes de poder guardarse.', deepwaterIdentityChanged: 'Vuelve a iniciar sesión para que tu investigación de DeepWater pueda continuar.',
    deepwaterStartUnconfirmed: 'DeepWater no confirmó el resumen de tu investigación.', deepwaterStartIdentityChanged: 'El resumen de tu investigación de DeepWater se cerró porque cambió tu inicio de sesión.',
    deepwaterWakeUnreachable: 'Hay novedades sobre tu investigación de DeepWater.', deepwaterWakeCap: 'Tu agente sigue planificando tu investigación de DeepWater.',
  },
}

export const pushCopyKeys = Object.keys(catalogs['en-GB']) as PushCopyKey[]

export const formatPushCopy = (
  locale: UiLanguage,
  key: PushCopyKey,
  values: CopyValues = {},
): string => catalogs[locale][key].replace(/\{\{([a-zA-Z]+)\}\}/gu, (placeholder, name: string) =>
  String(values[name] ?? placeholder))

export const formatBudgetSpend = (
  locale: UiLanguage,
  input: { spentUsd: number | null; costLimitUsd: number | null; spentTokens: number; tokenLimit: number | null },
): string => {
  if (input.costLimitUsd !== null && input.spentUsd !== null) {
    const currency = new Intl.NumberFormat(locale, { style: 'currency', currency: 'USD' })
    return formatPushCopy(locale, 'budgetSpendUsd', {
      spent: currency.format(input.spentUsd),
      limit: currency.format(input.costLimitUsd),
    })
  }
  const tokens = new Intl.NumberFormat(locale)
  return formatPushCopy(locale, 'budgetSpendTokens', {
    spent: tokens.format(input.spentTokens),
    limit: tokens.format(input.tokenLimit ?? 0),
  })
}

export const budgetScopeLabel = (locale: UiLanguage, scopeType: 'organization' | 'project' | 'team', name: string): string => {
  const key = scopeType === 'team' ? 'budgetTeam' : scopeType === 'project' ? 'budgetProject' : 'budgetOrganization'
  return formatPushCopy(locale, `${key}${name ? 'Scope' : 'Default'}` as PushCopyKey, { name })
}

export const budgetPeriodLabel = (locale: UiLanguage, period: 'weekly' | 'monthly' | 'yearly'): string => {
  const labels: Record<UiLanguage, Record<typeof period, string>> = {
    'en-GB': { weekly: 'this week', monthly: 'this month', yearly: 'this year' },
    'en-US': { weekly: 'this week', monthly: 'this month', yearly: 'this year' },
    cs: { weekly: 'tento týden', monthly: 'tento měsíc', yearly: 'tento rok' },
    de: { weekly: 'diese Woche', monthly: 'diesen Monat', yearly: 'dieses Jahr' },
    fr: { weekly: 'cette semaine', monthly: 'ce mois-ci', yearly: 'cette année' },
    it: { weekly: 'questa settimana', monthly: 'questo mese', yearly: 'quest’anno' },
    es: { weekly: 'esta semana', monthly: 'este mes', yearly: 'este año' },
  }
  return labels[locale][period]
}

const deepWaterNoticeKeys: Record<DeepWaterNoticeKind, PushCopyKey> = {
  result: 'deepwaterResult',
  failed: 'deepwaterFailed',
  blocked: 'deepwaterBlocked',
  identity_changed: 'deepwaterIdentityChanged',
  start_unconfirmed: 'deepwaterStartUnconfirmed',
  start_identity_changed: 'deepwaterStartIdentityChanged',
  wake_unreachable: 'deepwaterWakeUnreachable',
  wake_cap: 'deepwaterWakeCap',
}

export const formatDeepWaterNoticePush = (locale: UiLanguage, kind: DeepWaterNoticeKind): string =>
  formatPushCopy(locale, deepWaterNoticeKeys[kind])
