// What a keystroke in a tag box costs: the tags are not drawn again for it. With 5,000 of them each key
// took about 150 ms (UI-19).
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { expect, it, vi } from 'vitest';
import { TagInput } from './index';

/** How many remove buttons were drawn: each tag's holds one X icon. */
const drawn = vi.hoisted(() => ({ icons: 0 }));
vi.mock('lucide-react', async (original) => {
  const icons = await original<typeof import('lucide-react')>();
  const { X } = icons;
  return {
    ...icons,
    X: (props: Parameters<typeof X>[0]) => {
      drawn.icons += 1;
      return <X {...props} />;
    },
  };
});

it('typing draws no tag again; adding one still shows it, and removing one removes the right one', async () => {
  const user = userEvent.setup();
  function Hosts() {
    const [value, setValue] = useState(['a', 'b', 'c']);
    return <TagInput label="Hosts" value={value} onChange={setValue} />;
  }
  render(<Hosts />);
  const input = screen.getByRole('textbox', { name: 'Hosts' });
  const before = drawn.icons;
  await user.type(input, 'typed');
  expect(drawn.icons).toBe(before);
  await user.keyboard('{Enter}');
  const removes = screen.getAllByRole('button');
  expect(removes).toHaveLength(4);
  await user.click(removes[1] as HTMLElement);
  expect([...document.querySelectorAll('.ui-chip')].map((chip) => chip.textContent)).toEqual(['a', 'c', 'typed']);
});
