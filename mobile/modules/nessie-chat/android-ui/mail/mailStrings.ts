import { chatText } from '../strings'
import { chatStrings } from '../strings.generated'

type LocaleCopy = Readonly<Record<string, string>>
type Entry = string | { one: string; few?: string; other: string }
type Catalog = Readonly<Record<string, Readonly<Record<string, Entry>>>>

const e = (
  en: string, cs: string, de: string, es: string, fr: string, it: string,
  enGB = en, enUS = en,
): LocaleCopy => ({ cs, de, en, 'en-GB': enGB, 'en-US': enUS, es, fr, it })

const mailCatalog: Catalog = {
  'Inbox': e('Inbox', 'Doručená pošta', 'Posteingang', 'Bandeja de entrada', 'Boîte de réception', 'Posta in arrivo'),
  'All Inboxes': e('All Inboxes', 'Všechny schránky', 'Alle Postfächer', 'Todas las bandejas', 'Toutes les boîtes', 'Tutte le caselle'),
  'Connect email': e('Connect email', 'Připojit e-mail', 'E-Mail verbinden', 'Conectar correo', 'Connecter une messagerie', 'Collega e-mail'),
  'Connect a mailbox in Settings to read and send email here.': e(
    'Connect a mailbox in Settings to read and send email here.',
    'Připojte poštovní schránku v Nastavení, abyste tu mohli číst a posílat e-maily.',
    'Verbinde ein Postfach in den Einstellungen, um hier E-Mails zu lesen und zu senden.',
    'Conecta un buzón en Ajustes para leer y enviar correos aquí.',
    'Connectez une boîte mail dans Réglages pour lire et envoyer des e-mails ici.',
    'Collega una casella in Impostazioni per leggere e inviare e-mail qui.',
  ),
  'Direct': e('Direct', 'Přímé', 'Direkt', 'Directos', 'Direct', 'Diretti'),
  'Shared': e('Shared', 'Sdílené', 'Geteilt', 'Compartidos', 'Partagés', 'Condivisi'),
  'Only you': e('Only you', 'Jen vy', 'Nur Sie', 'Solo tú', 'Vous uniquement', 'Solo tu'),
  'Needs sign-in': e('Needs sign-in', 'Vyžaduje přihlášení', 'Anmeldung erforderlich', 'Requiere inicio de sesión', 'Connexion requise', 'Accesso richiesto'),
  'Connection degraded': e('Connection degraded', 'Spojení omezeno', 'Verbindung eingeschränkt', 'Conexión limitada', 'Connexion dégradée', 'Connessione limitata'),
  'Mark all as read': e('Mark all as read', 'Označit vše jako přečtené', 'Alle als gelesen markieren', 'Marcar todo como leído', 'Tout marquer comme lu', 'Segna tutto come letto'),
  'Mark read': e('Mark read', 'Označit přečtené', 'Als gelesen', 'Marcar leído', 'Marquer lu', 'Segna letto'),
  'Mark unread': e('Mark unread', 'Označit nepřečtené', 'Als ungelesen', 'Marcar no leído', 'Marquer non lu', 'Segna non letto'),
  'Mark as read': e('Mark as read', 'Označit jako přečtené', 'Als gelesen markieren', 'Marcar como leído', 'Marquer comme lu', 'Segna come letto'),
  'Refresh all': e('Refresh all', 'Obnovit vše', 'Alle aktualisieren', 'Actualizar todo', 'Tout actualiser', 'Aggiorna tutto'),
  'Sync now': e('Sync now', 'Synchronizovat nyní', 'Jetzt synchronisieren', 'Sincronizar ahora', 'Synchroniser maintenant', 'Sincronizza ora'),
  'Mailbox settings': e('Mailbox settings', 'Nastavení schránky', 'Postfach-Einstellungen', 'Ajustes del buzón', 'Paramètres de la boîte', 'Impostazioni casella'),
  'New email': e('New email', 'Nový e-mail', 'Neue E-Mail', 'Nuevo correo', 'Nouvel e-mail', 'Nuova e-mail'),
  'Unread': e('Unread', 'Nepřečtené', 'Ungelesen', 'No leídos', 'Non lus', 'Non letti'),
  'Flagged': e('Flagged', 'Označené', 'Markiert', 'Marcados', 'Avec drapeau', 'Contrassegnati'),
  'Drafts': e('Drafts', 'Koncepty', 'Entwürfe', 'Borradores', 'Brouillons', 'Bozze'),
  'Sent': e('Sent', 'Odeslané', 'Gesendet', 'Enviados', 'Envoyés', 'Inviati'),
  'Junk': e('Junk', 'Nevyžádané', 'Spam', 'Correo no deseado', 'Indésirables', 'Indesiderata'),
  'Trash': e('Trash', 'Koš', 'Papierkorb', 'Papelera', 'Corbeille', 'Cestino'),
  'Folders': e('Folders', 'Složky', 'Ordner', 'Carpetas', 'Dossiers', 'Cartelle'),
  'Move to folder': e('Move to folder', 'Přesunout do složky', 'In Ordner verschieben', 'Mover a carpeta', 'Déplacer vers un dossier', 'Sposta nella cartella'),
  'Move': e('Move', 'Přesunout', 'Verschieben', 'Mover', 'Déplacer', 'Sposta'),
  'Search mail': e('Search mail', 'Hledat v poště', 'E-Mails durchsuchen', 'Buscar correo', 'Rechercher dans les e-mails', 'Cerca e-mail'),
  'Filters': e('Filters', 'Filtry', 'Filter', 'Filtros', 'Filtres', 'Filtri'),
  'From': e('From', 'Od', 'Von', 'De', 'De', 'Da'),
  'To': e('To', 'Komu', 'An', 'Para', 'À', 'A'),
  'Subject': e('Subject', 'Předmět', 'Betreff', 'Asunto', 'Objet', 'Oggetto'),
  'Since (YYYY-MM-DD)': e('Since (YYYY-MM-DD)', 'Od (RRRR-MM-DD)', 'Seit (JJJJ-MM-TT)', 'Desde (AAAA-MM-DD)', 'Depuis (AAAA-MM-JJ)', 'Dal (AAAA-MM-GG)'),
  'Clear filters': e('Clear filters', 'Vymazat filtry', 'Filter löschen', 'Limpiar filtros', 'Effacer les filtres', 'Cancella filtri'),
  'No matching emails': e('No matching emails', 'Žádné odpovídající e-maily', 'Keine passenden E-Mails', 'No hay correos coincidentes', 'Aucun e-mail correspondant', 'Nessuna e-mail corrispondente'),
  'No emails in this folder': e('No emails in this folder', 'V této složce nejsou žádné e-maily', 'Keine E-Mails in diesem Ordner', 'No hay correos en esta carpeta', 'Aucun e-mail dans ce dossier', 'Nessuna e-mail in questa cartella'),
  'No subject': e('No subject', 'Bez předmětu', 'Kein Betreff', 'Sin asunto', 'Sans objet', 'Nessun oggetto'),
  'Read': e('Read', 'Přečtené', 'Gelesen', 'Leído', 'Lu', 'Letto'),
  'Flag': e('Flag', 'Označit praporkem', 'Markieren', 'Marcar', 'Drapeau', 'Contrassegna'),
  'Unflag': e('Unflag', 'Odebrat praporek', 'Markierung entfernen', 'Desmarcar', 'Retirer le drapeau', 'Rimuovi contrassegno'),
  '%lld selected': e('%lld selected', 'Vybráno: %lld', '%lld ausgewählt', '%lld seleccionados', '%lld sélectionnés', '%lld selezionati'),
  'Select all': e('Select all', 'Vybrat vše', 'Alle auswählen', 'Seleccionar todo', 'Tout sélectionner', 'Seleziona tutto'),
  'Clear selection': e('Clear selection', 'Zrušit výběr', 'Auswahl aufheben', 'Limpiar selección', 'Effacer la sélection', 'Annulla selezione'),
  'Undo': e('Undo', 'Zpět', 'Rückgängig', 'Deshacer', 'Annuler', 'Annulla'),
  'Marked as read': e('Marked as read', 'Označeno jako přečtené', 'Als gelesen markiert', 'Marcado como leído', 'Marqué comme lu', 'Segnato come letto'),
  'Marked as unread': e('Marked as unread', 'Označeno jako nepřečtené', 'Als ungelesen markiert', 'Marcado como no leído', 'Marqué comme non lu', 'Segnato come non letto'),
  'Moved to Archive': e('Moved to Archive', 'Přesunuto do Archivu', 'Archiviert', 'Movido al archivo', 'Archivé', 'Spostato in Archivio'),
  'Moved to Trash': e('Moved to Trash', 'Přesunuto do Koše', 'In Papierkorb verschoben', 'Movido a la papelera', 'Mis à la corbeille', 'Spostato nel Cestino'),
  'Moved to %@': e('Moved to %@', 'Přesunuto do %@', 'Verschoben nach %@', 'Movido a %@', 'Déplacé vers %@', 'Spostato in %@'),
  'Flag updated': e('Flag updated', 'Označení aktualizováno', 'Markierung aktualisiert', 'Marca actualizada', 'Drapeau mis à jour', 'Contrassegno aggiornato'),
  'Open a conversation to read it here': e('Open a conversation to read it here', 'Otevřete konverzaci a přečtěte si ji zde', 'Wähle eine Unterhaltung zum Lesen aus', 'Abre una conversación para leerla aquí', 'Ouvrez une conversation pour la lire ici', 'Apri una conversazione per leggerla qui'),
  '%lld conversations selected': e('%lld conversations selected', 'Vybráno konverzací: %lld', '%lld Unterhaltungen ausgewählt', '%lld conversaciones seleccionadas', '%lld conversations sélectionnées', '%lld conversazioni selezionate'),
  'Remote images were blocked to protect your privacy': e('Remote images were blocked to protect your privacy', 'Vzdálené obrázky byly kvůli soukromí zablokovány', 'Externe Bilder wurden zum Schutz der Privatsphäre blockiert', 'Se bloquearon las imágenes remotas para proteger tu privacidad', 'Images distantes bloquées pour protéger votre vie privée', 'Le immagini remote sono state bloccate per la tua privacy'),
  'Load Remote Images': e('Load Remote Images', 'Načíst vzdálené obrázky', 'Externe Bilder laden', 'Cargar imágenes remotas', 'Charger les images distantes', 'Carica immagini remote'),
  'External sender': e('External sender', 'Externí odesílatel', 'Externer Absender', 'Remitente externo', 'Expéditeur externe', 'Mittente esterno'),
  'Show details': e('Show details', 'Zobrazit podrobnosti', 'Details anzeigen', 'Mostrar detalles', 'Afficher les détails', 'Mostra dettagli'),
  'Hide details': e('Hide details', 'Skrýt podrobnosti', 'Details ausblenden', 'Ocultar detalles', 'Masquer les détails', 'Nascondi dettagli'),
  'Show quoted text': e('Show quoted text', 'Zobrazit citovaný text', 'Zitierten Text anzeigen', 'Mostrar texto citado', 'Afficher le texte cité', 'Mostra testo citato'),
  'Hide quoted text': e('Hide quoted text', 'Skrýt citovaný text', 'Zitierten Text ausblenden', 'Ocultar texto citado', 'Masquer le texte cité', 'Nascondi testo citato'),
  'Light paper': e('Light paper', 'Světlý papír', 'Helles Papier', 'Papel claro', 'Papier clair', 'Sfondo chiaro'),
  'Dark paper': e('Dark paper', 'Tmavý papír', 'Dunkles Papier', 'Papel oscuro', 'Papier sombre', 'Sfondo scuro'),
  'Expand message': e('Expand message', 'Rozbalit zprávu', 'Nachricht erweitern', 'Expandir mensaje', 'Développer le message', 'Espandi messaggio'),
  'Fit message': e('Fit message', 'Přizpůsobit zprávu', 'Nachricht anpassen', 'Ajustar mensaje', 'Ajuster le message', 'Adatta messaggio'),
  'Delivery failure': e('Delivery failure', 'Chyba doručení', 'Zustellungsfehler', 'Error de entrega', 'Échec de remise', 'Errore di recapito'),
  'Edit & Resend': e('Edit & Resend', 'Upravit a znovu odeslat', 'Bearbeiten & erneut senden', 'Editar y reenviar', 'Modifier et renvoyer', 'Modifica e reinvia'),
  'Calendar invitation': e('Calendar invitation', 'Pozvánka do kalendáře', 'Kalendereinladung', 'Invitación de calendario', 'Invitation d’agenda', 'Invito di calendario'),
  'Accept': e('Accept', 'Přijmout', 'Annehmen', 'Aceptar', 'Accepter', 'Accetta'),
  'Tentative': e('Tentative', 'Možná', 'Mit Vorbehalt', 'Tentativa', 'Peut-être', 'In forse'),
  'Decline': e('Decline', 'Odmítnout', 'Ablehnen', 'Rechazar', 'Refuser', 'Rifiuta'),
  'Accepted': e('Accepted', 'Přijato', 'Angenommen', 'Aceptada', 'Acceptée', 'Accettato'),
  'Declined': e('Declined', 'Odmítnuto', 'Abgelehnt', 'Rechazada', 'Refusée', 'Rifiutato'),
  'Schedule conflicts': e('Schedule conflicts', 'Konflikty v rozvrhu', 'Terminkonflikte', 'Conflictos de horario', 'Conflits d’horaire', 'Conflitti in agenda'),
  'No schedule conflicts': e('No schedule conflicts', 'Žádné konflikty v rozvrhu', 'Keine Terminkonflikte', 'Sin conflictos de horario', 'Aucun conflit d’horaire', 'Nessun conflitto in agenda'),
  'Attachments': e('Attachments', 'Přílohy', 'Anhänge', 'Adjuntos', 'Pièces jointes', 'Allegati'),
  'Download All (.zip)': e('Download All (.zip)', 'Stáhnout vše (.zip)', 'Alle herunterladen (.zip)', 'Descargar todo (.zip)', 'Tout télécharger (.zip)', 'Scarica tutto (.zip)'),
  'Save to Nessie Documents': e('Save to Nessie Documents', 'Uložit do Dokumentů Nessie', 'In Nessie-Dokumenten speichern', 'Guardar en Documentos de Nessie', 'Enregistrer dans Documents Nessie', 'Salva in Documenti Nessie'),
  'Save All to Nessie Documents': e('Save All to Nessie Documents', 'Uložit vše do Dokumentů Nessie', 'Alle in Nessie-Dokumenten speichern', 'Guardar todo en Documentos de Nessie', 'Tout enregistrer dans Documents Nessie', 'Salva tutto in Documenti Nessie'),
  'Save to device': e('Save to device', 'Uložit do zařízení', 'Auf Gerät speichern', 'Guardar en el dispositivo', 'Enregistrer sur l’appareil', 'Salva sul dispositivo'),
  'Open': e('Open', 'Otevřít', 'Öffnen', 'Abrir', 'Ouvrir', 'Apri'),
  'Preview': e('Preview', 'Náhled', 'Vorschau', 'Vista previa', 'Aperçu', 'Anteprima'),
  'Download': e('Download', 'Stáhnout', 'Herunterladen', 'Descargar', 'Télécharger', 'Scarica'),
  'No installed app can open this attachment': e('No installed app can open this attachment', 'Žádná nainstalovaná aplikace neumí tuto přílohu otevřít', 'Keine installierte App kann diesen Anhang öffnen', 'Ninguna app instalada puede abrir este adjunto', 'Aucune application installée ne peut ouvrir cette pièce jointe', 'Nessuna app installata può aprire questo allegato'),
  'Saved to device': e('Saved to device', 'Uloženo do zařízení', 'Auf Gerät gespeichert', 'Guardado en el dispositivo', 'Enregistré sur l’appareil', 'Salvato sul dispositivo'),
  'Earlier messages may exist in this thread': e('Earlier messages may exist in this thread', 'V tomto vlákně mohou být starší zprávy', 'Möglicherweise gibt es ältere Nachrichten in diesem Thread', 'Puede haber mensajes anteriores en este hilo', 'Des messages antérieurs existent peut-être dans ce fil', 'Potrebbero esserci messaggi precedenti in questa discussione'),
  'Create Project Ticket': e('Create Project Ticket', 'Vytvořit projektový tiket', 'Projekt-Ticket erstellen', 'Crear ticket de proyecto', 'Créer un ticket de projet', 'Crea ticket di progetto'),
  'Send to Finance': e('Send to Finance', 'Odeslat do Financí', 'An Finanzen senden', 'Enviar a Finanzas', 'Envoyer à la Finance', 'Invia a Finanza'),
  'Share in Channel': e('Share in Channel', 'Sdílet v kanálu', 'In Kanal teilen', 'Compartir en canal', 'Partager dans le canal', 'Condividi nel canale'),
  'Ask Agent': e('Ask Agent', 'Zeptat se agenta', 'Agenten fragen', 'Preguntar al agente', 'Demander à l’agent', 'Chiedi all’agente'),
  'Summarize thread': e('Summarize thread', 'Shrnout vlákno', 'Thread zusammenfassen', 'Resumir hilo', 'Résumer le fil', 'Riassumi discussione', 'Summarise thread', 'Summarize thread'),
  'Draft a reply': e('Draft a reply', 'Navrhnout odpověď', 'Antwort entwerfen', 'Redactar respuesta', 'Rédiger une réponse', 'Prepara una risposta'),
  'Create ticket': e('Create ticket', 'Vytvořit tiket', 'Ticket erstellen', 'Crear ticket', 'Créer un ticket', 'Crea ticket'),
  'Save attachments to Docs': e('Save attachments to Docs', 'Uložit přílohy do Dokumentů', 'Anhänge in Docs speichern', 'Guardar adjuntos en Docs', 'Enregistrer les pièces jointes dans Docs', 'Salva allegati in Docs'),
  'Include attachments': e('Include attachments', 'Zahrnout přílohy', 'Anhänge einschließen', 'Incluir adjuntos', 'Inclure les pièces jointes', 'Includi allegati'),
  'Include email excerpt': e('Include email excerpt', 'Přiložit úryvek e-mailu', 'E-Mail-Auszug einschließen', 'Incluir extracto del correo', 'Inclure un extrait de l’e-mail', 'Includi estratto e-mail'),
  'Select a project': e('Select a project', 'Vyberte projekt', 'Projekt auswählen', 'Selecciona un proyecto', 'Sélectionner un projet', 'Seleziona un progetto'),
  'Select a channel': e('Select a channel', 'Vyberte kanál', 'Kanal auswählen', 'Selecciona un canal', 'Sélectionner un canal', 'Seleziona un canale'),
  'Select an attachment': e('Select an attachment', 'Vyberte přílohu', 'Anhang auswählen', 'Selecciona un adjunto', 'Sélectionner une pièce jointe', 'Seleziona un allegato'),
  'PDF, JPEG, or PNG up to 10 MiB': e('PDF, JPEG, or PNG up to 10 MiB', 'PDF, JPEG nebo PNG do 10 MiB', 'PDF, JPEG oder PNG bis 10 MiB', 'PDF, JPEG o PNG hasta 10 MiB', 'PDF, JPEG ou PNG jusqu’à 10 Mo', 'PDF, JPEG o PNG fino a 10 MiB'),
  'Amount (optional)': e('Amount (optional)', 'Částka (nepovinné)', 'Betrag (optional)', 'Importe (opcional)', 'Montant (facultatif)', 'Importo (facoltativo)'),
  'Personal mailbox confirmation': e('Personal mailbox confirmation', 'Potvrzení osobní schránky', 'Bestätigung für persönliches Postfach', 'Confirmación de buzón personal', 'Confirmation de boîte personnelle', 'Conferma casella personale'),
  'This email lives in an Only you personal mailbox. Confirm sharing it with this team project.': e('This email lives in an Only you personal mailbox. Confirm sharing it with this team project.', 'Tento e-mail je v osobní schránce Jen vy. Potvrďte sdílení s tímto týmovým projektem.', 'Diese E-Mail liegt in einem privaten Postfach (Nur Sie). Teilen mit diesem Teamprojekt bestätigen.', 'Este correo está en un buzón personal Solo tú. Confirma compartirlo con este proyecto del equipo.', 'Cet e-mail provient d’une boîte personnelle Vous uniquement. Confirmez le partage dans ce projet d’équipe.', 'Questa e-mail si trova in una casella personale Solo tu. Conferma la condivisione con questo progetto del team.'),
  'This attachment comes from an Only you personal mailbox. Confirm sending it to team Finance.': e('This attachment comes from an Only you personal mailbox. Confirm sending it to team Finance.', 'Tato příloha pochází z osobní schránky Jen vy. Potvrďte odeslání do týmových Financí.', 'Dieser Anhang stammt aus einem privaten Postfach (Nur Sie). Versand an Team-Finanzen bestätigen.', 'Este adjunto proviene de un buzón personal Solo tú. Confirma enviarlo a Finanzas del equipo.', 'Cette pièce jointe provient d’une boîte personnelle Vous uniquement. Confirmez l’envoi vers la Finance de l’équipe.', 'Questo allegato proviene da una casella personale Solo tu. Conferma l’invio a Finanza del team.'),
  'This excerpt comes from an Only you personal mailbox. Confirm posting an excerpt into this shared channel.': e('This excerpt comes from an Only you personal mailbox. Confirm posting an excerpt into this shared channel.', 'Tento úryvek pochází z osobní schránky Jen vy. Potvrďte jeho vložení do sdíleného kanálu.', 'Dieser Auszug stammt aus einem privaten Postfach (Nur Sie). Veröffentlichen im geteilten Kanal bestätigen.', 'Este extracto proviene de un buzón personal Solo tú. Confirma publicarlo en este canal compartido.', 'Cet extrait provient d’une boîte personnelle Vous uniquement. Confirmez sa publication dans ce canal partagé.', 'Questo estratto proviene da una casella personale Solo tu. Conferma la pubblicazione in questo canale condiviso.'),
  'This attachment comes from an Only you personal mailbox. Confirm saving it into a shared Docs space.': e('This attachment comes from an Only you personal mailbox. Confirm saving it into a shared Docs space.', 'Tato příloha pochází z osobní schránky Jen vy. Potvrďte uložení do sdíleného prostoru Dokumentů.', 'Dieser Anhang stammt aus einem privaten Postfach (Nur Sie). Speichern in einem geteilten Docs-Bereich bestätigen.', 'Este adjunto proviene de un buzón personal Solo tú. Confirma guardarlo en un espacio compartido de Docs.', 'Cette pièce jointe provient d’une boîte personnelle Vous uniquement. Confirmez l’enregistrement dans un espace Docs partagé.', 'Questo allegato proviene da una casella personale Solo tu. Conferma il salvataggio in uno spazio Docs condiviso.'),
  'Confirm & Share': e('Confirm & Share', 'Potvrdit a sdílet', 'Bestätigen & teilen', 'Confirmar y compartir', 'Confirmer et partager', 'Conferma e condividi'),
  'Ticket created': e('Ticket created', 'Tiket byl vytvořen', 'Ticket erstellt', 'Ticket creado', 'Ticket créé', 'Ticket creato'),
  'Sent to Finance': e('Sent to Finance', 'Odesláno do Financí', 'An Finanzen gesendet', 'Enviado a Finanzas', 'Envoyé à la Finance', 'Inviato a Finanza'),
  'Shared in channel': e('Shared in channel', 'Sdíleno v kanálu', 'Im Kanal geteilt', 'Compartido en el canal', 'Partagé dans le canal', 'Condiviso nel canale'),
  'Open in Channels': e('Open in Channels', 'Otevřít v Kanálech', 'In Kanälen öffnen', 'Abrir en Canales', 'Ouvrir dans Canaux', 'Apri nei Canali'),
  'Open in Finance': e('Open in Finance', 'Otevřít ve Financích', 'In Finanzen öffnen', 'Abrir en Finanzas', 'Ouvrir dans Finance', 'Apri in Finanza'),
  'Active email context': e('Active email context', 'Aktivní kontext e-mailu', 'Aktiver E-Mail-Kontext', 'Contexto de correo activo', 'Contexte de l’e-mail actif', 'Contesto e-mail attivo'),
  'Ask about this email…': e('Ask about this email…', 'Zeptejte se na tento e-mail…', 'Frage zu dieser E-Mail stellen…', 'Pregunta sobre este correo…', 'Posez une question sur cet e-mail…', 'Chiedi informazioni su questa e-mail…'),
  'No agents available': e('No agents available', 'Žádní dostupní agenti', 'Keine Agenten verfügbar', 'No hay agentes disponibles', 'Aucun agent disponible', 'Nessun agente disponibile'),
  'Attach from Nessie Documents': e('Attach from Nessie Documents', 'Přiložit z Dokumentů Nessie', 'Aus Nessie-Dokumenten anhängen', 'Adjuntar desde Documentos de Nessie', 'Joindre depuis Documents Nessie', 'Allega da Documenti Nessie'),
  'Select a Docs space': e('Select a Docs space', 'Vyberte prostor Dokumentů', 'Docs-Bereich auswählen', 'Selecciona un espacio de Docs', 'Sélectionner un espace Docs', 'Seleziona uno spazio Docs'),
  'Parent folder (optional)': e('Parent folder (optional)', 'Nadřazená složka (volitelné)', 'Übergeordneter Ordner (optional)', 'Carpeta superior (opcional)', 'Dossier parent (facultatif)', 'Cartella principale (facoltativo)'),
  'Root of space': e('Root of space', 'Kořen prostoru', 'Stammverzeichnis des Bereichs', 'Raíz del espacio', 'Racine de l’espace', 'Radice dello spazio'),
  'Document title': e('Document title', 'Název dokumentu', 'Dokumenttitel', 'Título del documento', 'Titre du document', 'Titolo del documento'),
  'Saved to Nessie Documents': e('Saved to Nessie Documents', 'Uloženo do Dokumentů Nessie', 'In Nessie-Dokumenten gespeichert', 'Guardado en Documentos de Nessie', 'Enregistré dans Documents Nessie', 'Salvato in Documenti Nessie'),
  'Save all': e('Save all', 'Uložit vše', 'Alle speichern', 'Guardar todo', 'Tout enregistrer', 'Salva tutto'),
  'Search documents': e('Search documents', 'Hledat dokumenty', 'Dokumente suchen', 'Buscar documentos', 'Rechercher des documents', 'Cerca documenti'),
  'Attach as file': e('Attach as file', 'Přiložit jako soubor', 'Als Datei anhängen', 'Adjuntar como archivo', 'Joindre en tant que fichier', 'Allega come file'),
  'Insert document link': e('Insert document link', 'Vložit odkaz na dokument', 'Dokumentlink einfügen', 'Insertar enlace del documento', 'Insérer le lien du document', 'Inserisci link al documento'),
  'No documents found': e('No documents found', 'Žádné dokumenty nenalezeny', 'Keine Dokumente gefunden', 'No se encontraron documentos', 'Aucun document trouvé', 'Nessun documento trovato'),
  'Reply': e('Reply', 'Odpovědět', 'Antworten', 'Responder', 'Répondre', 'Rispondi'),
  'Reply All': e('Reply All', 'Odpovědět všem', 'Allen antworten', 'Responder a todos', 'Répondre à tous', 'Rispondi a tutti'),
  'Forward': e('Forward', 'Přeposlat', 'Weiterleiten', 'Reenviar', 'Transférer', 'Inoltra'),
  'Cc / Bcc': e('Cc / Bcc', 'Kopie / Skrytá', 'Cc / Bcc', 'Cc / Cco', 'Cc / Cci', 'Cc / Ccn'),
  'Add recipient email…': e('Add recipient email…', 'Přidejte e-mail příjemce…', 'Empfänger-E-Mail hinzufügen…', 'Añadir correo de destinatario…', 'Ajouter un destinataire…', 'Aggiungi indirizzo e-mail…'),
  'Enter a valid email address': e('Enter a valid email address', 'Zadejte platnou e-mailovou adresu', 'Geben Sie eine gültige E-Mail-Adresse ein', 'Introduce una dirección de correo válida', 'Saisissez une adresse e-mail valide', 'Inserisci un indirizzo e-mail valido'),
  'Write your email…': e('Write your email…', 'Napište e-mail…', 'E-Mail schreiben…', 'Escribe tu correo…', 'Rédigez votre e-mail…', 'Scrivi la tua e-mail…'),
  'Include signature': e('Include signature', 'Vložit podpis', 'Signatur anhängen', 'Incluir firma', 'Inclure la signature', 'Includi firma'),
  'Bold': e('Bold', 'Tučné', 'Fett', 'Negrita', 'Gras', 'Grassetto'),
  'Italic': e('Italic', 'Kurzíva', 'Kursiv', 'Cursiva', 'Italique', 'Corsivo'),
  'Bullet list': e('Bullet list', 'Odrážkový seznam', 'Aufzählung', 'Lista con viñetas', 'Liste à puces', 'Elenco puntato'),
  'Numbered list': e('Numbered list', 'Číslovaný seznam', 'Nummerierte Liste', 'Lista numerada', 'Liste numérotée', 'Elenco numerato'),
  'Quote': e('Quote', 'Citace', 'Zitat', 'Cita', 'Citation', 'Citazione'),
  'Code': e('Code', 'Kód', 'Code', 'Código', 'Code', 'Codice'),
  'Link': e('Link', 'Odkaz', 'Link', 'Enlace', 'Lien', 'Link'),
  'Attach file': e('Attach file', 'Přiložit soubor', 'Datei anhängen', 'Adjuntar archivo', 'Joindre un fichier', 'Allega file'),
  'Forwarded attachments': e('Forwarded attachments', 'Přeposílané přílohy', 'Weitergeleitete Anhänge', 'Adjuntos reenviados', 'Pièces jointes transférées', 'Allegati inoltrati'),
  'Linked documents': e('Linked documents', 'Připojené dokumenty', 'Verknüpfte Dokumente', 'Documentos adjuntos', 'Documents joints', 'Documenti allegati'),
  'Draft saved': e('Draft saved', 'Koncept uložen', 'Entwurf gespeichert', 'Borrador guardado', 'Brouillon enregistré', 'Bozza salvata'),
  'Saving draft…': e('Saving draft…', 'Ukládám koncept…', 'Entwurf wird gespeichert…', 'Guardando borrador…', 'Enregistrement du brouillon…', 'Salvataggio bozza…'),
  'Send': e('Send', 'Odeslat', 'Senden', 'Enviar', 'Envoyer', 'Invia'),
  'Sending in %llds…': e('Sending in %llds…', 'Odesílání za %lld s…', 'Wird in %lld s gesendet…', 'Enviando en %lld s…', 'Envoi dans %lld s…', 'Invio tra %lld s…'),
  'Sending…': e('Sending…', 'Odesílání…', 'Wird gesendet…', 'Enviando…', 'Envoi…', 'Invio…'),
  'Email sent': e('Email sent', 'E-mail odeslán', 'E-Mail gesendet', 'Correo enviado', 'E-mail envoyé', 'E-mail inviata'),
  'Reconnect': e('Reconnect', 'Znovu připojit', 'Erneut verbinden', 'Reconectar', 'Reconnecter', 'Ricollega'),
  'Delivery failed — check Sent mail before resending': e(
    'Delivery failed — check Sent mail before resending',
    'Doručení selhalo — před opakováním zkontrolujte Odeslané',
    'Zustellung fehlgeschlagen — vor erneutem Senden unter Gesendet prüfen',
    'Error de entrega: revisa Enviados antes de reenviar',
    'Échec de remise — vérifiez les messages envoyés avant de réessayer',
    'Consegna non riuscita: controlla Posta inviata prima di reinviare',
  ),
  'Send cancelled — draft restored': e('Send cancelled — draft restored', 'Odeslání zrušeno — koncept obnoven', 'Senden abgebrochen — Entwurf wiederhergestellt', 'Envío cancelado — borrador restaurado', 'Envoi annulé — brouillon restauré', 'Invio annullato — bozza ripristinata'),
  'Could not undo — email may already be sent': e('Could not undo — email may already be sent', 'Odeslání už nelze vrátit zpět', 'Rückgängig nicht mehr möglich', 'No se pudo deshacer; puede que ya se haya enviado', 'Annulation impossible — l’e-mail est peut-être déjà envoyé', 'Impossibile annullare: l’e-mail potrebbe essere già stata inviata'),
  'No send-enabled mail account connected': e('No send-enabled mail account connected', 'Není připojen žádný účet pro odesílání pošty', 'Kein sendefähiges E-Mail-Konto verbunden', 'No hay ninguna cuenta habilitada para enviar', 'Aucun compte configuré pour l’envoi', 'Nessun account abilitato all’invio'),
  'All unread': e('All unread', 'Vše nepřečtené', 'Alle ungelesenen', 'Todos los no leídos', 'Tous les non lus', 'Tutti i non letti'),
  'Only unread': e('Only unread', 'Jen nepřečtené', 'Nur ungelesene', 'Solo no leídos', 'Uniquement les non lus', 'Solo non letti'),
  'No unread conversations': e('No unread conversations', 'Žádné nepřečtené konverzace', 'Keine ungelesenen Unterhaltungen', 'No hay conversaciones sin leer', 'Aucune conversation non lue', 'Nessuna conversazione non letta'),
  'All caught up': e('All caught up', 'Vše přečteno', 'Alles erledigt', 'Todo al día', 'Tout est à jour', 'Tutto letto'),
  'Select a conversation': e('Select a conversation', 'Vyberte konverzaci', 'Unterhaltung auswählen', 'Selecciona una conversación', 'Sélectionnez une conversation', 'Seleziona una conversazione'),
  'Followed threads': e('Followed threads', 'Sledovaná vlákna', 'Abonnierte Threads', 'Hilos seguidos', 'Fils suivis', 'Discussioni seguite'),
  'Mark project as read': e('Mark project as read', 'Označit projekt jako přečtený', 'Projekt als gelesen markieren', 'Marcar proyecto como leído', 'Marquer le projet comme lu', 'Segna progetto come letto'),
  'Mark direct as read': e('Mark direct as read', 'Označit přímé zprávy jako přečtené', 'Direktnachrichten als gelesen markieren', 'Marcar directos como leídos', 'Marquer les directs comme lus', 'Segna diretti come letti'),
  'Mark shared as read': e('Mark shared as read', 'Označit sdílené kanály jako přečtené', 'Geteilte Kanäle als gelesen markieren', 'Marcar compartidos como leídos', 'Marquer les partagés comme lus', 'Segna condivisi come letti'),
}

