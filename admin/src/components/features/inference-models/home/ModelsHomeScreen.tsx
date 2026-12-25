import { Notice } from '../../../primitives/Notice'
import { ModelsHome } from './ModelsHome'
import { useModelsPolicy } from './useModelsPolicy'

export const ModelsHomeScreen = () => {
  const { message, ...policy } = useModelsPolicy()
  return (
    <ModelsHome
      {...policy}
      notice={message ? (
        <Notice role={message.tone === 'danger' ? 'alert' : 'status'} size="sm" tone={message.tone}>{message.text}</Notice>
      ) : null}
    />
  )
}
