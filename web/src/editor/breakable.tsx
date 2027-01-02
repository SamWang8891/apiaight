import { Fragment, type ReactNode } from 'react';

/**
 * Text without spaces that can go on in a second line after a mark inside it, where browsers break none:
 * "m_" and "consumer", not "m_consume" and "r". For a phone, where such text seldom fits one line.
 */
export function breakable(text: string): ReactNode {
  return (text.match(/[^_.:/@]*[_.:/@]+|[^_.:/@]+/g) ?? [text]).map((part, i) => (
    <Fragment key={i}>
      {i > 0 && <wbr />}
      {part}
    </Fragment>
  ));
}
