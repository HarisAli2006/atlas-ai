import { randomUUID } from 'node:crypto';
import { AtlasError, plainObject, boundedInt } from './errors.mjs';
import { createRegistry } from './tools.mjs';
import { DemoModel, OllamaModel } from './models.mjs';

function validateDecision(choice) {
  if (!plainObject(choice)) throw new AtlasError('INVALID_DECISION', 'Model decision must be an object');
  if (choice.kind === 'final') {
    if (typeof choice.answer !== 'string' || !choice.answer.trim() || choice.answer.length > 12_000)
      throw new AtlasError('INVALID_DECISION', 'Final decision must have a nonempty answer');
    if (Object.keys(choice).some(k => !['kind','answer'].includes(k)))
      throw new AtlasError('INVALID_DECISION', 'Unexpected field in final decision');
    return choice;
  }
  if (choice.kind === 'tool' && typeof choice.tool === 'string' && plainObject(choice.input)
    && Object.keys(choice).every(k => ['kind','tool','input'].includes(k))) return choice;
  throw new AtlasError('INVALID_DECISION', 'Tool decision must contain tool name and object input');
}

export class AtlasAgent {
  constructor({ registry = createRegistry(), model = new DemoModel(), maxSteps = 6, runTimeoutMs = 120_000, toolTimeoutMs = 10_000 } = {}) {
    this.registry = registry;
    this.model = model;
    this.maxSteps = boundedInt(maxSteps, 6, 1, 12);
    this.runTimeoutMs = runTimeoutMs;
    this.toolTimeoutMs = toolTimeoutMs;
  }

  async run(goal, { signal: external } = {}) {
    if (typeof goal !== 'string' || !goal.trim() || goal.length > 2000)
      throw new AtlasError('INVALID_GOAL', 'Goal must be a nonempty string of at most 2000 characters');
    const id = randomUUID();
    const started = Date.now();
    const deadline = AbortSignal.timeout(this.runTimeoutMs);
    const signal = external ? AbortSignal.any([external, deadline]) : deadline;
    const steps = [];
    const feedback = [];
    const seen = new Set();
    const result = (status, answer) => ({
      id, status, provider: this.model.name ?? 'custom', answer, steps,
      feedback, durationMs: Date.now() - started
    });

    for (let attempt = 1; attempt <= this.maxSteps; attempt++) {
      if (signal.aborted) return result('timeout', 'Execution deadline reached.');
      let choice;
      try {
        choice = validateDecision(await this.model.next({
          goal: goal.trim(), tools: this.registry.list(),
          steps: structuredClone(steps), feedback: structuredClone(feedback), signal
        }));
      } catch (err) {
        if (signal.aborted) return result('timeout', 'Execution deadline reached.');
        if (err.code === 'MODEL_UNAVAILABLE') return result('model_error', err.message);
        feedback.push({ attempt, code: err instanceof AtlasError ? err.code : 'MODEL_ERROR',
          message: err instanceof AtlasError ? err.message : 'Model produced an unusable decision.' });
        continue;
      }
      if (signal.aborted) return result('timeout', 'Execution deadline reached.');
      if (choice.kind === 'final') return result('completed', choice.answer);
      const signature = choice.tool + ':' + JSON.stringify(Object.keys(choice.input).sort().map(k=>[k,choice.input[k]]));
      if (seen.has(signature)) {
        feedback.push({ attempt, code: 'DUPLICATE_CALL', message: 'Identical tool call already attempted. Use the previous observation or choose a different action.' });
        continue;
      }
      seen.add(signature);
      const step = { attempt, tool: choice.tool, input: choice.input };
      const toolStarted = Date.now();
      try {
        const output = await this.registry.execute(choice.tool, choice.input, { signal, timeoutMs: this.toolTimeoutMs });
        steps.push({ ...step, ok: true, output, durationMs: Date.now() - toolStarted });
      } catch (err) {
        steps.push({ ...step, ok: false, error: {
          code: err instanceof AtlasError ? err.code : 'TOOL_ERROR',
          message: err instanceof AtlasError ? err.message : 'Tool execution failed.'
        }, durationMs: Date.now() - toolStarted });
      }
    }
    return result('step_limit', 'Step budget exhausted before a final answer was produced.');
  }
}

export function createAgent(env = process.env) {
  const provider = env.ATLAS_PROVIDER ?? 'demo';
  if (!['demo','ollama'].includes(provider)) throw new Error('ATLAS_PROVIDER must be demo or ollama');
  const model = provider === 'ollama'
    ? new OllamaModel({ url: env.OLLAMA_URL, model: env.OLLAMA_MODEL, fallback: env.OLLAMA_FALLBACK_MODEL })
    : new DemoModel();
  return new AtlasAgent({ model, maxSteps: boundedInt(env.ATLAS_MAX_STEPS, 6, 1, 12) });
}
