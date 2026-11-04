import {
  faBoxesStacked,
  faBuildingColumns,
  faCalendarCheck,
  faCalendarDays,
  faCheck,
  faClipboardList,
  faCommentDots,
  faEnvelope,
  faFileInvoice,
  faFileLines,
  faHouse,
  faMagnifyingGlassChart,
  faMobileScreen,
  faPenRuler,
  faShieldHalved,
  faTruck,
  faUserCheck,
} from '@fortawesome/free-solid-svg-icons'
import type { IndustryStructure } from './types'

// Trades that win work by being first to notice it: architects and builders
// watching councils and big companies for tenders, estate agents keeping
// every viewing warm, shops keeping every customer told.

export const architects: IndustryStructure = {
  id: 'architects',
  key: 'architects',
  lines: [
    {
      id: 'tenders',
      icon: faBuildingColumns,
      stages: [
        { icon: faBuildingColumns },
        { icon: faFileLines },
        { icon: faMagnifyingGlassChart },
        { icon: faPenRuler },
        { icon: faCheck, kind: 'done' },
      ],
    },
    {
      id: 'companies',
      icon: faMagnifyingGlassChart,
      stages: [
        { icon: faFileLines },
        { icon: faMagnifyingGlassChart },
        { icon: faEnvelope },
        { icon: faUserCheck, kind: 'approve' },
        { icon: faCalendarCheck, kind: 'done' },
      ],
    },
    {
      id: 'bid',
      icon: faPenRuler,
      stages: [
        { icon: faUserCheck, kind: 'approve' },
        { icon: faFileLines },
        { icon: faPenRuler },
        { icon: faUserCheck, kind: 'approve' },
        { icon: faCheck, kind: 'done' },
      ],
    },
  ],
  next: [
    { demo: { kind: 'watch' } },
    { demo: { kind: 'approval' } },
    { demo: { kind: 'repeat' } },
  ],
  suite: ['research', 'browser', 'documents', 'sales', 'crm', 'mailboxes'],
}

export const builders: IndustryStructure = {
  id: 'builders',
  key: 'builders',
  lines: [
    {
      id: 'tenders',
      icon: faBuildingColumns,
      stages: [
        { icon: faBuildingColumns },
        { icon: faFileLines },
        { icon: faCalendarDays },
        { icon: faClipboardList },
        { icon: faUserCheck, kind: 'approve' },
      ],
    },
    {
      id: 'quotes',
      icon: faFileInvoice,
      stages: [
        { icon: faEnvelope },
        { icon: faCommentDots },
        { icon: faFileInvoice },
        { icon: faUserCheck, kind: 'approve' },
        { icon: faCheck, kind: 'done' },
      ],
    },
    {
      id: 'site',
      icon: faTruck,
      stages: [
        { icon: faCommentDots },
        { icon: faMobileScreen },
        { icon: faTruck },
        { icon: faShieldHalved, kind: 'rule' },
        { icon: faCheck, kind: 'done' },
      ],
    },
  ],
  next: [
    { demo: { kind: 'watch' } },
    { demo: { kind: 'channel' } },
    { demo: { kind: 'stock', levels: [0.6, 0.8, 0.9] } },
  ],
  suite: ['research', 'browser', 'phone', 'crm', 'documents', 'mailboxes'],
}

export const estateAgents: IndustryStructure = {
  id: 'estate-agents',
  key: 'estateAgents',
  lines: [
    {
      id: 'enquiries',
      icon: faEnvelope,
      stages: [
        { icon: faEnvelope },
        { icon: faHouse },
        { icon: faCalendarDays },
        { icon: faShieldHalved, kind: 'rule' },
        { icon: faCalendarCheck, kind: 'done' },
      ],
    },
    {
      id: 'followup',
      icon: faCommentDots,
      stages: [
        { icon: faHouse },
        { icon: faMobileScreen },
        { icon: faClipboardList },
        { icon: faUserCheck, kind: 'approve' },
        { icon: faCheck, kind: 'done' },
      ],
    },
    {
      id: 'vendors',
      icon: faFileLines,
      stages: [
        { icon: faCalendarDays },
        { icon: faClipboardList },
        { icon: faEnvelope },
        { icon: faUserCheck, kind: 'approve' },
        { icon: faCheck, kind: 'done' },
      ],
    },
  ],
  next: [
    { demo: { kind: 'booking' } },
    { demo: { kind: 'mail', to: 'sales@hartleyhomes.example' } },
    { demo: { kind: 'repeat' } },
  ],
  suite: ['crm', 'phone', 'support', 'browser', 'mailboxes', 'employees'],
}

export const shops: IndustryStructure = {
  id: 'shops',
  key: 'shops',
  lines: [
    {
      id: 'stock',
      icon: faBoxesStacked,
      stages: [
        { icon: faTruck },
        { icon: faMagnifyingGlassChart },
        { icon: faMobileScreen },
        { icon: faUserCheck, kind: 'approve' },
        { icon: faCheck, kind: 'done' },
      ],
    },
    {
      id: 'support',
      icon: faCommentDots,
      stages: [
        { icon: faEnvelope },
        { icon: faBoxesStacked },
        { icon: faFileLines },
        { icon: faShieldHalved, kind: 'rule' },
        { icon: faCheck, kind: 'done' },
      ],
    },
    {
      id: 'campaign',
      icon: faEnvelope,
      stages: [
        { icon: faCalendarDays },
        { icon: faFileLines },
        { icon: faCommentDots },
        { icon: faUserCheck, kind: 'approve' },
        { icon: faCheck, kind: 'done' },
      ],
    },
  ],
  next: [
    { demo: { kind: 'broadcast' } },
    { demo: { kind: 'approval' } },
    { demo: { kind: 'social' } },
  ],
  suite: ['phone', 'newsletter', 'social', 'browser', 'support', 'crm'],
}
