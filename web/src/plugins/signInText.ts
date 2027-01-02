// What a consumer's or credential's auth plugin card says (plugins/auth.ts signInRole, signInOf):
// its badge, its note and its run-options note. Revoke advice names only what certainly stops the
// entry from being used: deleting it, or changing the field APISIX looks it up by (SIGN_IN_FIELD).
// jwe-decrypt decrypts a token rather than signing a request in, so its wording says that.
import { t } from '../i18n';
import { decryptsOnly, onlyLookedUp, type SignIn } from './auth';
import type { Scope } from './scope';

/**
 * The badge for a sign-in plugin's state, or for one APISIX doesn't know ('unused'); "Still signs in" is
 * the danger one. `custom`: a consumer's custom auth plugin, whose other phases "off" does stop
 * (onlyLookedUp), so the badge speaks of the sign-in alone.
 */
export function signInBadge(name: string, state: SignIn['state'] | 'unused', custom = false): { label: string; className: string } {
  const decrypts = decryptsOnly(name);
  switch (state) {
    case 'on':
      return { label: t(custom ? 'pl.card.signIn.alwaysCustom' : 'pl.card.signIn.always'), className: 'pl-card__signin' };
    case 'stillSignsIn':
      return { label: t(decrypts ? 'pl.card.signIn.stillUsed' : 'pl.card.signIn.stillSignsIn'), className: 'pl-card__signin pl-card__signin--on-anyway' };
    case 'signsNobodyIn':
      return { label: t(decrypts ? 'pl.card.signIn.decryptsNothing' : 'pl.card.signIn.signsNobodyIn'), className: 'pl-card__signin' };
    case 'offIgnored':
      return { label: t(custom ? 'pl.card.signIn.offIgnoredCustom' : 'pl.card.signIn.offIgnored'), className: 'pl-card__signin' };
    case 'unused':
      return { label: t('pl.card.signIn.unused'), className: 'pl-card__signin' };
  }
}

/** Why an entry does nothing here, on or off: a plugin run for the whole instance (scope.ts runsForInstance), or a consumer's or credential's multi-auth (signInRole). */
export const noEffectNote = (name: string): string => t(name === 'multi-auth' ? 'pl.card.signIn.multiAuthNote' : 'pl.card.instanceNote', { name });

/** The card's note: what the entry is used for, and what revokes it. `custom` as for signInBadge. */
export function signInNote(name: string, { state, field, checked, missing, unusable, off }: SignIn, custom = false): string {
  const decrypts = decryptsOnly(name);
  if (unusable) return [t(`pl.card.signIn.unusable.${unusable.why}`, { field: unusable.field }), ...(off ? [t('pl.card.signIn.markedOff')] : [])].join(' ');
  if (state === 'signsNobodyIn') return t(decrypts ? 'pl.card.signIn.incompleteNoteDecrypt' : 'pl.card.signIn.incompleteNote', { missing: missing ?? '' });
  if (custom) return t(state === 'on' ? 'pl.card.signIn.noteCustom' : 'pl.card.signIn.offNoteCustom');
  if (field === undefined) return t(state === 'on' ? 'pl.card.signIn.noteNeutral' : 'pl.card.signIn.offIgnoredNote');
  if (decrypts) return t(state === 'on' ? 'pl.card.signIn.noteDecrypt' : 'pl.card.signIn.offNoteDecrypt', { field });
  if (checked) return t(state === 'on' ? 'pl.card.signIn.noteChecked' : 'pl.card.signIn.offNoteChecked', { field, checked });
  return t(state === 'on' ? 'pl.card.signIn.note' : 'pl.card.signIn.offNote', { field });
}

/** What the run options of an auth plugin of a consumer or credential do (onlyLookedUp; multi-auth is not even looked up). */
export function runOptionsNote(scope: Scope, name: string): string {
  if (name === 'multi-auth') return t('pl.meta.multiAuth', { name });
  if (scope === 'credential') return t('pl.meta.signInCredential', { name });
  return t(onlyLookedUp(scope, name) ? 'pl.meta.signInConsumer' : 'pl.meta.signInCustom', { name });
}
