import { useState, type FormEvent } from 'react';
import { useUpdateMachine } from '../api/hooks';
import { type MachinePolicy, type MachineView } from '../api/schemas';
import { Callout, CheckField, ConfirmDialog, ErrorPanel, Field, NumberField } from '../components/ui';
import { formatBytes, formatCpu, formatResources } from '../lib/format';
import { lifecycleLabel, profileDetail, profileLabel } from '../lib/labels';
import { formatDedicationRule, managedCeiling, parseDedicationRules } from '../lib/policy';
import { sameJson } from '../lib/same';

const GIB = 1024 ** 3;
const toGib = (bytes: number) => Math.round((bytes / GIB) * 100) / 100;
const fromGib = (gib: number) => Math.round(gib * GIB);

export function MachineEditor({ machine, admin }: { machine: MachineView; admin: boolean }) {
  const update = useUpdateMachine(machine.id);
  const [askRetire, setAskRetire] = useState(false);
  const draining = machine.flags.includes('draining') || machine.local_control.draining;
  const gone = machine.lifecycle === 'retired' || machine.lifecycle === 'revoked';
  return (
    <>
      <p className="muted">
        {profileLabel(machine.policy.profile)}: {profileDetail(machine.policy.profile)} Policy revision{' '}
        {machine.policy.revision}.
      </p>
      <MachineForm
        // A saved change comes back with a new revision; start again from it.
        key={`${machine.policy.revision}/${machine.name}`}
        machine={machine}
        disabled={!admin || gone || update.isPending}
        saving={update.isPending}
        onSave={(body) => update.mutate(body)}
      />
      <div aria-live="polite">
        {update.isSuccess ? (
          <Callout tone="ok">
            Saved. Policy revision {update.data.policy.revision}; jobs may now use up to{' '}
            {formatCpu(update.data.managed_ceiling.cpu_milli)} and {formatBytes(update.data.managed_ceiling.memory_bytes)};
            lifecycle "{lifecycleLabel(update.data.lifecycle)}".
          </Callout>
        ) : null}
      </div>
      {update.error ? <ErrorPanel error={update.error} /> : null}

      <h3 className="subhead">Take it out of service</h3>
      <p className="hint">
        Draining lets running jobs finish and takes nothing new. Retiring stops all offers and revokes the machine's
        credentials.
        {machine.local_control.paused ? ' The owner has also paused this machine locally; only they can resume it.' : ''}
      </p>
      <div className="actions actions-start">
        <button
          type="button"
          className="btn"
          disabled={!admin || gone || update.isPending}
          onClick={() => update.mutate({ drain: !draining })}
        >
          {draining ? 'Stop draining' : 'Drain'}
        </button>
        <button
          type="button"
          className="btn btn-danger"
          disabled={!admin || gone || update.isPending}
          onClick={() => setAskRetire(true)}
        >
          Retire…
        </button>
      </div>
      <ConfirmDialog
        open={askRetire}
        title={`Retire ${machine.name}?`}
        confirmLabel="Retire machine"
        cancelLabel="Keep it"
        danger
        busy={update.isPending}
        onCancel={() => setAskRetire(false)}
        onConfirm={() => update.mutate({ retire: true }, { onSettled: () => setAskRetire(false) })}
      >
        <p>
          Retiring stops all offers to this machine and revokes its credentials. To use it again it has to be added
          again with a new pairing code.
        </p>
        <p>
          {machine.attempts.length > 0
            ? `It currently holds ${machine.attempts.length} ${machine.attempts.length === 1 ? 'job' : 'jobs'} (${formatResources(machine.reserved)}). Their reservations stay held until cleanup is confirmed.`
            : 'It runs nothing right now.'}
        </p>
      </ConfirmDialog>
    </>
  );
}

interface MachineDraft {
  name: string;
  acceptBuilds: boolean;
  cpuPercent: number | null;
  memoryPercent: number | null;
  memoryMinGib: number | null;
  availableFloorGib: number | null;
  diskPercent: number | null;
  diskMinGib: number | null;
  maxAttempts: number | null;
  requireAc: boolean;
  dedicatedTo: string;
}

function draftOf(machine: MachineView): MachineDraft {
  const p = machine.policy;
  return {
    name: machine.name,
    acceptBuilds: p.accept_builds,
    cpuPercent: p.foreground_cpu_percent,
    memoryPercent: p.foreground_memory_percent,
    memoryMinGib: toGib(p.foreground_memory_min_bytes),
    availableFloorGib: toGib(p.available_memory_floor_bytes),
    diskPercent: p.disk_free_floor_percent,
    diskMinGib: toGib(p.disk_free_floor_min_bytes),
    maxAttempts: p.max_concurrent_attempts ?? null,
    requireAc: p.require_ac_power,
    dedicatedTo: p.dedicated_to.map(formatDedicationRule).join(', '),
  };
}

