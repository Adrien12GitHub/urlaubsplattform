import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  addDays,
  createTripSchema,
  LANGUAGES,
  todayIso,
  type CreateTripInput,
  type Language,
} from '@urlaub/domain';
import { useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useNavigate } from 'react-router';
import { api, ApiError } from '../api.ts';
import { errorsByPath, Field } from '../components/Field.tsx';
import { fromLocalInput, toLocalInput } from '../format.ts';
import { usePageTitle } from '../page.ts';

interface Draft {
  title: string;
  destination: string;
  proposals: { startDate: string; endDate: string }[];
  voteEndsAtLocal: string;
  budgetEuro: string;
  participants: { name: string; email: string; language: Language }[];
}

const DAYS_UNTIL_VOTE_ENDS = 7;

function initialDraft(): Draft {
  const voteEnds = new Date();
  voteEnds.setDate(voteEnds.getDate() + DAYS_UNTIL_VOTE_ENDS);
  voteEnds.setHours(18, 0, 0, 0);
  return {
    title: '',
    destination: '',
    proposals: [{ startDate: '', endDate: '' }],
    voteEndsAtLocal: toLocalInput(voteEnds),
    budgetEuro: '',
    participants: [{ name: '', email: '', language: 'de' }],
  };
}

function toInput(draft: Draft): CreateTripInput {
  return {
    title: draft.title,
    destination: draft.destination,
    proposals: draft.proposals,
    voteEndsAt: fromLocalInput(draft.voteEndsAtLocal),
    budgetPerPersonCents: Math.round(Number(draft.budgetEuro.replace(',', '.')) * 100),
    participants: draft.participants,
  };
}

