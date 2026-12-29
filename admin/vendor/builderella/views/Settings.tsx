import { useEffect, useState, type FormEvent } from 'react';
import { useLocation, useSearchParams } from 'react-router-dom';
import { useCreatePairingCode, useCreateToken, useFleet, useNow, useWhoAmI } from '../api/hooks';
import { MachineProfile, Role } from '../api/schemas';
import { Icon } from '../components/icons';
import { MachineLink } from '../components/bits';
import { FleetReservationsCard } from '../components/FleetReservationsCard';
import { Callout, Card, CopyButton, Drawer, Empty, ErrorPanel, Field, Loadable, NumberField, PageHeader, StatusBadge } from '../components/ui';
import { formatBytes, formatCpu, formatTimestamp, shellQuote } from '../lib/format';
import { profileDetail, profileLabel, roleLabel } from '../lib/labels';
import { formatCountdown } from '../lib/lease';
import { baselineReserveText, effectiveRemainingCapacity, reservationSummaryText } from '../lib/reservations';
import { machineStatus } from '../lib/status';
import { MachineEditor } from './MachineEditor';
import { ProjectsSection } from './ProjectSettings';
import { Section } from './SettingsSection';

// Settings: machines and their policies, adding a machine, projects and
// access tokens. Everything here needs the admin role to change; others see
// it read-only.


export function SettingsView() {
  const who = useWhoAmI();
  const admin = who.data?.role === 'admin';
  const { hash } = useLocation();
  // `#/settings#add-machine` brings a section into view.
  useEffect(() => {
    if (!hash) return;
    document.getElementById(hash.slice(1))?.scrollIntoView?.({ block: 'start' });
  }, [hash]);
  return (
    <>
      <PageHeader title="Settings" description="Machines, projects and access to this fleet." />
      {who.data && !admin ? (
        <Callout tone="info" role="status" title="Read-only">
          You are signed in as {roleLabel(who.data.role)}. Changing machines, projects, pairing codes and tokens needs
          the admin role.
        </Callout>
      ) : null}
      {who.error && !who.data ? <ErrorPanel error={who.error} onRetry={() => void who.refetch()} /> : null}
      <MachinesSection admin={admin} />
      <ExternalReservationsSection />
      <AddMachineSection admin={admin} />
      <ProjectsSection admin={admin} />
      <TokensSection admin={admin} />
    </>
  );
}


