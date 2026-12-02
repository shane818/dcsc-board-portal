import type { DriveFileSource } from '../lib/drive'

/** "Source: Jane Doe's Google Drive" — so members know whose Drive a linked document lives in. */
export default function DriveSourceLabel({
  source,
  className = 'text-[11px] text-gray-400',
  prefix = 'Source:',
}: {
  source: DriveFileSource | null | undefined
  className?: string
  prefix?: string
}) {
  if (!source) return null
  const text =
    source.type === 'shared_drive' ? `the "${source.name}" shared drive` : `${possessive(source.name)} Google Drive`
  return (
    <span className={className} title={source.email ? `Owner: ${source.name} <${source.email}>` : undefined}>
      {prefix} {text}
      {source.type === 'person' && source.email && source.email !== source.name && <> ({source.email})</>}
    </span>
  )
}

function possessive(name: string): string {
  return /s$/i.test(name) ? `${name}'` : `${name}'s`
}
