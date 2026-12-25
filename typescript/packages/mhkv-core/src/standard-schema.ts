/** Zero-dependency structural subset of Standard Schema v1 (Zod, Valibot, ArkType, etc.). */
export interface StandardSchemaV1<Input = unknown, Output = Input> {
  readonly '~standard': {
    readonly version: 1;
    readonly vendor: string;
    readonly types?: { readonly input: Input; readonly output: Output } | undefined;
    readonly validate: (
      value: unknown,
    ) => StandardSchemaResult<Output> | Promise<StandardSchemaResult<Output>>;
  };
}

export interface StandardSchemaIssue {
  readonly message: string;
  readonly path?: readonly (PropertyKey | { readonly key: PropertyKey })[] | undefined;
}

export type StandardSchemaResult<Output> =
  | { readonly value: Output; readonly issues?: undefined }
  | { readonly issues: readonly StandardSchemaIssue[] };

/** The type a schema validates, which is what a store holds. */
export type SchemaInput<S extends StandardSchemaV1<any, any>> = NonNullable<
  S['~standard']['types']
>['input'];

/** The type a schema gives, which is what a key reads and writes. */
export type SchemaOutput<S extends StandardSchemaV1<any, any>> = NonNullable<
  S['~standard']['types']
>['output'];

/** The `cause` of a `KeyCodingError` for a value that a Standard Schema turned away. */
export class SchemaValidationError extends Error {
  readonly issues: readonly StandardSchemaIssue[];

  constructor(issues: readonly StandardSchemaIssue[]) {
    const messages = issues.map((issue) => issue.message).join('; ');
    super(`Schema validation failed: ${messages || 'invalid value'}`);
    this.name = 'SchemaValidationError';
    this.issues = issues;
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

export function validateStandardSchema<T>(schema: StandardSchemaV1<unknown, T>, value: unknown): T {
  const result = schema['~standard'].validate(value);
  if ('then' in result) {
    throw new TypeError('A schema with asynchronous validation cannot be used by a key');
  }
  if (result.issues) throw new SchemaValidationError(result.issues);
  return result.value;
}
