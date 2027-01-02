// CodeMirror's file can't be fetched (a dropped connection, a deploy that removed the old file): only the
// editor says so, with a Retry that works; the page around it, and the draft it holds, stay (UI-1).
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { t } from '../i18n';
import { CodeEditor } from './index';

const server = vi.hoisted(() => ({ down: false, asked: 0 }));
vi.mock('./codemirror/CodeEditorImpl', async (original) => {
  server.asked += 1;
  if (server.down) throw new TypeError('Failed to fetch dynamically imported module');
  return original();
});

beforeEach(() => {
  server.down = true;
  server.asked = 0;
  // React reports the error the boundary caught; these tests expect it.
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.restoreAllMocks();
});

const TEXT = '{"uri": "/v1/*"}';
const failed = () => screen.findByRole('alert');
const retry = () => screen.getByRole('button', { name: t('ui.code.retry') });

/** A page that holds typed input, with an editor that is opened later (an editor's JSON tab). */
function Page() {
  const [name, setName] = useState('');
  const [open, setOpen] = useState(false);
  return (
    <>
      <input aria-label="Name" value={name} onChange={(e) => setName(e.target.value)} />
      <button type="button" onClick={() => setOpen((was) => !was)}>
        JSON
      </button>
      {open && <CodeEditor language="text" value={TEXT} onChange={() => {}} aria-label="Route JSON" />}
    </>
  );
}

// The order matters: the file is fetched once per page, so the first load that succeeds ends the failures.
describe('CodeEditor whose file can’t be fetched', () => {
  it('shows the text with the reason and a Retry; the page around it, and what was typed there, stay', async () => {
    const user = userEvent.setup();
    render(<Page />);
    await user.type(screen.getByRole('textbox', { name: 'Name' }), 'typed');
    await user.click(screen.getByRole('button', { name: 'JSON' }));
    expect(await failed()).toHaveTextContent(t('ui.code.failed', { error: '' }).trim());
    expect(screen.getByText(TEXT)).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Name' })).toHaveValue('typed');
  });

  it('focus in the text while it loads stays in the text, not on the page, when the load fails', async () => {
    const user = userEvent.setup();
    render(<Page />);
    await user.click(screen.getByRole('button', { name: 'JSON' }));
    screen.getByText(TEXT).focus();
    await failed();
    expect(screen.getByText(TEXT)).toHaveFocus();
  });

  it('Retry asks for the file again: still down, it says so again; back up, the editor is there, with focus', async () => {
    const user = userEvent.setup();
    render(<Page />);
    await user.click(screen.getByRole('button', { name: 'JSON' }));
    await failed();
    const before = server.asked;
    await user.click(retry());
    await failed();
    expect(server.asked).toBe(before + 1);
    expect(screen.getByText(TEXT)).toHaveFocus();

    server.down = false;
    await user.click(retry());
    const content = await screen.findByRole('textbox', { name: 'Route JSON' });
    expect(content).toHaveTextContent(TEXT);
    expect(content).toHaveFocus();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});
