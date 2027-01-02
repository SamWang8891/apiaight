// What a choice in the upstream form takes out of the draft (the nodes, for service discovery; a check turned
// off; the certificate, for another source of it), kept until the editing session ends, so that going back puts
// it back and a click on the wrong choice costs nothing. The draft never holds it meanwhile. A tab switch keeps
// it, a save or Discard forgets it (useSessionViewState).
import type { Obj } from '../api/types';
import { getPath, setPath, setPathRaw, type Path } from '../editor/draft';
import { useSessionViewState } from '../ui';

type Held = [path: Path, value: unknown][];

/** `section`: whose choices these are; each of them has a name of its own there (`side`). */
export function useRemoved(section: string) {
  const [held, setHeld] = useSessionViewState<Record<string, Held>>(`upstream.removed.${section}`, {});
  return {
    /** `up` without what it holds at `paths`, which is kept for `side`. `prune`: nor an object left empty by it (setPath). */
    remove: (up: Obj, side: string, paths: Path[], prune = true): Obj => {
      const taken = paths.map((path): Held[number] => [path, getPath(up, path)]).filter(([, value]) => value !== undefined);
      if (taken.length > 0) setHeld((prev) => ({ ...prev, [side]: taken }));
      return paths.reduce((next, path) => (prune ? setPath : setPathRaw)(next, path, undefined), up);
    },
    /** `up` with what is kept for `side`, wherever it holds nothing by now; it is kept no longer. */
    putBack: (up: Obj, side: string): Obj => {
      setHeld((prev) => ({ ...prev, [side]: [] }));
      return (held[side] ?? []).reduce((next, [path, value]) => (getPath(next, path) === undefined ? setPathRaw(next, path, value) : next), up);
    },
  };
}
