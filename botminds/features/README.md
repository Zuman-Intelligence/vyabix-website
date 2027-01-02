# Features and roadmap (Botminds)

Copy of what was set up in Botminds project Vyabix-Trial on 31 Dec 2026, for review. Botminds holds the live version; this folder is the record.

## What it is
- **Table `Features`** (Structured, key `feature_id`): one row per Vyabix feature.
- **Page `Features and roadmap`** (`d-620e640f`): heading with the total and the short rules, four live counts, then lists for Features, Bugs, Agents and WhatsApp templates (from `Message Templates`). Rows show a status chip and a details (ⓘ) button; they don't open as documents (`page_features_and_roadmap.json`).
- Botminds `Features` is the master list for build status, hosting, version and roadmap. The trial tracker page keeps only the tests (works / problem). Each row's `tracker_steps` names the tracker steps it covers.

## Columns
| Column | Type | Meaning |
| --- | --- | --- |
| feature_id | text, key | F01, F02, ... |
| kind | choice | Feature, Agent or Bug (added 31 Dec; agent rows A01-A24, bug rows B01-B12) |
| related_feature | text | For Agent and Bug rows: the feature it belongs to |
| type | choice | Feature or Improvement, for Feature rows |
| name | text | Plain name |
| area | choice | Sign-up, Google, Chat, Posts, Reviews, Insights, Owner dashboard, Safety, Team desk, Going live |
| what_it_does | text | One line |
| status | choice | Idea, Planned, Being built, In review, Live, switch off, Live, Paused, Dropped |
| built_by | text | Who built it, who reviewed it |
| hosted_where | text | Botminds flow / agent / table, website branch or site |
| current_version | text | PR numbers, agent versions, dates |
| link | text | PR or page |
| switch | text | Module switch or setting that turns it on |
| next_version | text | The next change planned |
| waiting_on | text | Who or what it waits for |
| phase | choice | 1. First shops, 2. Any shop can join, 3. Opening up |
| target_date | date | Only when a date is set |
| tracker_steps | text | Trial tracker step ids |
| last_changed, changed_by | date, text | Last edit |
| notes | text | Internal notes (not copied here) |

## Rules for anyone changing Vyabix (people and agents, Claude and Siva's agent alike)
A short version is in the page heading in Botminds; the full rules are here.
1. Check `Features` first: is it already there or being built?
2. Discuss, then build.
3. Update the row or add one. `kind`: Feature (with `type` Feature or Improvement), Agent, or Bug (with `related_feature`). Fill status, built by, changed by, version, next version.
4. A job that failed for a shop stays in `Failures`; put the feature id in its `feature_id`.
5. Add one `Events` row for every change: step `feature_change`, `bug_fix` or `process_change`; `agent` = who made it, e.g. "Siva's agent (Siva)" or "Claude (Karthik)"; `details` = what changed and why.
6. Code goes to GitHub for review before it counts as done.

Setup is logged in `Events` as `EVT-CHANGE-FEATURES-TRACKER-20261231` (step `process_change`). Added 31 Dec: `type` column on `Features`, `feature_id` column on `Failures`.

## First fill: 41 features (31 Dec 2026)
| ID | Feature | Status | Waiting on |
| --- | --- | --- | --- |
| F01 | Sign-up and onboarding on the website | Live (test site) | Siva |
| F02 | Every sign-up step recorded in Botminds | Live | |
| F03 | Google sign-in and Vyabix as manager | Live | Google, Siva |
| F04 | Google reader | Live, switch off | Karthik |
| F05 | Profile and SEO check with suggestions | Live | Siva (PR 38) |
| F06 | Approved profile change goes on Google | Planned | |
| F07 | Products on the Google profile | Idea | Karthik |
| F08 | A new idea every morning | Live | |
| F09 | Day planner and 2-hour backup picture | In review | Siva (PR 39) |
| F10 | WhatsApp chat in Tamil, Tanglish and English | Live | |
| F11 | One message per photo | Live | |
| F12 | Faster answers and "typing…" | In review | Siva (PR 23) |
| F13 | Festival calendar | Being built (target 8 Jan 2027) | |
| F14 | Ready-made posts on some days | Idea | |
| F15 | Use photos already on the Google profile | Planned | |
| F16 | Photo becomes a finished post | Live | |
| F17 | Validator for AI-edited photos | In review | Siva (PR 37) |
| F18 | Approve, Change and Skip | Live | |
| F19 | Rules for each kind of business | Live | category list, legal check |
| F20 | Brand and policy check | Live | |
| F21 | Approved post goes on Google | Paused (Pause publishing On) | Siva |
| F22 | Video maker | In review, Botminds steps live, switch off | Siva (PR 26) |
| F23 | Agent picks photo or video, channel, music | Planned | |
| F24 | Review replies that sound like the owner | Live, switch off | PR 22 |
| F25 | Approved reply goes on Google | In review | Siva (PR 22) |
| F26 | AI insights | Live | |
| F27 | Detailed report for the owner | Planned | Karthik |
| F28 | Dedicated SEO analysis agent | Idea | |
| F29 | Owner dashboard | Live (test site) | |
| F30 | STOP and START | Live | |
| F31 | Helper agent and team email | Live | |
| F32 | Catch-up of failed jobs | Live | |
| F33 | Google data deleted after 30 days | Live, switch off | Gokul |
| F34 | Trial clock, nudges and first week plan | Live | |
| F35 | Team desk pages | Live | Gokul |
| F36 | Features and roadmap tracker | Live | |
| F37 | Shop details filled in by themselves | Planned | |
| F38 | Instagram and Facebook | Planned | Meta |
| F39 | Open to every owner on the live site | Planned | Siva, Google |
| F40 | Payment after the free trial | Idea | Karthik |
| F41 | Campaigns: ads, leads, AI calls | Idea | |