function MachinesSection({ admin }: { admin: boolean }) {
  const fleet = useFleet();
  const hasReservations = fleet.data?.machines.some((m) => m.external_reservations.length > 0) ?? false;
  const now = useNow(5000, hasReservations);
  const [params, setParams] = useSearchParams();
  const editing = params.get('machine');
  const open = (id: string | null) => {
    const next = new URLSearchParams(params);
    if (id) next.set('machine', id);
    else next.delete('machine');
    setParams(next, { replace: true });
  };
  const machine = fleet.data?.machines.find((m) => m.id === editing);
  return (
    <Section
      id="machines"
      title="Machines"
      intro="Each machine's policy decides how much of it jobs may use. A recipe can ask for less, never more."
    >
      <Card flush>
        <Loadable query={fleet} what="machines" lines={4}>
          {(data) =>
            data.machines.length === 0 ? (
              <Empty title="No machines yet" icon="machines">
                Add one below.
              </Empty>
            ) : (
              <div className="table-wrap">
                <table className="table table-stack">
                  <thead>
                    <tr>
                      <th scope="col">Machine</th>
                      <th scope="col">Status</th>
                      <th scope="col">Profile</th>
                      <th scope="col">Baseline reserve</th>
                      <th scope="col">Remaining capacity</th>
                      <th scope="col">External reservations</th>
                      <th scope="col">Jobs at once</th>
                      <th scope="col">
                        <span className="sr-only">Actions</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.machines.map((m) => {
                      const rem = effectiveRemainingCapacity(m);
                      return (
                        <tr key={m.id}>
                          <th scope="row" data-label="Machine">
                            <MachineLink id={m.id} name={m.name} />
                          </th>
                          <td data-label="Status">
                            <StatusBadge status={machineStatus(m)} />
                          </td>
                          <td data-label="Profile">{profileLabel(m.policy.profile)}</td>
                          <td data-label="Baseline reserve">{baselineReserveText(m)}</td>
                          <td data-label="Remaining capacity">
                            {m.external_exclusive ? (
                              <span className="muted">0 (reserved exclusively)</span>
                            ) : (
                              <span className="cell-main">
                                <span>
                                  {formatCpu(rem.remainingCpu)}, {formatBytes(rem.remainingMem)} free
                                </span>
                                <span className="cell-sub">
                                  ceiling {formatCpu(rem.effectiveCeilingCpu)}, {formatBytes(rem.effectiveCeilingMem)}
                                </span>
                              </span>
                            )}
                          </td>
                          <td data-label="External reservations">
                            {m.external_reservations.length === 0 ? (
                              <span className="muted">none</span>
                            ) : (
                              <span className="cell-main">
                                {m.external_reservations.map((r) => (
                                  <span key={r.id} className="text-warn">
                                    {reservationSummaryText(r, now)}
                                  </span>
                                ))}
                              </span>
                            )}
                          </td>
                          <td data-label="Jobs at once">{m.policy.max_concurrent_attempts ?? 'no limit'}</td>
                          <td data-label="Actions" className="cell-actions">
                            <button type="button" className="btn btn-small" onClick={() => open(m.id)}>
                              {admin ? 'Edit' : 'View'}
                              <span className="sr-only"> {m.name}</span>
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )
          }
        </Loadable>
      </Card>
      <Drawer open={machine !== undefined} title={machine ? `${machine.name}: policy` : 'Machine'} onClose={() => open(null)}>
        {machine ? <MachineEditor machine={machine} admin={admin} /> : null}
      </Drawer>
    </Section>
  );
}

function ExternalReservationsSection() {
  const fleet = useFleet();
  return (
    <Section
      id="reservations"
      title="External reservations"
      intro="Active leases withholding a machine or share of its CPU and memory for workloads outside Builderella."
    >
      <Loadable query={fleet} what="external reservations" lines={3}>
        {(data) => (
          <FleetReservationsCard
            fleet={data}
            interactive
            showEmpty
            title="Active leases"
            description="Renew or release reservations here, or open a machine page to reserve capacity."
          />
        )}
      </Loadable>
    </Section>
  );
}

// ------------------------------------------------------------- add machine

function AddMachineSection({ admin }: { admin: boolean }) {
  const create = useCreatePairingCode();
  const now = useNow(1000);
  const [profile, setProfile] = useState<string>('dedicated_builder');
  const [minutes, setMinutes] = useState<number | null>(null);
  const code = create.data;
  const remaining = code ? code.expires_at - now : 0;
  const command = code ? `bella worker enroll ${shellQuote(code.enrollment)}` : '';
  const minutesProblem =
    minutes !== null && (!Number.isInteger(minutes) || minutes < 1)
      ? 'The lifetime must be a whole number of minutes, or empty for the default.'
      : null;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (minutesProblem) return;
    create.mutate({ profile, ...(minutes === null ? {} : { ttl_secs: minutes * 60 }) });
  };

  return (
    <Section
      id="add-machine"
      title="Add a machine"
      intro="Two steps: create a pairing code here, then run one command on the machine. The code works once and expires soon."
    >
      <div className="steps">
        <Card className="step-card">
          <p className="step-number">Step 1</p>
          <h3>Create a pairing code</h3>
          <form onSubmit={submit} className="form">
            <fieldset disabled={!admin || create.isPending}>
              <legend className="sr-only">New pairing code</legend>
              <Field label="What kind of machine" hint={profileDetail(profile)}>
                {(id, hintId) => (
                  <select id={id} value={profile} aria-describedby={hintId} onChange={(event) => setProfile(event.target.value)}>
                    {MachineProfile.known.map((value) => (
                      <option key={value} value={value}>
                        {profileLabel(value)}
                      </option>
                    ))}
                  </select>
                )}
              </Field>
              <NumberField
                label="Code lifetime"
                hint="Leave empty for the controller's default."
                unit="minutes"
                min={1}
                placeholder="default"
                value={minutes}
                onChange={setMinutes}
              />
              {minutesProblem ? <p className="note note-bad">{minutesProblem}</p> : null}
              <div className="actions actions-start">
                <button type="submit" className="btn btn-primary" disabled={minutesProblem !== null}>
                  <Icon name="key" size={16} /> {create.isPending ? 'Creating…' : 'Create pairing code'}
                </button>
              </div>
            </fieldset>
          </form>
          {create.error ? <ErrorPanel error={create.error} /> : null}
        </Card>

        <Card className={`step-card${code ? '' : ' step-waiting'}`}>
          <p className="step-number">Step 2</p>
          <h3>Run this on the machine</h3>
          {code ? (
            <div aria-live="polite">
              {remaining > 0 ? (
                <p>
                  <strong>Expires in {formatCountdown(remaining)}</strong>{' '}
                  <span className="muted">(at {formatTimestamp(code.expires_at)}). Works once.</span>
                </p>
              ) : (
                <Callout tone="bad">This code expired at {formatTimestamp(code.expires_at)}. Create a new one.</Callout>
              )}
              <div className="codeblock">
                <pre>{command}</pre>
                <CopyButton value={command} label="Copy command" text />
              </div>
              <details className="disclosure">
                <summary>Pairing code and enrollment string</summary>
                <p>
                  Code <code className="big">{code.code}</code> <CopyButton value={code.code} label="Copy pairing code" />
                </p>
                <p className="muted">
                  The enrollment string carries the controller's address, its certificate fingerprint and the code.
                </p>
                <div className="codeblock">
                  <pre>{code.enrollment}</pre>
                  <CopyButton value={code.enrollment} label="Copy enrollment string" text />
                </div>
              </details>
            </div>
          ) : (
            <p className="muted">The command to run appears here once the code is created.</p>
          )}
        </Card>
      </div>
    </Section>
  );
}

// ------------------------------------------------------------------ tokens

const ROLE_DETAIL: Record<string, string> = {
  viewer: 'can look at everything, change nothing',
  developer: 'can also submit and cancel jobs and manage services',
  admin: 'can also change machines, projects and tokens',
};

function TokensSection({ admin }: { admin: boolean }) {
  const create = useCreateToken();
  const [name, setName] = useState('');
  const [role, setRole] = useState<string>('developer');

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (name.trim() === '') return;
    create.mutate({ name: name.trim(), role }, { onSuccess: () => setName('') });
  };

  return (
    <Section
      id="tokens"
      title="Access tokens"
      intro="A token signs in a person, the CLI or an agent. It is shown once, when it is created."
    >
      <Card>
        <form onSubmit={submit} className="form">
          <fieldset disabled={!admin || create.isPending}>
            <legend className="sr-only">New access token</legend>
            <div className="form-grid">
              <Field label="Name" hint="Who or what will use it.">
                {(id, hintId) => (
                  <input
                    id={id}
                    value={name}
                    aria-describedby={hintId}
                    onChange={(event) => setName(event.target.value)}
                    autoComplete="off"
                  />
                )}
              </Field>
              <Field label="Role" hint={`A ${roleLabel(role)} ${ROLE_DETAIL[role] ?? ''}.`}>
                {(id, hintId) => (
                  <select id={id} value={role} aria-describedby={hintId} onChange={(event) => setRole(event.target.value)}>
                    {Role.known.map((value) => (
                      <option key={value} value={value}>
                        {roleLabel(value)}
                      </option>
                    ))}
                  </select>
                )}
              </Field>
            </div>
            <div className="actions actions-start">
              <button type="submit" className="btn btn-primary" disabled={name.trim() === ''}>
                <Icon name="plus" size={16} /> {create.isPending ? 'Creating…' : 'Create token'}
              </button>
            </div>
          </fieldset>
        </form>
        {create.error ? <ErrorPanel error={create.error} /> : null}
        {create.data ? (
          <div className="token-once" aria-live="polite">
            <Callout tone="warn" title="Copy this token now">
              It is shown only once: the controller keeps only a hash of it.
            </Callout>
            <div className="codeblock">
              <pre>{create.data.token}</pre>
              <CopyButton value={create.data.token} label="Copy token" text />
            </div>
            <button type="button" className="btn btn-small" onClick={() => create.reset()}>
              I have copied it; hide it
            </button>
          </div>
        ) : null}
      </Card>
    </Section>
  );
}
