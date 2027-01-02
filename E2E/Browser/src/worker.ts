import { type ActionName, run } from './actions';

export interface Request {
  readonly name: ActionName;
  readonly parameters: unknown[];
}

export type Response = { readonly value: unknown } | { readonly error: unknown };

self.onmessage = async ({ data, ports }: MessageEvent<Request>) => {
  const response: Response = await run(data.name, data.parameters).then(
    (value) => ({ value }),
    (error: Error) => ({ error: String(error) }),
  );
  ports[0]!.postMessage(response);
};
