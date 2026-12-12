/** Name of the sibling folder created when an archive is unarchived. */
export const archiveFolderName = (filename: string): string =>
  filename.replace(/\.(tar\.(gz|bz2|xz)|tgz|tbz2?|txz|zip|rar|tar|7z|gz)$/i, '') || 'Archive'
