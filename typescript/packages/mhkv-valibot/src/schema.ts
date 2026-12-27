import type * as v from 'valibot';

export type Schema = v.BaseSchema<unknown, unknown, v.BaseIssue<unknown>>;

/** What `v.object()` and `v.strictObject()` make, alone or with validations piped after them. */
export type ObjectSchema = Schema & {
  readonly type: 'object' | 'strict_object';
  readonly entries: v.ObjectEntries;
};

/** An options argument that can be left out when none of the options are required. */
export type OptionsArgument<Options> = {} extends Options
  ? [options?: Options]
  : [options: Options];
