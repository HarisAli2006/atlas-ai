import { AtlasError } from './errors.mjs';
import { ToolRegistry } from './registry.mjs';

const object = (properties, required) => ({ type: 'object', properties, required, additionalProperties: false });
const text = (maxLength = 500) => ({ type: 'string', minLength: 1, maxLength });
const leads = Object.freeze({
  'L-101': { id: 'L-101', industry: 'Retail', budget: 12000, staff: 24, urgency: 'high', useCase: 'Automate inbound enquiries' },
  'L-102': { id: 'L-102', industry: 'Hospitality', budget: 800, staff: 6, urgency: 'low', useCase: 'Explore AI options' },
  'L-103': { id: 'L-103', industry: 'Property', budget: 5000, staff: 12, urgency: 'medium', useCase: 'Automate document intake' }
});
const knowledge = [
  { id: 'kb-01', title: 'Tool routing', content: 'Atlas uses a named registry to constrain which tools an agent can call. The model returns a decision and structured arguments; the runtime validates both before dispatch.' },
  { id: 'kb-02', title: 'Lead qualification', content: 'A lead is scored using budget, company size and urgency. Deterministic business rules provide reproducible results independently of the language model.' },
  { id: 'kb-03', title: 'Local model runtime', content: 'Ollama serves language models locally over HTTP. Atlas sends the tool list, user goal and previous tool observations to the model.' },
  { id: 'kb-04', title: 'Workflow integration', content: 'n8n sends a webhook request to the Atlas API, then returns the structured answer and tool execution trace to the caller.' }
];

export function createRegistry({ fetchImpl = fetch } = {}) {
  return new ToolRegistry()
    .register({
      name: 'calculate', description: 'Perform one arithmetic operation on two numbers.',
      inputSchema: object({
        operation: { type: 'string', enum: ['add', 'subtract', 'multiply', 'divide'] },
        a: { type: 'number' }, b: { type: 'number' }
      }, ['operation', 'a', 'b']),
      execute: ({ operation, a, b }) => {
        if (operation === 'divide' && b === 0) throw new AtlasError('DIVIDE_BY_ZERO', 'Cannot divide by zero');
        const result = { add: () => a+b, subtract: () => a-b, multiply: () => a*b, divide: () => a/b }[operation]();
        if (!Number.isFinite(result)) throw new AtlasError('NUMERIC_OVERFLOW', 'Result is outside numeric range');
        return { result, operation, a, b };
      }
    })
    .register({
      name: 'lookup_lead', description: 'Look up a synthetic demonstration lead by ID (L-101, L-102, L-103).',
      inputSchema: object({ id: text(20) }, ['id']),
      execute: ({ id }) => {
        if (!Object.hasOwn(leads, id)) throw new AtlasError('LEAD_NOT_FOUND', 'No demo lead found', 404);
        return { ...leads[id], synthetic: true };
      }
    })
    .register({
      name: 'qualify_lead', description: 'Score a lead using fixed budget, staff count and urgency rules.',
      inputSchema: object({
        budget: { type: 'number', minimum: 0, maximum: 100000000 },
        staff: { type: 'integer', minimum: 1, maximum: 1000000 },
        urgency: { type: 'string', enum: ['low', 'medium', 'high'] }
      }, ['budget', 'staff', 'urgency']),
      execute: ({ budget, staff, urgency }) => {
        const budgetScore = budget >= 10000 ? 45 : budget >= 3000 ? 30 : 10;
        const staffScore = staff >= 20 ? 25 : staff >= 10 ? 15 : 5;
        const urgencyScore = { high: 30, medium: 20, low: 10 }[urgency];
        const score = budgetScore + staffScore + urgencyScore;
        return { score, band: score >= 75 ? 'qualified' : score >= 50 ? 'review' : 'nurture',
          breakdown: { budget: budgetScore, staff: staffScore, urgency: urgencyScore },
          note: 'Illustrative business rules, not a trained prediction model.' };
      }
    })
    .register({
      name: 'knowledge_search', description: 'Search the local Atlas documentation snippets for relevant facts.',
      inputSchema: object({ query: text(250) }, ['query']),
      execute: ({ query }) => {
        const tokens = [...new Set(query.toLowerCase().match(/[a-z0-9]{3,}/g) ?? [])];
        const ranked = knowledge.map(doc => ({ ...doc, matches: tokens.filter(t => (doc.title+' '+doc.content).toLowerCase().includes(t)).length }))
          .filter(d => d.matches > 0).sort((a,b) => b.matches-a.matches).slice(0,3);
        return { results: ranked };
      }
    })
    .register({
      name: 'web_research', description: 'Search English Wikipedia using its public API and return article titles and links. Internet required.',
      inputSchema: object({ query: text(120) }, ['query']),
      execute: async ({ query }, { signal }) => {
        const url = new URL('https://en.wikipedia.org/w/api.php');
        url.search = new URLSearchParams({ action: 'query', list: 'search', srsearch: query, srlimit: '3', format: 'json', utf8: '1' });
        const response = await fetchImpl(url, { signal, redirect: 'error', headers: { 'User-Agent': 'AtlasPortfolioDemo/2.0 (local research demonstration)' } });
        if (!response.ok) throw new AtlasError('RESEARCH_UNAVAILABLE', 'Wikipedia search is unavailable', 502);
        const data = await response.json();
        if (!Array.isArray(data.query?.search)) throw new AtlasError('RESEARCH_RESPONSE', 'Unexpected Wikipedia response', 502);
        return { results: data.query.search.slice(0,3).map(item => ({
          title: String(item.title).slice(0,300),
          snippet: String(item.snippet).replace(/<[^>]+>/g, '').slice(0,800),
          source: 'https://en.wikipedia.org/?curid=' + Number(item.pageid)
        })) };
      }
    });
}
