import { createReactHooks } from 'mhkv-core/react';
import { useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { Key } from 'web-mhkv';
import { loaded } from './actions';

const stateKey = Key.json<{ count: number }>('hook.json', { default: { count: 0 } });

/** Shows two values with React's hooks, which change them once they are on the page. */
export function runHooks(): void {
  const mhkv = loaded();
  const store = mhkv.createMMKV({ id: 'e2e.hooks' });
  const { useMMKVKey, useMMKVString } = createReactHooks(mhkv);

  function Probe() {
    const [label, setLabel] = useMMKVString('hook.label', store);
    const [state, setState] = useMMKVKey(stateKey, store);
    useEffect(() => {
      setLabel('set by a hook');
      setState({ count: 7 });
    }, [setLabel, setState]);
    return (
      <output>
        {label} {state.count}
      </output>
    );
  }

  createRoot(document.getElementById('root')!).render(<Probe />);
}
