import { createPortal } from 'react-dom';
import './overlay.css';

/**
 * Lies under an open menu or list on a phone, over the page: the tap that closes the one lands here, not on
 * what is below it, where a card is one big link. `dark` for a list that takes the screen's whole width.
 */
export function TapShield({ dark, onTap }: { dark?: boolean; onTap: () => void }) {
  return createPortal(
    // An open dialog takes touches from everything else on the page (Radix, on <body>); this takes them back.
    <div className={dark ? 'ui-shield ui-shield--dark' : 'ui-shield'} style={{ pointerEvents: 'auto' }} aria-hidden="true" onClick={onTap} />,
    document.body,
  );
}