/** The policy a draft describes, or the first thing wrong with the draft. */
export function policyFromDraft(base: MachinePolicy, draft: MachineDraft): MachinePolicy | string {
  const percent = (value: number | null, what: string) =>
    value === null || !Number.isInteger(value) || value < 0 || value > 100
      ? `${what} must be a whole number from 0 to 100.`
      : null;
  const amount = (value: number | null, what: string) =>
    value === null || value < 0 ? `${what} must be zero or more.` : null;
  const parsedDedication = parseDedicationRules(draft.dedicatedTo ?? '');
  const problem =
    percent(draft.cpuPercent, 'The CPU kept for the owner') ??
    percent(draft.memoryPercent, 'The memory kept for the owner') ??
    amount(draft.memoryMinGib, 'The minimum memory kept for the owner') ??
    amount(draft.availableFloorGib, 'The free-memory floor') ??
    percent(draft.diskPercent, 'The free-disk floor') ??
    amount(draft.diskMinGib, 'The minimum free disk') ??
    (draft.maxAttempts !== null && (!Number.isInteger(draft.maxAttempts) || draft.maxAttempts < 1)
      ? 'Jobs at once must be a whole number of at least 1, or empty for no limit.'
      : null) ??
    (typeof parsedDedication === 'string' ? parsedDedication : null);
  if (problem) return problem;
  return {
    ...base,
    accept_builds: draft.acceptBuilds,
    foreground_cpu_percent: draft.cpuPercent as number,
    foreground_memory_percent: draft.memoryPercent as number,
    foreground_memory_min_bytes: fromGib(draft.memoryMinGib as number),
    available_memory_floor_bytes: fromGib(draft.availableFloorGib as number),
    disk_free_floor_percent: draft.diskPercent as number,
    disk_free_floor_min_bytes: fromGib(draft.diskMinGib as number),
    max_concurrent_attempts: draft.maxAttempts ?? undefined,
    require_ac_power: draft.requireAc,
    dedicated_to: parsedDedication as MachinePolicy['dedicated_to'],
  };
}

