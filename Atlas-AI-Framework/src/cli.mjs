import { createAgent } from './agent.mjs';
const goal = process.argv.slice(2).join(' ') || 'Qualify lead L-101';
try {
  const result = await createAgent().run(goal);
  console.log(JSON.stringify(result, null, 2));
  if (result.status !== 'completed') process.exitCode = 1;
} catch (err) {
  console.error(err.message);
  process.exitCode = 1;
}
