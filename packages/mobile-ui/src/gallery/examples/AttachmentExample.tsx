import { useState } from 'react'
import { NessieAttachmentPreview } from '../../screens/NessieAttachmentPreview'

// Local raster fixtures representing two active pages.
export const proofPages = [
  'iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAAaklEQVR42q2TsQ0AIQhFnYTyT8YyzEfLJDR3DZcYo2cUitcQ' +
    '/1MUmwEtw6xIBogBaoAHGjXaCTgCzwKPNVMB/wRHeBTQZufZSagXyEH4Q3qBXgi0F/iFwEsF6RbSl5h+xvQglYxyyWc65gXV' +
    'IMIkv54xHAAAAABJRU5ErkJggg==',
  'iVBORw0KGgoAAAANSUhEUgAAABQAAAAUCAIAAAAC64paAAABYUlEQVR42mNkF9VhIBcwMVAAqKqZmY+D11wRU52dzld+7r9o' +
    'gizIHAEXLYWOYGY+jm/Xn9+KnfP30w8GBgZ5sd87Wu7Li/3++JU5bZL05pO82G2WzHVi5uNgYGDg0pRkq+5j4ORlYGDI9n0r' +
    'L/abgYGBn/tvdcQr3M6WF4Yz/8uo/0ntZ2Bg0Ff8ARfUQ2Kja75+69m3b7/g3H+qJn9imogNsL9//6HrN/dbz95EbGhj6p94' +
    'PW/hnTioXxaG4QxtZP1MH94zMECDIOnoXAYGhrijPxiOGzMwXCWQSP7+/fd3XhXjk5sIoYVhDMeNiU5h3z+zTkphfPeMgYFh' +
    '3p2dca+vkpg8v39mmV3Yd20zVp0Yml9/gTMZX39mYGBgfHJz+dn+j/+h4QdnYNHMtPYcVOfB23CDLv1+V/bpNITd+uUisnpG' +
    '9PwsyvOfi53x4Vs0F/IzsQkwsj38+wWv5qFRGAAABtmLibX6NooAAAAASUVORK5CYII=',
]

export function AttachmentExample() {
  const [page, setPage] = useState(1)
  return (
    <NessieAttachmentPreview
      title="Proof.pdf"
      image={{ uri: `data:image/png;base64,${proofPages[page - 1]}` }}
      loadingLabel="Loading…"
      page={page}
      pageCount={proofPages.length}
      onPageChange={setPage}
    />
  )
}