const formatToken = /%%|%(?:(\d+)\$)?(?:lld|@)/g

function pickPlural(language: string, count: number): 'one' | 'few' | 'other' {
  const abs = Math.abs(count)
  if (abs === 1 || (language === 'fr' && abs === 0)) return 'one'
  if (language === 'cs' && abs >= 2 && abs <= 4 && Number.isInteger(abs)) return 'few'
  return 'other'
}

export function mailText(
  palette: Record<string, string>,
  source: string,
  ...args: Array<string | number>
): string {
  if (Object.hasOwn(chatStrings, source)) {
    return chatText(palette, source, ...args)
  }
  const entry = Object.hasOwn(mailCatalog, source) ? mailCatalog[source] : undefined
  const requested = palette.language ?? 'en-GB'
  const language = entry && Object.hasOwn(entry, requested) ? requested : 'en-GB'
  const copy = entry?.[language] ?? source
  const count = args[0]
  const format = typeof copy === 'string'
    ? copy
    : (typeof count === 'number' ? copy[pickPlural(language, count)] : undefined) ?? copy.other
  let nextArg = 0
  return format.replace(formatToken, (token, pos: string | undefined) => {
    if (token === '%%') return '%'
    const value = args[pos === undefined ? nextArg++ : Number(pos) - 1]
    return value === undefined ? token : String(value)
  })
}
