import { WorkflowExample } from './examples/WorkflowExample'
import { useCallback, useEffect, useState } from 'react'
import type { ReactElement } from 'react'
import { BackHandler, StatusBar } from 'react-native'
import { SafeAreaProvider } from 'react-native-safe-area-context'
import { NessieListRow, NessieSwitchRow } from '../lists/NessieListRow'
import { NessieSection } from '../lists/NessieSection'
import { NessieTopBar } from '../screens/NessieBars'
import { NessieScreen } from '../screens/NessieScreen'
import { NessieThemeProvider, builtInTheme } from '../theme/theme'
import { ChatActionsExample, OverlayStatesExample } from './examples/ComplexExamples'
import { ConversationExample, OverlaysExample } from './examples/ConversationExamples'
import { DashboardExample, DetailExample } from './examples/DetailExamples'
import { EmailExample } from './examples/EmailExample'
import { FormExample, SettingsExample, SetupExample } from './examples/FormExamples'
import { ListExample, TableExample } from './examples/ListExamples'
import type { ExampleProps } from './furniture'
import { ActionsPage, MarksPage } from './pages/ActionsPage'
import { ContainersPage, StatesPage } from './pages/ContainersPage'
import { FoundationsPage } from './pages/FoundationsPage'
import { InputsPage } from './pages/InputsPage'
import { ChartsPage } from './pages/ChartsPage'
import { ListsPage } from './pages/ListsPage'
import { ConversationPage, ScreensPage } from './pages/ScreensPage'

/**
 * One page of the gallery. `components`: every state of one family, labelled with the name to
 * type. `example`: a whole screen built only from the library, to copy the structure from.
 */
export type NessieGalleryPage = {
  id: string
  title: string
  summary: string
  kind: 'components' | 'example'
  render: (props: ExampleProps) => ReactElement
}

/**
 * Everything the gallery shows, with the same ids as the SwiftUI gallery. The catalogue
 * (`catalogue/components.json`) names the page each component is shown on; `pnpm lint:mobile-ui`
 * fails when a page id listed there is missing here or there.
 */
export const nessieGalleryPages: readonly NessieGalleryPage[] = [
  {
    id: 'foundations',
    title: 'Foundations',
    summary: 'Colour roles, type, spacing, radius, icons',
    kind: 'components',
    render: () => <FoundationsPage />,
  },
  {
    id: 'actions',
    title: 'Actions',
    summary: 'Buttons, links, icon buttons, menus',
    kind: 'components',
    render: () => <ActionsPage />,
  },
  {
    id: 'marks',
    title: 'Marks',
    summary: 'Pills, badges, chips, avatars',
    kind: 'components',
    render: () => <MarksPage />,
  },
  {
    id: 'inputs',
    title: 'Inputs',
    summary: 'Fields, selects, tabs, steppers, dates',
    kind: 'components',
    render: () => <InputsPage />,
  },
  {
    id: 'lists',
    title: 'Lists',
    summary: 'Sections and every kind of row',
    kind: 'components',
    render: () => <ListsPage />,
  },
  {
    id: 'charts',
    title: 'Charts and canvases',
    summary: 'Charts, calendars, spreadsheets, diagrams',
    kind: 'components',
    render: () => <ChartsPage />,
  },
  {
    id: 'containers',
    title: 'Containers',
    summary: 'Cards, notices, stats, steps, timelines',
    kind: 'components',
    render: () => <ContainersPage />,
  },
  {
    id: 'states',
    title: 'States and paging',
    summary: 'Empty, error, loading, load more, pager, saving',
    kind: 'components',
    render: () => <StatesPage />,
  },
  {
    id: 'screens',
    title: 'Bars and sheets',
    summary: 'Top bar, tab bar, bottom bar, sheet, select sheet',
    kind: 'components',
    render: () => <ScreensPage />,
  },
  {
    id: 'conversation',
    title: 'Conversation',
    summary: 'Messages, reactions, dividers, composer',
    kind: 'components',
    render: () => <ConversationPage />,
  },
  {
    id: 'example-list',
    title: 'List with Load more',
    summary: 'Search, filters, rows, load more, pull to refresh',
    kind: 'example',
    render: (props) => <ListExample {...props} />,
  },
  {
    id: 'example-table',
    title: 'Records with a pager',
    summary: 'Data rows read one page at a time',
    kind: 'example',
    render: (props) => <TableExample {...props} />,
  },
  {
    id: 'example-detail',
    title: 'Detail',
    summary: 'Facts, status, history, the actions that finish it',
    kind: 'example',
    render: (props) => <DetailExample {...props} />,
  },
  {
    id: 'example-form',
    title: 'Form',
    summary: 'Fields, validation, one primary action',
    kind: 'example',
    render: (props) => <FormExample {...props} />,
  },
  {
    id: 'example-email',
    title: 'Email',
    summary: 'Edited in place: heading, growing text, signature, tools',
    kind: 'example',
    render: (props) => <EmailExample {...props} />,
  },
  {
    id: 'example-settings',
    title: 'Settings',
    summary: 'Grouped rows that save as they change',
    kind: 'example',
    render: (props) => <SettingsExample {...props} />,
  },
  {
    id: 'example-conversation',
    title: 'Conversation',
    summary: 'Transcript, earlier messages, composer',
    kind: 'example',
    render: (props) => <ConversationExample {...props} />,
  },
  {
    id: 'example-chat-actions',
    title: 'Chat actions & threads',
    summary: 'Inbox rows, message actions, reactions, replies, attachments, delivery states',
    kind: 'example',
    render: (props) => <ChatActionsExample {...props} />,
  },
  {
    id: 'example-workflow',
    title: 'Workflow',
    summary: 'Move steps and connect outcomes',
    kind: 'example',
    render: (props) => <WorkflowExample {...props} />,
  },
  {
    id: 'example-dashboard',
    title: 'Dashboard',
    summary: 'Stats, progress, a short list',
    kind: 'example',
    render: (props) => <DashboardExample {...props} />,
  },
  {
    id: 'example-setup',
    title: 'Setup flow',
    summary: 'Steps, one decision per screen',
    kind: 'example',
    render: (props) => <SetupExample {...props} />,
  },
  {
    id: 'example-overlays',
    title: 'Sheets and dialogs',
    summary: 'Sheet, select sheet, confirm, toast',
    kind: 'example',
    render: (props) => <OverlaysExample {...props} />,
  },
  {
    id: 'example-overlay-states',
    title: 'Open sheets & previews',
    summary: 'Open form sheet, owner picker, paginated attachment preview, toast',
    kind: 'example',
    render: (props) => <OverlayStatesExample {...props} />,
  },
]

