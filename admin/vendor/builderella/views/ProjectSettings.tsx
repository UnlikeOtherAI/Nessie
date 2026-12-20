import { useEffect, useState, type FormEvent } from 'react';
import { useProjects, usePutProject } from '../api/hooks';
import { CloudMode, type ProjectPolicy, type ProjectView } from '../api/schemas';
import { Callout, Card, CheckField, Drawer, Empty, ErrorPanel, Field, Loadable, NumberField } from '../components/ui';
import { cloudModeLabel } from '../lib/labels';
import { sameJson } from '../lib/same';
import { Section } from './SettingsSection';

// ---------------------------------------------------------------- projects

export function ProjectsSection({ admin }: { admin: boolean }) {
  const projects = useProjects();
  const [editing, setEditing] = useState<string | null>(null);
  const project = projects.data?.find((p) => p.name === editing);
  return (
    <Section
      id="projects"
      title="Projects"
      intro="Projects share the fleet by weight. Limits here cap how many jobs and services a project runs at once."
    >
      <Card flush>
        <Loadable query={projects} what="projects" lines={3}>
          {(list) =>
            list.length === 0 ? (
              <Empty title="No projects yet" icon="folder">
                A project appears the first time a job is submitted for it.
              </Empty>
            ) : (
              <div className="table-wrap">
                <table className="table table-stack">
                  <thead>
                    <tr>
                      <th scope="col">Project</th>
                      <th scope="col" className="num">
                        Weight
                      </th>
                      <th scope="col">Jobs at once</th>
                      <th scope="col">Services at once</th>
                      <th scope="col">Cloud</th>
                      <th scope="col">
                        <span className="sr-only">Actions</span>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {list.map((p) => (
                      <tr key={p.id}>
                        <th scope="row" data-label="Project">
                          {p.name}
                        </th>
                        <td data-label="Weight" className="num">
                          {p.policy.weight}
                        </td>
                        <td data-label="Jobs at once">{p.policy.max_concurrent_attempts ?? 'no limit'}</td>
                        <td data-label="Services at once">{p.policy.max_environments ?? 'no limit'}</td>
                        <td data-label="Cloud">
                          {cloudModeLabel(p.policy.cloud)}
                          {p.policy.source_lan_only ? <span className="muted">, source stays on the LAN</span> : null}
                        </td>
                        <td data-label="Actions" className="cell-actions">
                          <button type="button" className="btn btn-small" onClick={() => setEditing(p.name)}>
                            {admin ? 'Edit' : 'View'}
                            <span className="sr-only"> {p.name}</span>
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )
          }
        </Loadable>
      </Card>
      <Drawer open={project !== undefined} title={project ? `Project ${project.name}` : 'Project'} onClose={() => setEditing(null)}>
        {project ? <ProjectForm project={project} admin={admin} /> : null}
      </Drawer>
    </Section>
  );
}

function ProjectForm({ project, admin }: { project: ProjectView; admin: boolean }) {
  const put = usePutProject(project.name);
  const [draft, setDraft] = useState<ProjectPolicy>(project.policy);
  const [weight, setWeight] = useState<number | null>(project.policy.weight);
  // When the saved policy changes, start again from what the controller has.
  const saved = JSON.stringify(project.policy);
  useEffect(() => {
    const policy = JSON.parse(saved) as ProjectPolicy;
    setDraft(policy);
    setWeight(policy.weight);
  }, [saved]);
  const limit = (value: number | null | undefined, what: string) =>
    value !== null && value !== undefined && (!Number.isInteger(value) || value < 0)
      ? `${what} must be a whole number, or empty for no limit.`
      : null;
  const problem =
    (weight === null || !Number.isInteger(weight) || weight < 1 ? 'The weight must be a whole number of at least 1.' : null) ??
    limit(draft.max_concurrent_attempts, 'Jobs at once') ??
    limit(draft.max_environments, 'Services at once');
  const next: ProjectPolicy = { ...draft, weight: weight ?? project.policy.weight };
  const changed = !sameJson(next, project.policy);
  const cloudModes = CloudMode.known.includes(draft.cloud as (typeof CloudMode.known)[number])
    ? CloudMode.known
    : [...CloudMode.known, draft.cloud];

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!problem) put.mutate(next);
  };

  return (
    <>
      <form onSubmit={submit} className="form">
        <fieldset disabled={!admin || put.isPending}>
          <legend className="sr-only">Policy of project {project.name}</legend>
          <div className="form-grid">
            <NumberField
              label="Fair-share weight"
              hint="Relative to other projects. More sessions do not add weight."
              min={1}
              value={weight}
              onChange={setWeight}
            />
            <NumberField
              label="Jobs at once"
              hint="Running plus starting. Leave empty for no limit."
              placeholder="no limit"
              value={draft.max_concurrent_attempts ?? null}
              onChange={(value) => setDraft({ ...draft, max_concurrent_attempts: value ?? undefined })}
            />
            <NumberField
              label="Services at once"
              hint="Services kept running at once. Leave empty for no limit."
              placeholder="no limit"
              value={draft.max_environments ?? null}
              onChange={(value) => setDraft({ ...draft, max_environments: value ?? undefined })}
            />
          </div>
          <Field label="Cloud capacity" hint="Whether paid capacity may be created for this project's jobs.">
            {(id, hintId) => (
              <select
                id={id}
                value={draft.cloud}
                aria-describedby={hintId}
                onChange={(event) => setDraft({ ...draft, cloud: event.target.value })}
              >
                {cloudModes.map((mode) => (
                  <option key={mode} value={mode}>
                    {cloudModeLabel(mode)}
                  </option>
                ))}
              </select>
            )}
          </Field>
          <CheckField
            label="Source may not leave the LAN"
            hint="Jobs are never placed on cloud or remote machines."
            checked={draft.source_lan_only}
            onChange={(value) => setDraft({ ...draft, source_lan_only: value })}
          />
          <CheckField
            label="May use urgent priority"
            checked={draft.allow_urgent}
            onChange={(value) => setDraft({ ...draft, allow_urgent: value })}
          />
          {problem ? <p className="note note-bad">{problem}</p> : null}
          <div className="actions actions-start">
            <button type="submit" className="btn btn-primary" disabled={problem !== null || !changed}>
              {put.isPending ? 'Saving…' : 'Save'}
            </button>
          </div>
        </fieldset>
      </form>
      <div aria-live="polite">
        {put.isSuccess ? (
          <Callout tone="ok">
            Saved. Weight {put.data.policy.weight}, "{cloudModeLabel(put.data.policy.cloud)}".
          </Callout>
        ) : null}
      </div>
      {put.error ? <ErrorPanel error={put.error} /> : null}
    </>
  );
}
