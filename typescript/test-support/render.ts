import { act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { onTestFinished, vi } from 'vitest';

/**
 * Renders `children` until the test finishes. For test files that begin with
 * `// @vitest-environment jsdom`.
 */
export async function render(children: ReactNode) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const container = document.createElement('main');
  const root = createRoot(container);
  onTestFinished(() => act(() => root.unmount()));
  await act(() => root.render(children));
  return { container, root };
}
