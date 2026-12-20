import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api, type Persona } from '../api.ts';

export function LoginPage() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const personas = useQuery({ queryKey: ['personas'], queryFn: api.personas });
  const login = useMutation({
    mutationFn: api.login,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['me'] }),
  });

  if (personas.isPending) return <p role="status">{t('app.loading')}</p>;
  if (personas.isError) return <p role="alert">{t('app.error')}</p>;

  const customers = personas.data.filter((p) => p.globalRole === null);
  const backoffice = personas.data.filter((p) => p.globalRole !== null);

  return (
    <section className="page" aria-labelledby="login-title">
      <h1 id="login-title">{t('login.title')}</h1>
      <p>{t('login.intro')}</p>
      {login.isError && (
        <p role="alert" className="error">
          {t('login.failed')}
        </p>
      )}
      <PersonaGroup
        title={t('login.customers')}
        personas={customers}
        onPick={login.mutate}
        busy={login.isPending}
      />
      <PersonaGroup
        title={t('login.backoffice')}
        personas={backoffice}
        onPick={login.mutate}
        busy={login.isPending}
      />
    </section>
  );
}

interface PersonaGroupProps {
  title: string;
  personas: Persona[];
  onPick: (login: string) => void;
  busy: boolean;
}

function PersonaGroup({ title, personas, onPick, busy }: PersonaGroupProps) {
  const { t } = useTranslation();
  return (
    <>
      <h2>{title}</h2>
      <ul className="persona-list">
        {personas.map((p) => {
          const role = p.globalRole ? t(`roles.${p.globalRole}`) : null;
          const label = t('login.as', { name: p.displayName }) + (role ? ` (${role})` : '');
          return (
            <li key={p.login}>
              <button
                type="button"
                className="persona"
                aria-label={label}
                disabled={busy}
                onClick={() => onPick(p.login)}
              >
                <span className="avatar" aria-hidden="true">
                  {initials(p.displayName)}
                </span>
                <span>
                  <span className="persona-name">{p.displayName}</span>
                  {role && <span className="persona-role">{role}</span>}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </>
  );
}

function initials(name: string): string {
  return name
    .split(' ')
    .map((part) => part[0] ?? '')
    .join('')
    .slice(0, 2)
    .toUpperCase();
}