function MachineForm({
  machine,
  disabled,
  saving,
  onSave,
}: {
  machine: MachineView;
  disabled: boolean;
  saving: boolean;
  onSave: (body: { name?: string; policy?: MachinePolicy; change_dedicated_to?: boolean }) => void;
}) {
  const initial = draftOf(machine);
  const [draft, setDraft] = useState(initial);
  const set = <K extends keyof MachineDraft>(key: K, value: MachineDraft[K]) =>
    setDraft((previous) => ({ ...previous, [key]: value }));

  const policy = policyFromDraft(machine.policy, draft);
  const nameProblem = draft.name.trim() === '' ? 'The name must not be empty.' : null;
  const problem = nameProblem ?? (typeof policy === 'string' ? policy : null);
  const nameChanged = draft.name.trim() !== machine.name;
  const policyChanged = !sameJson(draftOf(machine), { ...draft, name: machine.name });
  const dedicatedChanged = draft.dedicatedTo.trim() !== initial.dedicatedTo.trim();
  const hardware = machine.inventory.hardware;
  const os = machine.inventory.os.platform.os;
  const after = typeof policy === 'string' ? null : managedCeiling(policy, hardware);
  const before = machine.managed_ceiling;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (problem || typeof policy === 'string') return;
    onSave({
      ...(nameChanged ? { name: draft.name.trim() } : {}),
      ...(policyChanged ? { policy } : {}),
      ...(dedicatedChanged ? { change_dedicated_to: true } : {}),
    });
  };

  return (
    <form onSubmit={submit} className="form">
      <fieldset disabled={disabled}>
        <legend className="sr-only">Policy of {machine.name}</legend>
        <Field label="Name" hint="A display label. The machine's identity does not change.">
          {(id, hintId) => (
            <input
              id={id}
              value={draft.name}
              aria-describedby={hintId}
              onChange={(event) => set('name', event.target.value)}
              autoComplete="off"
            />
          )}
        </Field>
        <CheckField
          label="Take new builds"
          hint="Turn off to stop new jobs from here. Running jobs continue."
          checked={draft.acceptBuilds}
          onChange={(value) => set('acceptBuilds', value)}
        />
        <h3 className="subhead">Kept for the owner</h3>
        <div className="form-grid">
          <NumberField
            label="CPU"
            hint="Share of the CPUs jobs never get."
            unit="%"
            max={100}
            value={draft.cpuPercent}
            onChange={(value) => set('cpuPercent', value)}
          />
          <NumberField
            label="Memory"
            hint="Share of memory jobs never get…"
            unit="%"
            max={100}
            value={draft.memoryPercent}
            onChange={(value) => set('memoryPercent', value)}
          />
          <NumberField
            label="Memory, at least"
            hint="…but never less than this."
            unit="GiB"
            step={0.5}
            value={draft.memoryMinGib}
            onChange={(value) => set('memoryMinGib', value)}
          />
        </div>
        <h3 className="subhead">Limits</h3>
        <div className="form-grid">
          <NumberField
            label="Free memory floor"
            hint="No new job starts if free memory would drop below this."
            unit="GiB"
            step={0.5}
            value={draft.availableFloorGib}
            onChange={(value) => set('availableFloorGib', value)}
          />
          <NumberField
            label="Free disk to keep"
            hint="The machine takes no new work while its work disk has less free."
            unit="GiB"
            value={draft.diskMinGib}
            onChange={(value) => set('diskMinGib', value)}
          />
          <NumberField
            label="Also keep a share free"
            hint="Optional. 0 turns it off; the larger of the two applies."
            unit="%"
            max={100}
            value={draft.diskPercent}
            onChange={(value) => set('diskPercent', value)}
          />
          <NumberField
            label="Jobs at once"
            hint="Leave empty for no limit."
            min={1}
            placeholder="no limit"
            value={draft.maxAttempts}
            onChange={(value) => set('maxAttempts', value)}
          />
        </div>
        <CheckField
          label="Take new jobs only on external power"
          checked={draft.requireAc}
          onChange={(value) => set('requireAc', value)}
        />
        <h3 className="subhead">Dedicated workloads</h3>
        <Field
          label="Only accept matching jobs"
          hint="Leave empty for general-purpose builds. Comma-separated rules: platform:<os>, target:<name>, capability:<name>, pool:<name>, or pinned."
        >
          {(id, hintId) => (
            <input
              id={id}
              value={draft.dedicatedTo}
              aria-describedby={hintId}
              placeholder="general purpose (any compatible job)"
              onChange={(event) => set('dedicatedTo', event.target.value)}
              autoComplete="off"
            />
          )}
        </Field>
        <div className="actions actions-start">
          {os === 'macos' ? (
            <button
              type="button"
              className="btn btn-small"
              onClick={() =>
                set(
                  'dedicatedTo',
                  'platform:macos, target:ios, target:macos, capability:xcode, capability:ios-simulator, capability:swift',
                )
              }
            >
              Mac &amp; iOS only
            </button>
          ) : (
            <button type="button" className="btn btn-small" onClick={() => set('dedicatedTo', `platform:${os}`)}>
              This OS only
            </button>
          )}
          <button type="button" className="btn btn-small" onClick={() => set('dedicatedTo', 'pinned')}>
            Pinned only
          </button>
          {draft.dedicatedTo.trim() !== '' ? (
            <button type="button" className="btn btn-small" onClick={() => set('dedicatedTo', '')}>
              Clear (general purpose)
            </button>
          ) : null}
        </div>

        <div className="ceiling" aria-live="polite">
          <p>
            Jobs may use up to <strong>{formatCpu(before.cpu_milli)}</strong> and{' '}
            <strong>{formatBytes(before.memory_bytes)}</strong> now.
          </p>
          {after ? (
            after.cpu_milli === before.cpu_milli && after.memory_bytes === before.memory_bytes ? (
              <p className="muted">These changes leave that as it is.</p>
            ) : (
              <p>
                After saving: <strong>{formatCpu(after.cpu_milli)}</strong> and{' '}
                <strong>{formatBytes(after.memory_bytes)}</strong>.
              </p>
            )
          ) : (
            <p className="muted">After saving: cannot be worked out until the form is valid.</p>
          )}
          {after &&
          (after.cpu_milli < machine.reserved.cpu_milli || after.memory_bytes < machine.reserved.memory_bytes) ? (
            <p className="note note-warn">
              That is below what jobs hold on this machine now ({formatResources(machine.reserved)}). They keep their
              reservation; nothing new starts until it fits again.
            </p>
          ) : null}
          <p className="hint">
            Worked out from its {hardware.logical_cpus} CPUs and {formatBytes(hardware.memory_bytes)} of memory. The
            controller's own figure is shown after saving.
          </p>
        </div>

        {problem ? <p className="note note-bad">{problem}</p> : null}
        <div className="actions actions-start">
          <button type="submit" className="btn btn-primary" disabled={problem !== null || (!nameChanged && !policyChanged)}>
            {saving ? 'Saving…' : 'Save'}
          </button>
          <button
            type="button"
            className="btn"
            disabled={!nameChanged && !policyChanged}
            onClick={() => setDraft(initial)}
          >
            Discard changes
          </button>
        </div>
      </fieldset>
    </form>
  );
}
