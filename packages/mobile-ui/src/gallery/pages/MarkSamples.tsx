import { NessieBrandMark, markNames } from '../../marks/NessieBrandMark'
import { NessieAvatar, NessieDot, NessiePill } from '../../marks/NessiePill'
import { NessieStageMark } from '../../marks/NessieStageMark'
import type { NessieStage } from '../../marks/NessieStageMark'
import { personTones } from '../../theme/tokens.generated'
import type { PersonTone } from '../../theme/tokens.generated'
import { Flow } from '../furniture'

export function BrandMarkSample() {
  return (
    <Flow>
      {markNames.map((name) => (
        <NessieBrandMark key={name} name={name} size="xl" label={name} />
      ))}
      <NessieAvatar name="Priya Novak" mark="whatsapp" />
    </Flow>
  )
}

const client: NessieStage = { face: 'laugh', color: '#54b87a' }
const trial: NessieStage = { icon: 'trophy', tone: 'success' }
const stages: NessieStage[] = [
  { face: 'smile', color: '#88929e' },
  { face: 'meh', color: '#54a9ed' },
  { face: 'smilePlus', color: '#eb9742' },
  client,
  { face: 'frown', color: '#d57578' },
  { face: 'annoyed', color: '#a48acc' },
  trial,
  { icon: 'handshake', tone: 'info' },
  {},
]

export function StageMarkSample() {
  return (
    <>
      <Flow>
        {stages.map((stage, index) => (
          <NessieStageMark key={index} stage={stage} size="lg" />
        ))}
      </Flow>
      <Flow>
        <NessiePill text="Client" stage={client} />
        <NessiePill text="Trial" stage={trial} />
      </Flow>
      <Flow>
        {(Object.keys(personTones) as PersonTone[]).map((person) => (
          <NessieDot key={person} person={person} label={person} />
        ))}
      </Flow>
    </>
  )
}
