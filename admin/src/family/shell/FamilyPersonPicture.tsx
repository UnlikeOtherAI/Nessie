import type { CSSProperties } from 'react'
import { FamDisc } from '@nessie/family-ui'

import type { PersonPicture } from '../../components/shared/person-picture'
import { familyPerson } from './people'
import { useFamilyColours } from './useFamilyColours'

/** One of the family at any size: their picture, or their letter in their own colour. */
const FamilyPersonPicture = ({ size, ...person }: PersonPicture) => {
  const colours = useFamilyColours()
  const colour = (person.userId ? colours.get(person.userId) : undefined) ?? 'family'
  return (
    <span className="family-person" style={{ '--fam-disc': `${size}px` } as CSSProperties}>
      <FamDisc person={familyPerson({ ...person, colour })} />
    </span>
  )
}

/** What the family shell gives `PersonPictureContext`. */
export const drawFamilyPerson = (person: PersonPicture) => <FamilyPersonPicture {...person} />
