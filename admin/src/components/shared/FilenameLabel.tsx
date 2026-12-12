type FilenameLabelProps = { className?: string; text: string }

/** The stem ellipsizes at its end; the extension keeps its own unshrinking lane. */
export const FilenameLabel = ({ className, text }: FilenameLabelProps) => {
  const dot = text.lastIndexOf('.')
  const hasExtension = dot > 0 && dot < text.length - 1 && !/\s/u.test(text.slice(dot))
  const stem = hasExtension ? text.slice(0, dot) : text
  const extension = hasExtension ? text.slice(dot) : ''
  return <span aria-label={text} title={text} data-filename-label
    className={['flex min-w-0 max-w-full flex-1', className ?? ''].filter(Boolean).join(' ')}>
    <span className="min-w-0 truncate" data-filename-stem>{stem}</span>
    {extension ? <span className="shrink-0" data-filename-extension>{extension}</span> : null}
  </span>
}
