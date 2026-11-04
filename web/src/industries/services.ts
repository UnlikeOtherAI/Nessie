import {
  faBuildingColumns,
  faCalendarCheck,
  faCalendarDays,
  faCheck,
  faClipboardList,
  faCommentDots,
  faEnvelope,
  faFileInvoice,
  faFileLines,
  faHandHoldingHeart,
  faMagnifyingGlassChart,
  faMobileScreen,
  faPhone,
  faShieldHalved,
  faUserCheck,
  faUserPlus,
} from '@fortawesome/free-solid-svg-icons'
import type { IndustryStructure } from './types'

// Businesses that run on appointments, documents and people: a clinic's
// diary, an accountant's deadlines, a recruiter's candidates, a charity's
// grants and donors.

export const accountants: IndustryStructure = {
  id: 'accountants',
  key: 'accountants',
  lines: [
    {
      id: 'chase',
      icon: faEnvelope,
      stages: [
        { icon: faCalendarDays },
        { icon: faClipboardList },
        { icon: faEnvelope },
        { icon: faFileLines },
        { icon: faCheck, kind: 'done' },
      ],
    },
    {
      id: 'deadlines',
      icon: faFileInvoice,
      stages: [
        { icon: faFileInvoice },
        { icon: faClipboardList },
        { icon: faCommentDots },
        { icon: faUserCheck, kind: 'approve' },
        { icon: faCheck, kind: 'done' },
      ],
    },
    {
      id: 'onboarding',
      icon: faUserPlus,
      stages: [
        { icon: faUserPlus },
        { icon: faEnvelope },
        { icon: faClipboardList },
        { icon: faUserCheck, kind: 'approve' },
        { icon: faCheck, kind: 'done' },
      ],
    },
  ],
  next: [
    { demo: { kind: 'repeat' } },
    { demo: { kind: 'mail', to: 'hello@ashdownaccounts.example' } },
    { demo: { kind: 'approval' } },
  ],
  suite: ['mailboxes', 'documents', 'browser', 'crm', 'support', 'employees'],
}

export const charities: IndustryStructure = {
  id: 'charities',
  key: 'charities',
  lines: [
    {
      id: 'grants',
      icon: faBuildingColumns,
      stages: [
        { icon: faMagnifyingGlassChart },
        { icon: faClipboardList },
        { icon: faFileLines },
        { icon: faUserCheck, kind: 'approve' },
        { icon: faCheck, kind: 'done' },
      ],
    },
    {
      id: 'donors',
      icon: faHandHoldingHeart,
      stages: [
        { icon: faHandHoldingHeart },
        { icon: faEnvelope },
        { icon: faShieldHalved, kind: 'rule' },
        { icon: faClipboardList },
        { icon: faCheck, kind: 'done' },
      ],
    },
    {
      id: 'volunteers',
      icon: faMobileScreen,
      stages: [
        { icon: faCalendarDays },
        { icon: faMobileScreen },
        { icon: faClipboardList },
        { icon: faUserCheck, kind: 'approve' },
        { icon: faCheck, kind: 'done' },
      ],
    },
  ],
  next: [
    { demo: { kind: 'watch' } },
    { demo: { kind: 'approval' } },
    { demo: { kind: 'broadcast' } },
  ],
  suite: ['research', 'browser', 'documents', 'newsletter', 'crm', 'phone'],
}

export const clinics: IndustryStructure = {
  id: 'clinics',
  key: 'clinics',
  lines: [
    {
      id: 'booking',
      icon: faCalendarCheck,
      stages: [
        { icon: faPhone },
        { icon: faCalendarDays },
        { icon: faClipboardList },
        { icon: faShieldHalved, kind: 'rule' },
        { icon: faCalendarCheck, kind: 'done' },
      ],
    },
    {
      id: 'cancellation',
      icon: faMobileScreen,
      stages: [
        { icon: faMobileScreen },
        { icon: faClipboardList },
        { icon: faEnvelope },
        { icon: faCheck },
        { icon: faCalendarCheck, kind: 'done' },
      ],
    },
    {
      id: 'questions',
      icon: faCommentDots,
      stages: [
        { icon: faCommentDots },
        { icon: faFileLines },
        { icon: faEnvelope },
        { icon: faUserCheck, kind: 'approve' },
        { icon: faCheck, kind: 'done' },
      ],
    },
  ],
  next: [
    { demo: { kind: 'booking' } },
    { demo: { kind: 'broadcast' } },
    { demo: { kind: 'repeat' } },
  ],
  suite: ['phone', 'support', 'browser', 'crm', 'translation', 'employees'],
}

export const recruiters: IndustryStructure = {
  id: 'recruiters',
  key: 'recruiters',
  lines: [
    {
      id: 'sourcing',
      icon: faMagnifyingGlassChart,
      stages: [
        { icon: faFileLines },
        { icon: faMagnifyingGlassChart },
        { icon: faClipboardList },
        { icon: faUserCheck, kind: 'approve' },
        { icon: faCheck, kind: 'done' },
      ],
    },
    {
      id: 'screening',
      icon: faCommentDots,
      stages: [
        { icon: faEnvelope },
        { icon: faCommentDots },
        { icon: faClipboardList },
        { icon: faShieldHalved, kind: 'rule' },
        { icon: faCheck, kind: 'done' },
      ],
    },
    {
      id: 'interviews',
      icon: faCalendarCheck,
      stages: [
        { icon: faUserCheck, kind: 'approve' },
        { icon: faCalendarDays },
        { icon: faEnvelope },
        { icon: faCommentDots },
        { icon: faCalendarCheck, kind: 'done' },
      ],
    },
  ],
  next: [
    { demo: { kind: 'watch' } },
    { demo: { kind: 'handoff' } },
    { demo: { kind: 'booking' } },
  ],
  suite: ['research', 'browser', 'crm', 'phone', 'mailboxes', 'documents'],
}
