// The door for Vyabix's AI agents (an MCP server). See docs/agents.md.
// Agents never get a Google token, the owner's contact details, or an approval link.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { z } from 'zod';
import { FIELDS, agentsAllowed, hoursText, statusOf, suggest } from '../lib/changes.mjs';
import { openGoogle } from '../lib/check.mjs';
import { readInfo, readMetrics, searchCategories } from '../lib/google.mjs';
import { InputError, googleStatus } from '../lib/registration.mjs';
import { safeEqual } from '../lib/security.mjs';
import { db } from '../lib/store.mjs';

export const config = {
  path: '/api/agents/mcp',
  rateLimit: { windowLimit: 120, windowSize: 60, aggregateBy: ['ip', 'domain'] },
};

const refuse = (status, error) => new Response(JSON.stringify({ error }), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });
const id = z.string().max(40).describe('The id from list_businesses');
const span = z.object({ open: z.string().describe('24-hour time, like 09:00'), close: z.string().describe('24-hour time, like 18:00') });
const week = z.object(Object.fromEntries(['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'].map((d) => [d, z.array(span).max(4)])));

const changeView = (c) => ({ change_id: c.id, field: c.field, new_value: FIELDS[c.field].text(c.value), reason: c.reason, status: statusOf(c), suggested_at: c.at, ...(c.error ? { error: c.error } : {}) });

function build(store) {
  const server = new McpServer({ name: 'vyabix-google-profiles', version: '1.0.0' });

  const tool = (name, description, inputSchema, readOnly, run) => server.registerTool(name, {
    description, inputSchema, annotations: { readOnlyHint: readOnly, destructiveHint: false },
  }, async (input) => {
    console.log('agent', name, input.business_id || '');
    try {
      return { content: [{ type: 'text', text: JSON.stringify(await run(input)) }] };
    } catch (e) {
      if (!(e instanceof InputError)) console.error('agent', name, e.status || '', e.reason || '', e.message);
      const text = e instanceof InputError ? e.message : 'Google or Vyabix could not answer. Try again in a minute.';
      return { isError: true, content: [{ type: 'text', text }] };
    }
  });

  async function business(businessId) {
    const reg = await store.get(businessId);
    // The same answer for "unknown" and "not allowed", so an id can't be tested.
    if (!reg || !agentsAllowed(reg)) throw new InputError('No such business, or its owner has not allowed agents.');
    return reg;
  }
  async function google(businessId) {
    const reg = await business(businessId);
    if (googleStatus(reg, []) === 'expired') throw new InputError('Google access has ended. The owner must connect again.');
    const { access, problem } = await openGoogle(store, reg);
    if (!access) throw new InputError(`${problem}. The owner must connect again.`);
    return { reg, access, location: reg.google.location };
  }

  tool('list_businesses', 'Lists the businesses whose owners allow agents, and whether Google is connected.', {}, true, async () => (
    (await store.registrations()).filter(agentsAllowed).map((r) => ({
      business_id: r.id, name: r.businessName, area: r.area, google: googleStatus(r, []) === 'connected' ? 'connected' : 'not connected',
    }))));

  tool('get_profile', 'Reads a business\'s Google profile live: category, hours, phone, website, description, services. Use it now and don\'t store it.', { business_id: id }, true, async (i) => {
    const { access, location } = await google(i.business_id);
    const p = await readInfo(access, location);
    return {
      name: p.title, main_category: p.categories?.primaryCategory?.displayName || '',
      other_categories: (p.categories?.additionalCategories || []).map((c) => c.displayName),
      hours: p.regularHours?.periods?.length ? hoursText(p.regularHours.periods) : 'not set',
      special_hours: p.specialHours?.specialHourPeriods || [], phone: p.phoneNumbers?.primaryPhone || '', website: p.websiteUri || '',
      description: p.profile?.description || '', verified: Boolean(p.metadata?.hasVoiceOfMerchant),
      services: (p.serviceItems || []).map((s) => s.freeFormServiceItem?.label?.displayName || s.structuredServiceItem?.serviceTypeId).filter(Boolean),
    };
  });

  tool('get_metrics', 'Reads daily views, calls, direction requests and website clicks from Google, live. Google can take a few days to fill in the newest days. Don\'t store the answer.',
    { business_id: id, days: z.number().int().min(1).max(180).default(30).describe('How many days back, up to 180') }, true, async (i) => {
      const { access, location } = await google(i.business_id);
      return readMetrics(access, location, i.days);
    });

  tool('find_categories', 'Searches Google\'s category names. Use the result for a category suggestion.', { business_id: id, words: z.string().min(2).max(60) }, true, async (i) => {
    const { access } = await google(i.business_id);
    return searchCategories(access, i.words);
  });

  const suggestTool = (field, value, note) => tool(`suggest_${field}`, `Suggests a new ${FIELDS[field].label.toLowerCase()}. ${note}Google is not changed until the owner approves.`,
    { business_id: id, value, reason: z.string().min(3).max(300).describe('One sentence for the owner, in plain words') }, false, async (i) => {
      const { reg } = await google(i.business_id);
      return changeView(await suggest(store, reg.id, { field, value: i.value, reason: i.reason }));
    });
  suggestTool('hours', week, 'Give all 7 days, with an empty list for a closed day. ');
  suggestTool('category', z.object({ id: z.string(), name: z.string() }), 'Use an id and name from find_categories. ');
  suggestTool('phone', z.string().max(20), 'A 10-digit Indian mobile number. ');
  suggestTool('description', z.string().max(750), 'At most 750 characters. ');
  suggestTool('website', z.string().max(300), '');

  tool('list_changes', 'Lists recent suggestions for a business and what happened: waiting, applying, done, declined, failed, replaced or expired.', { business_id: id }, true,
    async (i) => ((await business(i.business_id)).changes || []).map(changeView));

  return server;
}

export default async function handler(req, context) {
  const key = process.env.AGENTS_KEY || '';
  if (key.length < 24) return refuse(503, 'Agent access is switched off.');
  if (!safeEqual(`Bearer ${key}`, req.headers.get('authorization') || '')) return refuse(401, 'Wrong or missing key.');
  // Stateless: every request stands alone, so there is no stream to open or session to end.
  if (req.method !== 'POST') return refuse(405, 'Use POST.');
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  await build(db(context)).connect(transport);
  return transport.handleRequest(req);
}
