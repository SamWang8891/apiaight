// The chrome around fields: the label (the key in monospace, as APISIX users know it from the docs,
// then the schema's title), the required mark, and error and help lines for groups and lists.
import { CircleAlert } from 'lucide-react';
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { t } from '../../i18n';
import { useLocked } from '../../ui';

export function FieldLabel({ name, title }: { name: string; title?: string }) {
  return (
    <span className="sf-label">
      <span className="sf-key mono">{name}</span>
      {title !== undefined && (
        <>
          {/* Keeps the words apart in the accessible name. */}{' '}
          <span className="sf-title">{title}</span>
        </>
      )}
    </span>
  );
}

/**
 * A description as help: cut to two lines, with a button for the rest while there is more (screen readers
 * get all of it in any case). Where nothing hovers, on a phone, it is never cut (schema-form.css).
 */
export function HelpText({ text }: { text: string }) {
  const textRef = useRef<HTMLSpanElement>(null);
  const [all, setAll] = useState(false);
  const [cut, setCut] = useState(false);
  useLayoutEffect(() => {
    const el = textRef.current;
    if (!el || all) return;
    const measure = () => setCut(el.scrollHeight > el.clientHeight + 1);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [text, all]);
  return (
    <span className="sf-help-text">
      <span ref={textRef} className={all ? 'sf-desc sf-desc--all' : 'sf-desc'}>
        {text}
      </span>
      {cut && (
        <button type="button" className="sf-link sf-desc__more" aria-expanded={all} onClick={() => setAll(!all)}>
          {t(all ? 'sf.help.less' : 'sf.help.all')}
        </button>
      )}
    </span>
  );
}

/** The required mark, as the kit's Field draws it: hidden while locked (it is an editing instruction). */
export function RequiredMark() {
  const locked = useLocked();
  if (locked) return null;
  return (
    <>
      {' '}
      <span className="sf-required">
        <span aria-hidden="true">*</span>
        <span className="sf-sr-only">({t('ui.required')})</span>
      </span>
    </>
  );
}

/** An error line for chrome that is not a kit Field (groups, lists, the form as a whole). What it is about refers to it by `id` (ui/fieldIds.ts). */
export function ErrorLine({ message, id }: { message: string; id?: string }) {
  return (
    <p className="sf-error" id={id}>
      <CircleAlert aria-hidden="true" size={14} strokeWidth={2.25} />
      <span>{message}</span>
    </p>
  );
}

/** The help of chrome that is not a kit Field (lists, maps), which refers to it by `id`. */
export function GroupHelp({ id, children }: { id: string; children: ReactNode }) {
  return (
    <p className="sf-help" id={id}>
      {children}
    </p>
  );
}
