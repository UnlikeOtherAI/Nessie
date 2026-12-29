// External reservation management card on a single machine's detail page:
// baseline foreground reserve, active external leases, remaining Builderella
// capacity, and creation/renewal/release controls.

import { useState, type FormEvent } from 'react';
import {
  useCreateReservation,
  useReleaseReservation,
  useRenewReservation,
  useReservationManagementSupport,
} from '../api/hooks';
import type { CreateReservationRequest, MachineView, WhoAmI } from '../api/schemas';
import { Card, Chip, ErrorPanel, Fact, Facts, Field, NumberField } from './ui';
import { formatBytes, formatCpu, formatResources } from '../lib/format';
import { formatReservationShare } from '../lib/labels';
import { baselineReserveText, effectiveRemainingCapacity, formatExpiry } from '../lib/reservations';

const GIB = 1024 ** 3;
type ReservationMode = 'percent' | 'whole' | 'resources';

const DURATION_CHOICES: { value: string; label: string }[] = [
  { value: '1800', label: '30 minutes' },
  { value: '3600', label: '1 hour' },
  { value: '7200', label: '2 hours' },
  { value: '14400', label: '4 hours' },
  { value: '28800', label: '8 hours' },
  { value: '86400', label: '24 hours' },
];

export function ExternalReservationsCard({
  machine,
  now,
  who,
}: {
  machine: MachineView;
  now: number;
  who: WhoAmI | undefined;
}) {
  const create = useCreateReservation(machine.id);
  const renew = useRenewReservation();
  const release = useReleaseReservation();
  const [showForm, setShowForm] = useState(false);
  const [mode, setMode] = useState<ReservationMode>('percent');
  const [cpuPercent, setCpuPercent] = useState<number | null>(50);
  const [memoryPercent, setMemoryPercent] = useState<number | null>(50);
  const [cpus, setCpus] = useState<number | null>(4);
  const [memoryGib, setMemoryGib] = useState<number | null>(16);
  const [diskGib, setDiskGib] = useState<number | null>(null);
  const [duration, setDuration] = useState<string>('7200');
  const [reason, setReason] = useState('');

  const canReserve = who?.role === 'developer' || who?.role === 'admin';
  const isAdmin = who?.role === 'admin';
  const retired = machine.lifecycle === 'retired' || machine.lifecycle === 'revoked';
  const support = useReservationManagementSupport(canReserve);
  const mutationsSupported = support.data === 'supported';
  const hw = machine.inventory.hardware;

  const buildRequest = (): CreateReservationRequest | string => {
    const diskBytes = diskGib !== null && diskGib > 0 ? Math.round(diskGib * GIB) : 0;
    let share: CreateReservationRequest['share'];
    if (mode === 'whole') {
      share = { kind: 'whole' };
    } else if (mode === 'percent') {
      const cpu = cpuPercent ?? 0;
      const mem = memoryPercent ?? 0;
      if (!Number.isInteger(cpu) || cpu < 0 || cpu > 100) return 'CPU percentage must be a whole number from 0 to 100.';
      if (!Number.isInteger(mem) || mem < 0 || mem > 100) return 'Memory percentage must be a whole number from 0 to 100.';
      if (cpu === 0 && mem === 0 && diskBytes === 0) return 'Reserve at least one of CPU %, memory %, or disk.';
      share = { kind: 'percent', cpu_percent: cpu, memory_percent: mem, disk_bytes: diskBytes };
    } else {
      const cpuMilli = Math.round((cpus ?? 0) * 1000);
      const memBytes = Math.round((memoryGib ?? 0) * GIB);
      if (cpuMilli < 0 || memBytes < 0 || diskBytes < 0) return 'Resource values must be zero or more.';
      if (cpuMilli === 0 && memBytes === 0 && diskBytes === 0) return 'Reserve at least one of CPU, memory, or disk.';
      share = { kind: 'resources', cpu_milli: cpuMilli, memory_bytes: memBytes, disk_bytes: diskBytes };
    }
    const indefinite = duration === 'indefinite';
    return {
      share,
      ...(indefinite ? { indefinite: true } : { duration_secs: Number(duration) }),
      ...(reason.trim() ? { reason: reason.trim() } : {}),
    };
  };

  const requestOrError = buildRequest();
  const preview = (() => {
    if (typeof requestOrError === 'string') return null;
    const { share } = requestOrError;
    if (share.kind === 'whole') return { exclusive: true, cpu: hw.logical_cpus * 1000, mem: hw.memory_bytes };
    if (share.kind === 'percent') {
      return {
        exclusive: share.cpu_percent >= 100 && share.memory_percent >= 100,
        cpu: Math.floor((hw.logical_cpus * 1000 * share.cpu_percent) / 100),
        mem: Math.floor(hw.memory_bytes / 100) * share.memory_percent,
      };
    }
    return { exclusive: false, cpu: share.cpu_milli, mem: share.memory_bytes };
  })();

  const existingCpu = machine.external_reserved?.cpu_milli ?? 0;
  const existingMem = machine.external_reserved?.memory_bytes ?? 0;
  const remainingCpu = preview
    ? preview.exclusive || machine.external_exclusive
      ? 0
      : Math.max(machine.managed_ceiling.cpu_milli - existingCpu - preview.cpu, 0)
    : null;
  const remainingMem = preview
    ? preview.exclusive || machine.external_exclusive
      ? 0
      : Math.max(machine.managed_ceiling.memory_bytes - existingMem - preview.mem, 0)
    : null;

  const remaining = effectiveRemainingCapacity(machine);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (typeof requestOrError === 'string') return;
    create.mutate(requestOrError, {
      onSuccess: () => {
        setReason('');
        setShowForm(false);
      },
    });
  };

  return (
    <Card
      title="External reservations"
      description="Capacity withheld from Builderella for workloads running outside the fleet (local dev, containers, fuzzing, DeepTest)."
      actions={
        canReserve && !retired && mutationsSupported ? (
          <button
            type="button"
            className={showForm ? 'btn btn-small' : 'btn btn-small btn-primary'}
            onClick={() => {
              create.reset();
              setShowForm((open) => !open);
            }}
          >
            {showForm ? 'Close' : 'Reserve capacity'}
          </button>
        ) : null
      }
    >
      {canReserve && support.data === 'proxy_unsupported' ? (
        <p className="note">
          Managing external reservations in Dev requires updating Nessie Computer on the controller host. Active
          reservations are still shown below.
        </p>
      ) : null}
      {canReserve && support.data === 'controller_unsupported' ? (
        <p className="note">
          This Builderella controller does not support external reservation management yet.
        </p>
      ) : null}
      {showForm && mutationsSupported ? (
        <form onSubmit={submit} className="form" style={{ marginBottom: machine.external_reservations.length > 0 ? '16px' : 0 }}>
          <fieldset disabled={create.isPending}>
            <legend className="sr-only">Reserve capacity on {machine.name} for external work</legend>
            <div className="actions actions-start" role="group" aria-label="Reservation mode">
              {(['percent', 'whole', 'resources'] as const).map((m) => (
                <button
                  key={m}
                  type="button"
                  className={mode === m ? 'btn btn-small btn-primary' : 'btn btn-small'}
                  onClick={() => setMode(m)}
                >
                  {m === 'percent' ? 'Percentage share' : m === 'whole' ? 'Whole machine' : 'Exact CPU / RAM'}
                </button>
              ))}
            </div>

            {mode === 'percent' ? (
              <>
                <div className="actions actions-start" aria-label="Quick percentage presets">
                  {[25, 50, 75].map((pct) => (
                    <button
                      key={pct}
                      type="button"
                      className="btn btn-small"
                      onClick={() => {
                        setCpuPercent(pct);
                        setMemoryPercent(pct);
                      }}
                    >
                      {pct}%
                    </button>
                  ))}
                </div>
                <div className="form-grid">
                  <NumberField label="CPU share" unit="%" min={0} max={100} value={cpuPercent} onChange={setCpuPercent} />
                  <NumberField label="Memory share" unit="%" min={0} max={100} value={memoryPercent} onChange={setMemoryPercent} />
                  <NumberField label="Scratch disk (optional)" unit="GiB" min={0} placeholder="0" value={diskGib} onChange={setDiskGib} />
                </div>
              </>
            ) : null}

            {mode === 'resources' ? (
              <div className="form-grid">
                <NumberField label="CPUs" min={0} step={0.5} value={cpus} onChange={setCpus} />
                <NumberField label="Memory" unit="GiB" min={0} step={1} value={memoryGib} onChange={setMemoryGib} />
                <NumberField label="Scratch disk (optional)" unit="GiB" min={0} placeholder="0" value={diskGib} onChange={setDiskGib} />
              </div>
            ) : null}

            {mode === 'whole' ? (
              <p className="note note-warn">
                Withholds all of {machine.name} from new Builderella jobs until released or expired. Any job already
                running finishes normally.
              </p>
            ) : null}

            <div className="form-grid">
              <Field label="Duration">
                {(id) => (
                  <select id={id} value={duration} onChange={(event) => setDuration(event.target.value)}>
                    {DURATION_CHOICES.map((choice) => (
                      <option key={choice.value} value={choice.value}>
                        {choice.label}
                      </option>
                    ))}
                    {isAdmin ? <option value="indefinite">Indefinite (until released)</option> : null}
                  </select>
                )}
              </Field>
              <Field label="Reason" hint="Shown in fleet status and queue explanations.">
                {(id, hintId) => (
                  <input
                    id={id}
                    aria-describedby={hintId}
                    value={reason}
                    placeholder="e.g. DeepTest2 session, local dev, fuzzing"
                    onChange={(event) => setReason(event.target.value)}
                    autoComplete="off"
                  />
                )}
              </Field>
            </div>

            {preview && remainingCpu !== null && remainingMem !== null ? (
              <div className="ceiling" aria-live="polite">
                <p>
                  Withholding{' '}
                  <strong>
                    {preview.exclusive ? 'the whole machine' : `${formatCpu(preview.cpu)}, ${formatBytes(preview.mem)}`}
                  </strong>
                  .{' '}
                  {preview.exclusive || machine.external_exclusive ? (
                    <>No new Builderella jobs will start while active.</>
                  ) : (
                    <>
                      Builderella ceiling left: <strong>{formatCpu(remainingCpu)}</strong> and{' '}
                      <strong>{formatBytes(remainingMem)}</strong>.
                    </>
                  )}
                </p>
              </div>
            ) : null}

            {typeof requestOrError === 'string' ? <p className="note note-bad">{requestOrError}</p> : null}
            {create.error ? <ErrorPanel error={create.error} /> : null}
            <div className="actions actions-start">
              <button type="submit" className="btn btn-primary" disabled={typeof requestOrError === 'string' || create.isPending}>
                {create.isPending ? 'Reserving…' : mode === 'whole' ? 'Reserve whole machine' : 'Reserve share'}
              </button>
            </div>
          </fieldset>
        </form>
      ) : null}

      {renew.error ? <ErrorPanel error={renew.error} /> : null}
      {release.error ? <ErrorPanel error={release.error} /> : null}

      <Facts columns>
        <Fact label="Baseline foreground reserve">
          {baselineReserveText(machine)} ({formatCpu(remaining.baselineShare.cpu_milli)},{' '}
          {formatBytes(remaining.baselineShare.memory_bytes)})
        </Fact>
        <Fact label="Active external reserve">
          {machine.external_exclusive
            ? 'Whole machine'
            : machine.external_reserved &&
                (machine.external_reserved.cpu_milli > 0 ||
                  machine.external_reserved.memory_bytes > 0 ||
                  machine.external_reserved.disk_bytes > 0)
              ? formatResources(machine.external_reserved)
              : 'None'}
        </Fact>
        <Fact label="Remaining for Builderella">
          {machine.external_exclusive
            ? '0 (reserved exclusively)'
            : `${formatCpu(remaining.remainingCpu)}, ${formatBytes(remaining.remainingMem)} free (ceiling ${formatCpu(remaining.effectiveCeilingCpu)}, ${formatBytes(remaining.effectiveCeilingMem)})`}
        </Fact>
      </Facts>

      {machine.external_reservations.length === 0 ? (
        <p className="muted">
          No external reservations active.
          {who && !canReserve ? ' Creating reservations requires the developer or admin role.' : ''}
        </p>
      ) : (
        <div className="table-wrap">
          <table className="table table-stack">
            <thead>
              <tr>
                <th scope="col">Share</th>
                <th scope="col">Withholds</th>
                <th scope="col">Owner</th>
                <th scope="col">Reason</th>
                <th scope="col">Expires</th>
                <th scope="col">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {machine.external_reservations.map((r) => {
                const canManage = mutationsSupported && (isAdmin || (canReserve && who?.principal_id === r.owner_id));
                const expiry = formatExpiry(r.expires_at, now);
                return (
                  <tr key={r.id}>
                    <th scope="row" data-label="Share">
                      <span className="status-cell">
                        <Chip tone="warn">{formatReservationShare(r.share)}</Chip>
                      </span>
                    </th>
                    <td data-label="Withholds">{r.exclusive ? 'Whole machine' : formatResources(r.resources)}</td>
                    <td data-label="Owner">{r.owner_name}</td>
                    <td data-label="Reason">{r.reason ? r.reason : <span className="muted">none</span>}</td>
                    <td data-label="Expires">
                      {expiry.indefinite || expiry.expiring ? (
                        <span className="muted" title={expiry.title}>
                          {expiry.text}
                        </span>
                      ) : (
                        <span title={expiry.title}>{expiry.text}</span>
                      )}
                    </td>
                    <td data-label="Actions" className="cell-actions">
                      {canManage ? (
                        <span className="actions">
                          {r.expires_at ? (
                            <button
                              type="button"
                              className="btn btn-small"
                              disabled={renew.isPending || release.isPending}
                              onClick={() => renew.mutate({ id: r.id, body: { duration_secs: 7200 } })}
                            >
                              Renew (+2h)
                            </button>
                          ) : null}
                          <button
                            type="button"
                            className="btn btn-small btn-danger"
                            disabled={renew.isPending || release.isPending}
                            onClick={() => release.mutate(r.id)}
                          >
                            Release
                          </button>
                        </span>
                      ) : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}