function Rows(props: { kind: NessieGalleryPage['kind']; onOpen: (id: string) => void }) {
  return (
    <>
      {nessieGalleryPages
        .filter((page) => page.kind === props.kind)
        .map((page) => (
          <NessieListRow
            key={page.id}
            title={page.title}
            subtitle={page.summary}
            accessory={{ kind: 'chevron' }}
            onPress={() => props.onOpen(page.id)}
          />
        ))}
    </>
  )
}

/**
 * The gallery itself: a list of the pages, a light and dark switch, and each page behind a row.
 * A host app shows it as its only screen. `initialPage` and `initialScheme` open it on one page in
 * one theme, which is how the pictures for a review are taken.
 */
export function NessieGalleryView(props: { initialPage?: string; initialScheme?: 'light' | 'dark' }) {
  const [isDark, setIsDark] = useState(props.initialScheme === 'dark')
  const [pageId, setPageId] = useState<string | null>(props.initialPage ?? null)
  const page = nessieGalleryPages.find((candidate) => candidate.id === pageId)
  const back = useCallback(() => setPageId(null), [])

  useEffect(() => {
    if (pageId === null) return undefined
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      back()
      return true
    })
    return () => subscription.remove()
  }, [pageId, back])

  return (
    <SafeAreaProvider>
      <NessieThemeProvider theme={builtInTheme(isDark ? 'dark' : 'light')}>
        <StatusBar barStyle={isDark ? 'light-content' : 'dark-content'} />
        {page === undefined ? (
          <NessieScreen surface="grouped" topBar={<NessieTopBar title="Nessie UI" />}>
            <NessieSection title="Appearance">
              <NessieSwitchRow title="Dark theme" icon="moon" value={isDark} onChange={setIsDark} />
            </NessieSection>
            <NessieSection title="Components" footer="Each specimen is labelled with the name to type.">
              <Rows kind="components" onOpen={setPageId} />
            </NessieSection>
            <NessieSection title="Example screens" footer="Whole screens built only from the library.">
              <Rows kind="example" onOpen={setPageId} />
            </NessieSection>
          </NessieScreen>
        ) : page.kind === 'components' ? (
          <NessieScreen
            key={page.id}
            width="full"
            topBar={<NessieTopBar title={page.title} leading={{ kind: 'back', onPress: back }} />}
          >
            {page.render({ onBack: back })}
          </NessieScreen>
        ) : (
          page.render({ onBack: back })
        )}
      </NessieThemeProvider>
    </SafeAreaProvider>
  )
}
