import {
  faBeerMugEmpty,
  faBoxesStacked,
  faBullhorn,
  faCalendarCheck,
  faCalendarDays,
  faCheck,
  faClipboardList,
  faCommentDots,
  faEnvelope,
  faFileLines,
  faKey,
  faLanguage,
  faMagnifyingGlassChart,
  faMobileScreen,
  faPhone,
  faShieldHalved,
  faStar,
  faTriangleExclamation,
  faTruck,
  faUserCheck,
  faUtensils,
} from '@fortawesome/free-solid-svg-icons'
import type { IndustryStructure } from './types'

// Places people visit and buy from: an escape room, a restaurant, a hotel,
// a brewery. The customer writes at midnight, in their own language, and the
// stock is always one busy weekend from running out.

export const breweries: IndustryStructure = {
  id: 'breweries',
  key: 'breweries',
  lines: [
    {
      id: 'leads',
      icon: faMagnifyingGlassChart,
      stages: [
        { icon: faFileLines },
        { icon: faMagnifyingGlassChart },
        { icon: faClipboardList },
        { icon: faBoxesStacked },
        { icon: faCheck, kind: 'done' },
      ],
    },
    {
      id: 'outreach',
      icon: faMobileScreen,
      stages: [
        { icon: faUserCheck, kind: 'approve' },
        { icon: faMobileScreen },
        { icon: faCommentDots },
        { icon: faEnvelope },
        { icon: faCalendarCheck, kind: 'done' },
      ],
    },
    {
      id: 'stock',
      icon: faBeerMugEmpty,
      stages: [
        { icon: faEnvelope },
        { icon: faBoxesStacked },
        { icon: faClipboardList },
        { icon: faShieldHalved, kind: 'rule' },
        { icon: faCheck, kind: 'done' },
      ],
    },
  ],
  next: [
    { demo: { kind: 'watch' } },
    { demo: { kind: 'channel' } },
    { demo: { kind: 'stock', levels: [0.95, 0.5, 0.85] } },
  ],
  suite: ['sales', 'research', 'browser', 'phone', 'crm', 'mailboxes'],
}

export const escapeRooms: IndustryStructure = {
  id: 'escape-rooms',
  key: 'escapeRooms',
  lines: [
    {
      id: 'bookings',
      icon: faCalendarCheck,
      stages: [
        { icon: faFileLines },
        { icon: faLanguage },
        { icon: faCalendarDays },
        { icon: faShieldHalved, kind: 'rule' },
        { icon: faCalendarCheck, kind: 'done' },
      ],
    },
    {
      id: 'incident',
      icon: faTriangleExclamation,
      stages: [
        { icon: faTriangleExclamation },
        { icon: faCalendarDays },
        { icon: faEnvelope },
        { icon: faUserCheck, kind: 'approve' },
        { icon: faCheck, kind: 'done' },
      ],
    },
    {
      id: 'newsletter',
      icon: faBullhorn,
      stages: [
        { icon: faFileLines },
        { icon: faLanguage },
        { icon: faUserCheck, kind: 'approve' },
        { icon: faEnvelope },
        { icon: faCheck, kind: 'done' },
      ],
    },
  ],
  next: [
    { demo: { kind: 'booking' } },
    { demo: { kind: 'broadcast' } },
    { demo: { kind: 'repeat' } },
  ],
  suite: ['support', 'translation', 'newsletter', 'browser', 'crm', 'mailboxes'],
}

export const hotels: IndustryStructure = {
  id: 'hotels',
  key: 'hotels',
  lines: [
    {
      id: 'enquiry',
      icon: faEnvelope,
      stages: [
        { icon: faEnvelope },
        { icon: faCalendarDays },
        { icon: faFileLines },
        { icon: faShieldHalved, kind: 'rule' },
        { icon: faCalendarCheck, kind: 'done' },
      ],
    },
    {
      id: 'arrival',
      icon: faKey,
      stages: [
        { icon: faCalendarDays },
        { icon: faFileLines },
        { icon: faLanguage },
        { icon: faMobileScreen },
        { icon: faCheck, kind: 'done' },
      ],
    },
    {
      id: 'phone',
      icon: faPhone,
      stages: [
        { icon: faPhone },
        { icon: faCommentDots },
        { icon: faFileLines },
        { icon: faClipboardList },
        { icon: faUserCheck, kind: 'approve' },
      ],
    },
  ],
  next: [
    { demo: { kind: 'mail', to: 'stay@seaviewhouse.example' } },
    { demo: { kind: 'broadcast' } },
    { demo: { kind: 'channel' } },
  ],
  suite: ['phone', 'translation', 'support', 'browser', 'crm', 'mailboxes'],
}

export const restaurants: IndustryStructure = {
  id: 'restaurants',
  key: 'restaurants',
  lines: [
    {
      id: 'stock',
      icon: faBoxesStacked,
      stages: [
        { icon: faBoxesStacked },
        { icon: faMagnifyingGlassChart },
        { icon: faClipboardList },
        { icon: faUserCheck, kind: 'approve' },
        { icon: faTruck, kind: 'done' },
      ],
    },
    {
      id: 'reviews',
      icon: faStar,
      stages: [
        { icon: faStar },
        { icon: faCalendarDays },
        { icon: faCommentDots },
        { icon: faShieldHalved, kind: 'rule' },
        { icon: faCheck, kind: 'done' },
      ],
    },
    {
      id: 'regulars',
      icon: faMobileScreen,
      stages: [
        { icon: faUtensils },
        { icon: faMobileScreen },
        { icon: faUserCheck, kind: 'approve' },
        { icon: faEnvelope },
        { icon: faCalendarCheck, kind: 'done' },
      ],
    },
  ],
  next: [
    { demo: { kind: 'stock', levels: [0.9, 0.7, 0.8] } },
    { demo: { kind: 'social' } },
    { demo: { kind: 'booking' } },
  ],
  suite: ['phone', 'social', 'browser', 'crm', 'support', 'employees'],
}
