import type {
  ConfigurationHandle,
  StoreHandle,
  SubscriptionHandle,
} from 'mhkv-core/raw';

/** What `mhkv.h` calls a handle, and whether it was destroyed, which leaves no pointer. */
class Handle {
  readonly kind: HandleKind<object>;
  pointer: number;

  constructor(kind: HandleKind<object>, pointer: number) {
    this.kind = kind;
    this.pointer = pointer;
  }
}

/** One of the header's opaque types, whose handles are `T` to users of the raw layer. */
export class HandleKind<T extends object> {
  wrap(pointer: number): T {
    return new Handle(this, pointer) as unknown as T;
  }

  pointer(handle: T): number {
    const { pointer } = this.#check(handle);
    if (pointer === 0) throw new Error('Handle already destroyed');
    return pointer;
  }

  /** Ends a handle, and returns its pointer unless something ended it before. */
  take(handle: T | null): number | undefined {
    if (handle === null || handle === undefined) return undefined;
    const checked = this.#check(handle);
    const { pointer } = checked;
    checked.pointer = 0;
    return pointer === 0 ? undefined : pointer;
  }

  #check(handle: T): Handle {
    if (handle instanceof Handle && handle.kind === this) return handle;
    throw new TypeError('Invalid MHKV handle');
  }
}

export const configurationKind = new HandleKind<ConfigurationHandle>();
export const storeKind = new HandleKind<StoreHandle>();
export const subscriptionKind = new HandleKind<SubscriptionHandle>();
