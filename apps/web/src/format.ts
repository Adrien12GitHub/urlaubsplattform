import { useTranslation } from 'react-i18next';

/** Datums- und Geldformate in der Sprache der Oberfläche. Kalenderdaten sind reine Tage (UTC, ohne Uhrzeit). */
export function useFormat() {
  const { i18n } = useTranslation();
  const locale = i18n.language === 'en' ? 'en-GB' : 'de-DE';
  const day = new Intl.DateTimeFormat(locale, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  });
  const dateTime = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' });
  const time = new Intl.DateTimeFormat(locale, { timeStyle: 'short' });
  const money = new Intl.NumberFormat(locale, { style: 'currency', currency: 'EUR' });
  const percent = new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 1 });
  const unit = (value: number, name: 'minute' | 'hour' | 'day', digits: number) =>
    new Intl.NumberFormat(locale, {
      style: 'unit',
      unit: name,
      unitDisplay: name === 'day' ? 'long' : 'short',
      maximumFractionDigits: digits,
    }).format(value);
  return {
    percent: (share: number) => percent.format(share),
    /** Dauer in der passenden Einheit: Minuten, Stunden, ab zwei Tagen Tage */
    duration: (ms: number) => {
      const minutes = ms / 60_000;
      if (minutes < 60) return unit(minutes, 'minute', 0);
      if (minutes < 48 * 60) return unit(minutes / 60, 'hour', 0);
      return unit(minutes / (24 * 60), 'day', 1);
    },
    day: (iso: string) => day.format(new Date(`${iso}T00:00:00Z`)),
    range: (start: string, end: string) =>
      `${day.format(new Date(`${start}T00:00:00Z`))} – ${day.format(new Date(`${end}T00:00:00Z`))}`,
    dateTime: (iso: string) => dateTime.format(new Date(iso)),
    time: (iso: string) => time.format(new Date(iso)),
    money: (cents: number) => money.format(cents / 100),
  };
}

/** Wert für <input type="datetime-local"> in lokaler Zeit */
export function toLocalInput(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

/** <input type="datetime-local"> → ISO mit Zeitzone; ungültig → leerer String (Validierung meldet es) */
export function fromLocalInput(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : date.toISOString();
}
