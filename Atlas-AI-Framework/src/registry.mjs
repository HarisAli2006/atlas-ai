import { AtlasError, plainObject } from './errors.mjs';

export class ToolRegistry {
  #tools = new Map();

  register({ name, description, inputSchema, execute }) {
    if (!/^[a-z][a-z0-9_]{1,48}$/.test(name) || this.#tools.has(name))
      throw new Error('Invalid or duplicate tool name: ' + name);
    if (typeof execute !== 'function' || inputSchema?.type !== 'object')
      throw new Error('Tool must define an object schema and handler');
    this.#tools.set(name, { name, description, inputSchema, execute });
    return this;
  }

  list() {
    return [...this.#tools.values()].map(({ execute, ...spec }) =>
      structuredClone(spec));
  }

  validate(name, input) {
    const tool = this.#tools.get(name);
    if (!tool) throw new AtlasError('UNKNOWN_TOOL', 'Tool is not registered');
    const schema = tool.inputSchema;
    if (!plainObject(input)) throw new AtlasError('INVALID_INPUT', 'Tool input must be an object');
    for (const key of schema.required ?? []) {
      if (!Object.hasOwn(input, key))
        throw new AtlasError('INVALID_INPUT', 'Missing required argument: ' + key);
    }
    for (const [key, value] of Object.entries(input)) {
      const rules = Object.hasOwn(schema.properties, key) ? schema.properties[key] : null;
      if (!rules) throw new AtlasError('INVALID_INPUT', 'Unexpected argument: ' + key);
      const validType = rules.type === 'number' ? typeof value === 'number' && Number.isFinite(value)
        : rules.type === 'integer' ? Number.isSafeInteger(value)
        : rules.type === 'string' ? typeof value === 'string'
        : rules.type === 'boolean' ? typeof value === 'boolean'
        : false;
      if (!validType) throw new AtlasError('INVALID_INPUT', 'Wrong argument type: ' + key);
      if (rules.enum && !rules.enum.includes(value))
        throw new AtlasError('INVALID_INPUT', 'Unsupported value for: ' + key);
      if (typeof value === 'string' && (value.length < (rules.minLength ?? 0)
        || value.length > (rules.maxLength ?? 1000)))
        throw new AtlasError('INVALID_INPUT', 'Invalid string length: ' + key);
      if (typeof value === 'number' && (value < (rules.minimum ?? -Infinity)
        || value > (rules.maximum ?? Infinity)))
        throw new AtlasError('INVALID_INPUT', 'Numeric argument out of bounds: ' + key);
    }
    return tool;
  }

  async execute(name, input, { signal, timeoutMs = 10_000 } = {}) {
    const tool = this.validate(name, input);
    const combined = signal
      ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)])
      : AbortSignal.timeout(timeoutMs);
    if (combined.aborted) throw new AtlasError('TOOL_TIMEOUT', 'Tool execution cancelled', 504);
    let rejectAbort;
    const aborted = new Promise((_, reject) => {
      rejectAbort = () => reject(new AtlasError('TOOL_TIMEOUT', 'Tool execution timed out', 504));
      combined.addEventListener('abort', rejectAbort, { once: true });
    });
    try {
      const result = await Promise.race([
        Promise.resolve().then(() => tool.execute(structuredClone(input), { signal: combined })),
        aborted
      ]);
      const serialised = JSON.stringify(result);
      if (typeof serialised !== 'string' || serialised.length > 24_000)
        throw new AtlasError('TOOL_OUTPUT', 'Invalid or oversized tool output', 502);
      return JSON.parse(serialised);
    } finally {
      combined.removeEventListener('abort', rejectAbort);
    }
  }
}
