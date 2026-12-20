import { Image, View, type ImageSourcePropType } from 'react-native'
import { NessieErrorState, NessiePager, NessieSpinner } from '../states/NessieStates'

/** The caller supplies the local source, including the active page of a PDF. */
export function NessieAttachmentPreview({
  title, image, loadingLabel, error, onRetry, page = 1, pageCount = 1, onPageChange,
}: {
  title: string
  image?: ImageSourcePropType
  loadingLabel: string
  error?: string
  onRetry?: () => void
  page?: number
  pageCount?: number
  onPageChange?: (page: number) => void
}) {
  return (
    <View style={{ flex: 1 }}>
      <View style={{ flex: 1, justifyContent: 'center' }}>
        {error !== undefined ? (
          <NessieErrorState message={error} onRetry={onRetry} />
        ) : image ? (
          <Image
            source={image}
            accessible
            accessibilityLabel={title}
            resizeMode="contain"
            style={{ width: '100%', height: '100%' }}
          />
        ) : (
          <NessieSpinner label={loadingLabel} />
        )}
      </View>
      <NessiePager
        page={page}
        pageCount={pageCount}
        hasNext={page < pageCount}
        onPrevious={() => onPageChange?.(page - 1)}
        onNext={() => onPageChange?.(page + 1)}
      />
    </View>
  )
}
