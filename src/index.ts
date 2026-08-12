/**
 * fixture-factory
 * Seeded, deterministic test fixture builder: sequences, pick, factory
 * refs (with a depth limit), composable traits, and afterBuild hooks.
 * Zero runtime dependencies.
 */

// --- Seeded PRNG -----------------------------------------------------------

/** mulberry32 seeded PRNG. Same seed -> same output sequence, always. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return function next(): number {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// --- Build context -----------------------------------------------------------

export interface BuildContext {
  rng: () => number;
  /** 1-based counter, incremented once per build() call on this factory. */
  sequenceIndex: number;
  /** Ref-chain depth, 0 at the top-level factory. */
  depth: number;
}

// --- Template markers --------------------------------------------------------

export interface SequenceMarker<T> {
  kind: "sequence";
  fn: (index: number) => T;
}

export function sequence<T>(fn: (index: number) => T): SequenceMarker<T> {
  return { kind: "sequence", fn };
}

export interface PickMarker<T> {
  kind: "pick";
  values: readonly T[];
}

export function pick<T>(values: readonly T[]): PickMarker<T> {
  return { kind: "pick", values };
}

export interface RefMarker<T extends Record<string, unknown>> {
  kind: "ref";
  factory: Factory<T>;
  overrides?: Partial<T>;
  /** Override the default ref-chain depth limit (default 3) for this ref. */
  maxDepth?: number;
}

export function ref<T extends Record<string, unknown>>(
  factory: Factory<T>,
  overrides?: Partial<T>,
  maxDepth?: number
): RefMarker<T> {
  return { kind: "ref", factory, overrides, maxDepth };
}

type TemplateValue<V> =
  | V
  | SequenceMarker<V>
  | PickMarker<V>
  | RefMarker<Record<string, unknown>>
  | ((ctx: BuildContext) => V);

export type Template<T> = { [K in keyof T]: TemplateValue<T[K]> };

type AfterBuildHook<T> = (built: T, ctx: BuildContext) => T | void;

const DEFAULT_REF_MAX_DEPTH = 3;

function isMarker(value: unknown): value is { kind: string } {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    "kind" in (value as Record<string, unknown>)
  );
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    Object.getPrototypeOf(value) === Object.prototype
  );
}

function resolveField(value: unknown, ctx: BuildContext): unknown {
  if (isMarker(value)) {
    const marker = value as
      | SequenceMarker<unknown>
      | PickMarker<unknown>
      | RefMarker<Record<string, unknown>>;

    if (marker.kind === "sequence") {
      return (marker as SequenceMarker<unknown>).fn(ctx.sequenceIndex);
    }
    if (marker.kind === "pick") {
      const values = (marker as PickMarker<unknown>).values;
      const index = Math.floor(ctx.rng() * values.length);
      return values[Math.min(index, values.length - 1)];
    }
    if (marker.kind === "ref") {
      const refMarker = marker as RefMarker<Record<string, unknown>>;
      const maxDepth = refMarker.maxDepth ?? DEFAULT_REF_MAX_DEPTH;
      if (ctx.depth + 1 > maxDepth) {
        return null;
      }
      return refMarker.factory._buildInternal(refMarker.overrides, undefined, {
        depth: ctx.depth + 1,
      });
    }
  }

  if (typeof value === "function") {
    return (value as (ctx: BuildContext) => unknown)(ctx);
  }

  if (isPlainObject(value)) {
    return resolveTemplate(value as Record<string, unknown>, ctx);
  }

  return value;
}

function resolveTemplate(
  template: Record<string, unknown>,
  ctx: BuildContext
): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const key of Object.keys(template)) {
    result[key] = resolveField(template[key], ctx);
  }
  return result;
}

function mergeTemplates(
  base: Record<string, unknown>,
  overlays: Array<Record<string, unknown>>
): Record<string, unknown> {
  let merged = { ...base };
  for (const overlay of overlays) {
    merged = { ...merged, ...overlay };
  }
  return merged;
}

// --- Factory -----------------------------------------------------------------

export interface FactoryOptions {
  /** Seed for this factory's internal PRNG. Default 0. */
  seed?: number;
}

export interface BuildOptions {
  /** Trait names to apply, in order, on top of the base template. */
  traits?: string[];
}

export class Factory<T extends Record<string, unknown>> {
  private readonly template: Template<T>;
  private readonly traits = new Map<string, Partial<Template<T>>>();
  private readonly hooks: AfterBuildHook<T>[] = [];
  private readonly rng: () => number;
  private sequenceCounter = 0;

  constructor(
    public readonly name: string,
    template: Template<T>,
    options: FactoryOptions = {}
  ) {
    this.template = template;
    this.rng = mulberry32(options.seed ?? 0);
  }

  /** Register a named, composable partial-template trait. */
  trait(name: string, partialTemplate: Partial<Template<T>>): this {
    this.traits.set(name, partialTemplate);
    return this;
  }

  /** Register a hook that runs after a fixture is built. */
  afterBuild(hook: AfterBuildHook<T>): this {
    this.hooks.push(hook);
    return this;
  }

  build(overrides?: Partial<T>, options: BuildOptions = {}): T {
    return this._buildInternal(overrides, options, { depth: 0 });
  }

  buildList(n: number, overrides?: Partial<T>, options: BuildOptions = {}): T[] {
    const results: T[] = [];
    for (let i = 0; i < n; i++) {
      results.push(this.build(overrides, options));
    }
    return results;
  }

  /** @internal used for ref-chain resolution; not part of the public contract. */
  _buildInternal(
    overrides: Partial<T> | undefined,
    options: BuildOptions | undefined,
    parentCtx: { depth: number }
  ): T {
    this.sequenceCounter += 1;
    const ctx: BuildContext = {
      rng: this.rng,
      sequenceIndex: this.sequenceCounter,
      depth: parentCtx.depth,
    };

    const traitOverlays = (options?.traits ?? []).map((traitName) => {
      const t = this.traits.get(traitName);
      if (!t) throw new Error(`fixture-factory: unknown trait "${traitName}" on "${this.name}"`);
      return t as Record<string, unknown>;
    });

    const mergedTemplate = mergeTemplates(
      this.template as unknown as Record<string, unknown>,
      traitOverlays
    );

    let built = resolveTemplate(mergedTemplate, ctx) as T;
    if (overrides) built = { ...built, ...overrides };

    for (const hook of this.hooks) {
      const result = hook(built, ctx);
      if (result !== undefined) built = result;
    }

    return built;
  }
}

/** Define a new fixture factory. */
export function define<T extends Record<string, unknown>>(
  name: string,
  template: Template<T>,
  options: FactoryOptions = {}
): Factory<T> {
  return new Factory<T>(name, template, options);
}
