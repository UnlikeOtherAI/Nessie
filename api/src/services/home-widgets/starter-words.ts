/** The words the starter widgets are written with, in the languages the iPhone app speaks. */
const en = {
  nextMeeting: 'Next meeting', nextMeetingAbout: 'What comes next today and when',
  noMeetings: 'Nothing more today', thenLabel: 'Then',
  today: 'Today', todayAbout: 'The rest of your day in order', freeDay: 'A clear day',
  tickets: 'My tickets', ticketsAbout: 'Your open tickets, the most urgent first', open: 'open', overdue: 'overdue',
  noTickets: 'Nothing on your plate',
  unread: 'Unread', unreadAbout: 'Unread messages in Channels', direct: 'Direct', projects: 'Projects', shared: 'Shared',
  allRead: 'All read',
  approvals: 'Waiting for you', approvalsAbout: 'Approvals your agents need', noApprovals: 'Nothing to approve',
  agents: 'Agents at work', agentsAbout: 'Live progress of the work you follow', noAgents: 'No work in progress',
}
export type HomeWidgetStarterWords = typeof en

const words: Record<string, HomeWidgetStarterWords> = {
  en,
  cs: {
    nextMeeting: 'Další schůzka', nextMeetingAbout: 'Co vás dnes čeká a kdy',
    noMeetings: 'Dnes už nic', thenLabel: 'Potom',
    today: 'Dnes', todayAbout: 'Zbytek dne popořadě', freeDay: 'Volný den',
    tickets: 'Moje úkoly', ticketsAbout: 'Vaše otevřené úkoly, nejnaléhavější první', open: 'otevřených',
    overdue: 'po termínu', noTickets: 'Nemáte nic otevřeného',
    unread: 'Nepřečtené', unreadAbout: 'Nepřečtené zprávy v Kanálech', direct: 'Přímé', projects: 'Projekty',
    shared: 'Sdílené', allRead: 'Vše přečteno',
    approvals: 'Čeká na vás', approvalsAbout: 'Schválení, která potřebují vaši agenti', noApprovals: 'Není co schvalovat',
    agents: 'Agenti pracují', agentsAbout: 'Živý průběh práce, kterou sledujete', noAgents: 'Teď se na ničem nepracuje',
  },
  de: {
    nextMeeting: 'Nächster Termin', nextMeetingAbout: 'Was heute als Nächstes kommt und wann',
    noMeetings: 'Heute nichts mehr', thenLabel: 'Danach',
    today: 'Heute', todayAbout: 'Der Rest Ihres Tages der Reihe nach', freeDay: 'Ein freier Tag',
    tickets: 'Meine Tickets', ticketsAbout: 'Ihre offenen Tickets, das dringendste zuerst', open: 'offen',
    overdue: 'überfällig', noTickets: 'Nichts offen',
    unread: 'Ungelesen', unreadAbout: 'Ungelesene Nachrichten in Kanäle', direct: 'Direkt', projects: 'Projekte',
    shared: 'Geteilt', allRead: 'Alles gelesen',
    approvals: 'Wartet auf Sie', approvalsAbout: 'Freigaben, die Ihre Agenten brauchen', noApprovals: 'Nichts freizugeben',
    agents: 'Agenten bei der Arbeit', agentsAbout: 'Der Live-Fortschritt der Arbeit, der Sie folgen',
    noAgents: 'Gerade läuft nichts',
  },
  es: {
    nextMeeting: 'Próxima reunión', nextMeetingAbout: 'Lo siguiente de hoy y a qué hora',
    noMeetings: 'Nada más por hoy', thenLabel: 'Después',
    today: 'Hoy', todayAbout: 'El resto del día en orden', freeDay: 'Día libre',
    tickets: 'Mis tickets', ticketsAbout: 'Tus tickets abiertos, primero el más urgente', open: 'abiertos',
    overdue: 'vencidos', noTickets: 'No tienes nada pendiente',
    unread: 'Sin leer', unreadAbout: 'Mensajes sin leer en Canales', direct: 'Directos', projects: 'Proyectos',
    shared: 'Compartidos', allRead: 'Todo leído',
    approvals: 'Te esperan', approvalsAbout: 'Aprobaciones que necesitan tus agentes', noApprovals: 'Nada que aprobar',
    agents: 'Agentes trabajando', agentsAbout: 'El progreso en directo del trabajo que sigues',
    noAgents: 'No hay trabajo en curso',
  },
  fr: {
    nextMeeting: 'Prochaine réunion', nextMeetingAbout: 'La suite de la journée et à quelle heure',
    noMeetings: 'Plus rien aujourd’hui', thenLabel: 'Ensuite',
    today: 'Aujourd’hui', todayAbout: 'Le reste de votre journée dans l’ordre', freeDay: 'Journée libre',
    tickets: 'Mes tickets', ticketsAbout: 'Vos tickets ouverts, le plus urgent d’abord', open: 'ouverts',
    overdue: 'en retard', noTickets: 'Rien en attente',
    unread: 'Non lus', unreadAbout: 'Les messages non lus dans Canaux', direct: 'Directs', projects: 'Projets',
    shared: 'Partagés', allRead: 'Tout est lu',
    approvals: 'En attente de vous', approvalsAbout: 'Les approbations dont vos agents ont besoin',
    noApprovals: 'Rien à approuver',
    agents: 'Agents au travail', agentsAbout: 'L’avancement en direct du travail que vous suivez',
    noAgents: 'Aucun travail en cours',
  },
  it: {
    nextMeeting: 'Prossima riunione', nextMeetingAbout: 'Cosa viene dopo oggi e quando',
    noMeetings: 'Per oggi basta', thenLabel: 'Poi',
    today: 'Oggi', todayAbout: 'Il resto della giornata in ordine', freeDay: 'Giornata libera',
    tickets: 'I miei ticket', ticketsAbout: 'I tuoi ticket aperti, prima il più urgente', open: 'aperti',
    overdue: 'scaduti', noTickets: 'Niente in sospeso',
    unread: 'Non letti', unreadAbout: 'I messaggi non letti in Canali', direct: 'Diretti', projects: 'Progetti',
    shared: 'Condivisi', allRead: 'Tutto letto',
    approvals: 'In attesa di te', approvalsAbout: 'Le approvazioni che servono ai tuoi agenti',
    noApprovals: 'Niente da approvare',
    agents: 'Agenti al lavoro', agentsAbout: 'I progressi in diretta del lavoro che segui',
    noAgents: 'Nessun lavoro in corso',
  },
}

export const HOME_WIDGET_STARTER_LANGUAGES = Object.keys(words)
export const homeWidgetStarterWords = (language: string): HomeWidgetStarterWords =>
  words[language.slice(0, 2).toLowerCase()] ?? en
