/**
 * Globale Rollen gelten für das Backoffice und den Agenten.
 * Kund:innen-Rollen (ORGANIZER, TRAVELER) ergeben sich pro Reise aus der Teilnahme.
 */
export const GLOBAL_ROLES = ['BOOKING_STAFF', 'BOOKING_LEAD', 'PLATFORM_AGENT'] as const;
export type GlobalRole = (typeof GLOBAL_ROLES)[number];

export const PARTICIPATION_ROLES = ['ORGANIZER', 'TRAVELER'] as const;
export type ParticipationRole = (typeof PARTICIPATION_ROLES)[number];

export const LANGUAGES = ['de', 'en'] as const;
export type Language = (typeof LANGUAGES)[number];
