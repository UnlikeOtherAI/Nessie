// Helpers for presenting baseline foreground policy reserves, active external
// reservations, remaining Builderella capacity, and expiry countdowns across
// Overview, Machines, MachineDetail and Settings/Admin views.

import type { ExternalReservationView, FleetOverview, MachineView } from '../api/schemas';
import { formatBytes, formatTimestamp } from './format';
import { formatReservationShare } from './labels';
import { formatCountdown } from './lease';
import { foregroundShare, type ForegroundShare } from './policy';

export interface RemainingCapacity {
  baselineShare: ForegroundShare;
  effectiveCeilingCpu: number;
  effectiveCeilingMem: number;
  remainingCpu: number;
  remainingMem: number;
}

export function effectiveRemainingCapacity(machine: MachineView): RemainingCapacity {
  const baselineShare = foregroundShare(machine.policy, machine.inventory.hardware);
  if (machine.external_exclusive) {
    return {
      baselineShare,
      effectiveCeilingCpu: 0,
      effectiveCeilingMem: 0,
      remainingCpu: 0,
      remainingMem: 0,
    };
  }
  const extCpu = machine.external_reserved?.cpu_milli ?? 0;
  const extMem = machine.external_reserved?.memory_bytes ?? 0;
  const effectiveCeilingCpu = Math.max(machine.managed_ceiling.cpu_milli - extCpu, 0);
  const effectiveCeilingMem = Math.max(machine.managed_ceiling.memory_bytes - extMem, 0);
  const budgetCpu = machine.effective_budget?.cpu_milli ?? effectiveCeilingCpu;
  const budgetMem = machine.effective_budget?.memory_bytes ?? effectiveCeilingMem;
  return {
    baselineShare,
    effectiveCeilingCpu,
    effectiveCeilingMem,
    remainingCpu: Math.max(Math.min(effectiveCeilingCpu, budgetCpu) - machine.reserved.cpu_milli, 0),
    remainingMem: Math.max(Math.min(effectiveCeilingMem, budgetMem) - machine.reserved.memory_bytes, 0),
  };
}

export function baselineReserveText(machine: MachineView): string {
  const p = machine.policy;
  const minMem = p.foreground_memory_min_bytes > 0 ? ` (min ${formatBytes(p.foreground_memory_min_bytes)})` : '';
  return `${p.foreground_cpu_percent}% CPU, ${p.foreground_memory_percent}% mem${minMem}`;
}

export interface ExpiryText {
  text: string;
  title?: string;
  indefinite: boolean;
  expiring: boolean;
}

export function formatExpiry(expiresAt: number | null | undefined, now: number): ExpiryText {
  if (expiresAt === null || expiresAt === undefined) {
    return { text: 'Indefinite', indefinite: true, expiring: false };
  }
  const remainingMs = expiresAt - now;
  const title = formatTimestamp(expiresAt);
  if (remainingMs > 0) {
    return { text: `in ${formatCountdown(remainingMs)}`, title, indefinite: false, expiring: false };
  }
  return { text: 'Expiring…', title, indefinite: false, expiring: true };
}

export function reservationSummaryText(reservation: ExternalReservationView, now: number): string {
  const parts = [formatReservationShare(reservation.share)];
  if (reservation.reason) parts.push(reservation.reason);
  const expiry = formatExpiry(reservation.expires_at, now);
  parts.push(expiry.indefinite ? 'indefinite' : expiry.expiring ? 'expiring' : `expires ${expiry.text}`);
  return parts.join(' · ');
}

export interface FleetReservationRow {
  machine: MachineView;
  reservation: ExternalReservationView;
}

export function fleetReservations(fleet: FleetOverview): FleetReservationRow[] {
  const rows: FleetReservationRow[] = [];
  for (const machine of fleet.machines) {
    for (const reservation of machine.external_reservations) {
      rows.push({ machine, reservation });
    }
  }
  rows.sort((a, b) => {
    const aExp = a.reservation.expires_at ?? Number.POSITIVE_INFINITY;
    const bExp = b.reservation.expires_at ?? Number.POSITIVE_INFINITY;
    if (aExp !== bExp) return aExp - bExp;
    return a.machine.name.localeCompare(b.machine.name);
  });
  return rows;
}
