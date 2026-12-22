# Agent access to Google profiles

An MCP server that lets Vyabix's AI agents (built in Botminds) read a registered business's Google profile and suggest changes. Agents never receive a Google token, the owner's name, phone or Gmail, or an approval link.

## Read this before switching it on

Google's [Business Profile API policies](https://developers.google.com/my-business/content/policies) (read 22 Dec 2026) say:

- **No access for other companies.** "You cannot provide indirect access to your Business Profile project." Our own automated use is allowed. So this door is for agents that Vyabix runs itself, in its own Botminds workspace. If another company runs them, don't switch it on without Google's written answer.
- **Owner's consent for edits.** Listing edits need the user's "prior specific and express consent". Every change here waits for the owner.
- **48-hour notice.** Tell the owner about each change within 48 hours after it is made, separately from Google's own notices.
- **Storage.** At most 30 days, and not aggregated. Botminds should use answers straight away and not keep them, including in its run logs.
- **Leaving.** An owner who leaves must be disconnected within 7 business days.

## Switching it on

1. Add a consent with the key `agents` to `CONSENTS` in `netlify/lib/registration.mjs`, naming Botminds, and change the version. **Until an owner has accepted it, agents cannot see that business.** The privacy policy must say the same.
2. In Netlify, set `AGENTS_KEY` to random text of 24 characters or more, marked secret, and redeploy. Use a different value for staging.
3. In Botminds: Studio, Agents, Agent Toolkit, MCP Servers, Add MCP Server.
   - Transport: HTTP + SSE
   - Server URL: `https://vyabix.ai/api/agents/mcp`
   - Auth Type: Bearer Token, with the `AGENTS_KEY` value
   - Press Test Connection. It should report 10 tools.
4. Load Tools, tick only what that agent needs, Save filter, and attach the server under the agent's Capabilities.

To shut the door, remove `AGENTS_KEY` and redeploy. Owners stay connected to Vyabix.

This server speaks MCP's Streamable HTTP and answers in JSON. It does not offer the older separate SSE stream. Whether Botminds' "HTTP + SSE" option accepts that is not tested yet.

## Tools

| Tool | What it does |
|---|---|
| `list_businesses` | Businesses whose owners allow agents, with their ids |
| `get_profile` | Category, hours, phone, website, description, services. Live. |
| `get_metrics` | Daily views, calls, direction requests, website clicks, up to 180 days. Live. |
| `find_categories` | Searches Google's category names |
| `suggest_hours`, `suggest_category`, `suggest_phone`, `suggest_description`, `suggest_website` | Saves a suggestion for the owner |
| `list_changes` | What happened to recent suggestions |

## How a change is made

1. The agent suggests it with a reason. Nothing changes on Google.
2. It appears on `/register/team/` under the business. The team copies the approval link and sends it to the owner. The link works for 7 days.
3. The owner sees the present and the new value and taps Approve or Don't change it.
4. Vyabix sends an approved change to Google and records the result.

The agent doesn't get the link, because whoever has it can approve. Once Vyabix can send WhatsApp messages itself, step 2 can be automatic.

## Not built

Reading reviews (needs the Reviews API), replying to reviews, posts and photos (need the v4 API), special holiday hours, and the message to the owner after a change beyond the page they see on approving.