/** Startformular „Reise anlegen“ (05-masken.md) – startet den Prozess „Wir fahren weg“. */
export function NewTripPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const formRef = useRef<HTMLFormElement>(null);
  const [draft, setDraft] = useState(initialDraft);
  const [errors, setErrors] = useState<Record<string, string>>({});

  usePageTitle(t('newTrip.title'));
  const create = useMutation({
    mutationFn: api.createTrip,
    onSuccess: async ({ id }) => {
      await queryClient.invalidateQueries({ queryKey: ['trips'] });
      void navigate(`/trips/${id}`);
    },
    onError: (error) => {
      if (error instanceof ApiError && error.issues.length > 0) showErrors(errorsByPath(error.issues));
    },
  });

  function showErrors(found: Record<string, string>) {
    setErrors(found);
    // Fokus auf das erste fehlerhafte Feld (Barrierefreiheit)
    requestAnimationFrame(() =>
      formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus(),
    );
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    const result = createTripSchema(new Date()).safeParse(toInput(draft));
    if (!result.success) return showErrors(errorsByPath(result.error.issues));
    setErrors({});
    create.mutate(result.data);
  }

  const update = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));
  const minDate = addDays(todayIso(new Date()), 1);

  return (
    <section className="page" aria-labelledby="new-trip-title">
      <Link className="back" to="/">
        ‹ {t('trips.title')}
      </Link>
      <h1 id="new-trip-title">{t('newTrip.title')}</h1>
      <form data-tour="new-trip" ref={formRef} onSubmit={submit} noValidate className="form">
        <Field id="title" label={t('newTrip.tripName')} error={errors['title']}>
          {(p) => <input {...p} value={draft.title} onChange={(e) => update({ title: e.target.value })} />}
        </Field>
        <Field id="destination" label={t('newTrip.destination')} error={errors['destination']}>
          {(p) => (
            <input
              {...p}
              value={draft.destination}
              onChange={(e) => update({ destination: e.target.value })}
            />
          )}
        </Field>

        <fieldset>
          <legend>{t('newTrip.proposals')}</legend>
          {errors['proposals'] && <p className="field-error">⚠ {t(`errors.${errors['proposals']}`)}</p>}
          {draft.proposals.map((proposal, index) => (
            <div className="row" key={index}>
              <Field
                id={`proposal-${index}-start`}
                label={t('newTrip.from')}
                error={errors[`proposals.${index}.startDate`]}
              >
                {(p) => (
                  <input
                    {...p}
                    type="date"
                    min={minDate}
                    value={proposal.startDate}
                    onChange={(e) =>
                      update({
                        proposals: draft.proposals.map((x, i) =>
                          i === index ? { ...x, startDate: e.target.value } : x,
                        ),
                      })
                    }
                  />
                )}
              </Field>
              <Field id={`proposal-${index}-end`} label={t('newTrip.to')}>
                {(p) => (
                  <input
                    {...p}
                    type="date"
                    min={proposal.startDate || minDate}
                    value={proposal.endDate}
                    onChange={(e) =>
                      update({
                        proposals: draft.proposals.map((x, i) =>
                          i === index ? { ...x, endDate: e.target.value } : x,
                        ),
                      })
                    }
                  />
                )}
              </Field>
              {draft.proposals.length > 1 && (
                <button
                  type="button"
                  className="icon-button"
                  aria-label={t('newTrip.removeProposal', { n: index + 1 })}
                  onClick={() => update({ proposals: draft.proposals.filter((_, i) => i !== index) })}
                >
                  ✕
                </button>
              )}
            </div>
          ))}
          <button
            type="button"
            className="link-button"
            onClick={() => update({ proposals: [...draft.proposals, { startDate: '', endDate: '' }] })}
          >
            + {t('newTrip.addProposal')}
          </button>
        </fieldset>

        <Field id="voteEndsAt" label={t('newTrip.voteEndsAt')} error={errors['voteEndsAt']}>
          {(p) => (
            <input
              {...p}
              type="datetime-local"
              value={draft.voteEndsAtLocal}
              onChange={(e) => update({ voteEndsAtLocal: e.target.value })}
            />
          )}
        </Field>
        <Field
          id="budget"
          label={t('newTrip.budget')}
          hint={t('newTrip.budgetHint')}
          error={errors['budgetPerPersonCents']}
        >
          {(p) => (
            <input
              {...p}
              inputMode="decimal"
              value={draft.budgetEuro}
              onChange={(e) => update({ budgetEuro: e.target.value })}
            />
          )}
        </Field>

        <fieldset>
          <legend>{t('newTrip.participants')}</legend>
          <p className="hint">{t('newTrip.participantsHint')}</p>
          {errors['participants'] && <p className="field-error">⚠ {t(`errors.${errors['participants']}`)}</p>}
          {draft.participants.map((person, index) => {
            const set = (patch: Partial<Draft['participants'][number]>) =>
              update({
                participants: draft.participants.map((x, i) => (i === index ? { ...x, ...patch } : x)),
              });
            return (
              <div className="person" key={index}>
                <Field
                  id={`person-${index}-name`}
                  label={t('newTrip.name')}
                  error={errors[`participants.${index}.name`]}
                >
                  {(p) => (
                    <input {...p} value={person.name} onChange={(e) => set({ name: e.target.value })} />
                  )}
                </Field>
                <Field
                  id={`person-${index}-email`}
                  label={t('newTrip.email')}
                  error={errors[`participants.${index}.email`]}
                >
                  {(p) => (
                    <input
                      {...p}
                      type="email"
                      value={person.email}
                      onChange={(e) => set({ email: e.target.value })}
                    />
                  )}
                </Field>
                <Field id={`person-${index}-language`} label={t('newTrip.language')}>
                  {(p) => (
                    <select
                      {...p}
                      value={person.language}
                      onChange={(e) => set({ language: e.target.value as Language })}
                    >
                      {LANGUAGES.map((lang) => (
                        <option key={lang} value={lang}>
                          {t(`languages.${lang}`)}
                        </option>
                      ))}
                    </select>
                  )}
                </Field>
                {draft.participants.length > 1 && (
                  <button
                    type="button"
                    className="link-button"
                    onClick={() => update({ participants: draft.participants.filter((_, i) => i !== index) })}
                  >
                    {t('newTrip.removePerson', { n: index + 1 })}
                  </button>
                )}
              </div>
            );
          })}
          <button
            type="button"
            className="link-button"
            onClick={() =>
              update({ participants: [...draft.participants, { name: '', email: '', language: 'de' }] })
            }
          >
            + {t('newTrip.addPerson')}
          </button>
        </fieldset>

        {create.isError && !(create.error instanceof ApiError && create.error.issues.length > 0) && (
          <p role="alert" className="error">
            {t('app.error')}
          </p>
        )}
        <button type="submit" className="primary" disabled={create.isPending}>
          {t('newTrip.submit')}
        </button>
      </form>
    </section>
  );
}
