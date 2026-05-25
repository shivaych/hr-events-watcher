/**
 * HR Events Watcher — mylynk.ai
 *
 * Finds senior HR leaders at BFSI companies who are speaking at or attending
 * Indian HR conferences (SHRM India, PeopleMatters TechHR, NHRD, ETHRWorld
 * NexTech, etc.). Same Google-Dork-via-Serper pattern as pain-signal-watcher
 * — no LinkedIn account or scraping; everything runs on public APIs.
 *
 * Per qualified lead we:
 *   1. Append a row to a Google Sheet ("Event Speakers" tab)
 *   2. Post a per-lead message to a Slack channel with a personalized opener
 */

const fs = require('fs');
const path = require('path');
const { googleSearch, parseLinkedInTitle, lookupProfileViaSerper, findLinkedInProfile } = require('./serper');
const { buildQueries } = require('./queries');
const { EVENTS } = require('./events');
const { ensureHeaders, appendToSheet } = require('./sheets');
const { qualifyLead } = require('./icp');
const { parseEventSpeakerResult, draftOutreach, nameFromPostUrl, extractSpeakerFromArticle } = require('./ai-parser');
const { fetchArticleText } = require('./article-fetcher');
const { postLeadsToSlack } = require('./slack');
require('dotenv').config();

const IS_TEST = process.argv.includes('--test');
const SEEN_FILE = path.join(__dirname, 'seen_urls.json');
const SKIP_SLACK = process.argv.includes('--no-slack');

const results = [];   // rows for the sheet
const slackLeads = [];   // qualified leads for Slack

// ─── Dedup store ─────────────────────────────────────────────────────────────

function loadSeenUrls() {
  try {
    return new Set(JSON.parse(fs.readFileSync(SEEN_FILE, 'utf8')));
  } catch {
    return new Set();
  }
}

function saveSeenUrls(seenUrls) {
  fs.writeFileSync(SEEN_FILE, JSON.stringify([...seenUrls], null, 2));
}

const seenUrls = loadSeenUrls();

// Profile lookups are reused within a run — same speaker shows up across
// multiple event queries (CHRO speaking at TechHR AND PeopleMatters BeNext).
const profileLookupCacheStore = new Map();
async function profileLookupCache(profileUrl) {
  if (profileLookupCacheStore.has(profileUrl)) return profileLookupCacheStore.get(profileUrl);
  const result = await lookupProfileViaSerper(profileUrl);
  profileLookupCacheStore.set(profileUrl, result);
  return result;
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

function delay(ms) {
  return new Promise(r => setTimeout(r, ms + Math.random() * 1000));
}

function profileUrlFromPost(postUrl) {
  const m = postUrl.match(/linkedin\.com\/posts\/([a-z0-9][a-z0-9-]+?)(?:_[a-z]|-\d{4,})/i);
  if (!m) return '';
  const slug = m[1].replace(/-\d+$/, '').replace(/-+$/, '');
  return `https://www.linkedin.com/in/${slug}`;
}

function normalizeUrl(rawUrl) {
  if (!rawUrl) return '';
  const stripped = rawUrl.split('?')[0].split('#')[0].trim();
  const match = stripped.match(/^(https?:\/\/)([^/]+)(.*)$/i);
  if (!match) return stripped;
  let [, scheme, host, path] = match;
  scheme = 'https://';
  host = host.toLowerCase();
  if (/^[a-z]{2,3}\.linkedin\.com$/.test(host) || host === 'linkedin.com') {
    host = 'www.linkedin.com';
  }
  path = path.replace(/\/+$/, '');
  return scheme + host + path;
}

// Same defensive filter as sibling project — don't treat post titles as names.
function looksLikePostTitle(s) {
  if (!s) return false;
  const t = s.trim();
  const words = t.split(/\s+/);
  if (words.length > 5) return true;
  if (/^(How|Why|What|When|Where|Who|Which|The|A|An|Is|Are|Was|Were|Building|Decoding|Understanding|Exploring|Deciphering|Introducing|Announcing|My|Our|Your|This|That|These|Stop|Hot|We|If|It|To|For|From|In|Of|On|Beyond|Inside|Cracking|Reimagining|Rethinking|Top|Best|How-to|HR|People)\b/i.test(t)) return true;
  return false;
}

const EVENT_CATALOG = EVENTS.map(e => e.name);

// ─── Process one Google Dork query ───────────────────────────────────────────

async function processQuery(query) {
  console.log(`\n🔍 Dorking: "${query.substring(0, 100)}..."`);

  // Past 3 months — event announcements often go up well before the event.
  const tbs = 'qdr:m3';

  let googleResults;
  try {
    googleResults = await googleSearch(query, 10, tbs);
  } catch (err) {
    console.error(`  ❌ Serper error: ${err.message}`);
    return;
  }

  console.log(`  📄 Google returned ${googleResults.length} results`);

  for (const result of googleResults) {
    const url = result.link || '';
    if (!url.includes('linkedin.com') && !isCatalogedSiteUrl(url)) continue;

    const cleanUrl = normalizeUrl(url);
    if (seenUrls.has(cleanUrl)) {
      console.log(`  🔁 Already seen: ${cleanUrl.substring(0, 80)}`);
      continue;
    }

    if (isCareerNewsUrl(cleanUrl)) {
      console.log(`  📋 Career-news page (appointment / people-on-the-move) — skipping`);
      seenUrls.add(cleanUrl);
      continue;
    }

    // Decide whether this is a LinkedIn /posts, /in/ profile, or event-site page
    const isLinkedInPost = cleanUrl.includes('/posts/') || cleanUrl.includes('/pulse/');
    const isLinkedInProfile = /linkedin\.com\/in\//i.test(cleanUrl);

    let profileUrl = '';
    if (isLinkedInPost) {
      profileUrl = profileUrlFromPost(cleanUrl);
      if (!profileUrl) {
        console.log(`  ⚠️  Couldn't extract author from post: ${cleanUrl.substring(0, 80)}`);
        continue;
      }
    } else if (isLinkedInProfile) {
      profileUrl = cleanUrl;
    }
    // Event-organizer site pages: no profile URL; we lean on AI extraction alone.

    const snippet = result.snippet || '';

    // ── Optional second Serper hit: enrich with the person's profile ──
    let profileLookup = null;
    if (profileUrl) {
      console.log(`  🔎 Profile lookup: ${profileUrl}`);
      profileLookup = await profileLookupCache(profileUrl);
      if (profileLookup) {
        console.log(`     ↳ ${profileLookup.title}`);
      } else {
        console.log(`     ↳ (no Google hit for this profile)`);
      }
    }

    // ── AI extraction: result + profile → structured speaker+event info ──
    const aiData = await parseEventSpeakerResult(
      result.title, snippet, cleanUrl, profileLookup, EVENT_CATALOG
    );

    if (!aiData) {
      console.log(`  ⚠️  AI returned nothing for: ${cleanUrl.substring(0, 80)}`);
      seenUrls.add(cleanUrl); // mark seen so we don't burn budget retrying
      continue;
    }

    const clean = v => (v && v !== 'null' && v !== 'undefined') ? String(v).trim() : '';
    let name = clean(aiData.name);
    let jobTitle = clean(aiData.job_title);
    let company = clean(aiData.company);
    let eventName = clean(aiData.event_name);
    let sessionTitle = clean(aiData.session_title);
    let sessionTopic = clean(aiData.session_topic);
    let speakerRole = clean(aiData.speaker_role) || 'Unknown';
    let isIndia = aiData.is_india ?? null;
    let isSpeakingSignal = aiData.is_speaking_signal === true;

    // ── Article-body fallback: snippet didn't yield a name but the URL looks
    // like a speaker article (peoplematters.in, ETHRWorld, etc.). Fetch the
    // page and re-extract from the body. Skip LinkedIn entirely (LinkedIn
    // blocks bots and our /posts/ extractor already works for those).
    const looksLikeArticleUrl = !cleanUrl.includes('linkedin.com') &&
      /\/(article|news|story|interview|feature)\//i.test(cleanUrl);
    if (!name && looksLikeArticleUrl) {
      console.log(`  📰 Snippet thin — fetching article body for re-extraction`);
      const articleText = await fetchArticleText(cleanUrl);
      if (articleText) {
        const reAi = await extractSpeakerFromArticle(articleText, cleanUrl, EVENT_CATALOG);
        if (reAi && clean(reAi.name)) {
          console.log(`     ↳ Re-extracted: ${reAi.name} (${reAi.job_title || '?'} @ ${reAi.company || '?'})`);
          name = clean(reAi.name);
          jobTitle = clean(reAi.job_title) || jobTitle;
          company = clean(reAi.company) || company;
          eventName = clean(reAi.event_name) || eventName;
          sessionTitle = clean(reAi.session_title) || sessionTitle;
          sessionTopic = clean(reAi.session_topic) || sessionTopic;
          speakerRole = clean(reAi.speaker_role) || speakerRole;
          if (reAi.is_india != null) isIndia = reAi.is_india;
          if (reAi.is_speaking_signal === true) isSpeakingSignal = true;
        } else {
          console.log(`     ↳ Article body didn't yield a clear speaker either`);
        }
      }
    }

    // ── Soft promotion: event organizer's own site interviewed a BFSI HR leader ──
    // peoplematters.in publishes interviews with their TechHR India speakers,
    // ETHRWorld interviews their NexTech panelists, etc. The article body doesn't
    // always say "speaking at" verbatim, but the venue + subject is enough signal.
    if (!isSpeakingSignal && name && company && eventName) {
      const organizerEvent = eventForOrganizerUrl(cleanUrl);
      if (organizerEvent && eventNameInCatalog(eventName)) {
        isSpeakingSignal = true;
        if (speakerRole === 'Unknown') speakerRole = 'Likely Speaker';
        console.log(`  🤝 Likely Speaker (organizer site + catalogued event: ${organizerEvent.name})`);
      }
    }

    // ── Gate 1: must be a real speaking/attending signal ──
    if (!isSpeakingSignal) {
      console.log(`  📰 Not a speaking signal: ${name || cleanUrl.substring(0, 60)}`);
      seenUrls.add(cleanUrl);
      continue;
    }

    // ── Gate 2: must reference an event ──
    if (!eventName) {
      console.log(`  📅 No event identified: ${name || cleanUrl.substring(0, 60)}`);
      seenUrls.add(cleanUrl);
      continue;
    }

    // ── Gate 3: India only ──
    if (isIndia === false) {
      console.log(`  ⏭  Not India: ${name || cleanUrl.substring(0, 60)}`);
      seenUrls.add(cleanUrl);
      continue;
    }

    // ── Non-AI fallbacks for missing name ──
    let rawHeadline = [jobTitle, company].filter(Boolean).join(' at ');
    if (!name) {
      if (isLinkedInPost) name = nameFromPostUrl(cleanUrl);
      if (profileLookup && !name) {
        const { name: pName } = parseLinkedInTitle(profileLookup.title);
        if (pName && !looksLikePostTitle(pName)) name = pName;
      }
    }
    if (name && looksLikePostTitle(name)) {
      console.log(`  📝 Name looks like post title, clearing: "${name}"`);
      name = '';
    }
    if (!rawHeadline && profileLookup) {
      const { headline: pHeadline } = parseLinkedInTitle(profileLookup.title);
      rawHeadline = pHeadline || '';
    }

    if (!name && !company) {
      console.log(`  ⚠️  Can't identify person: ${cleanUrl.substring(0, 80)}`);
      seenUrls.add(cleanUrl);
      continue;
    }

    // ── Backfill LinkedIn profile URL when source isn't LinkedIn (e.g. peoplematters.in) ──
    // We have a name from AI extraction but no LinkedIn URL because we never had one to start.
    // One extra Serper call usually finds it via name+company match.
    if (!profileUrl && name && company) {
      console.log(`  🔗 Looking up LinkedIn for ${name} @ ${company}`);
      const found = await findLinkedInProfile(name, company);
      if (found) {
        profileUrl = found.profileUrl;
        console.log(`     ↳ Found: ${profileUrl}`);
      } else {
        console.log(`     ↳ No LinkedIn match found`);
      }
    }

    // ── ICP qualification ──
    const icp = qualifyLead(jobTitle || rawHeadline, company || '');

    // Promote: ICP-titled speaker at a BFSI-specific catalogued event (e.g. the
    // PeopleMatters BFSI summit) should not be silently dropped just because the
    // brand-list check on their company string failed — the event itself is the
    // BFSI signal. Surface as Needs Review so a human can sanity-check.
    if (icp.status === 'Disqualified' && icp.titleMatched && isBfsiSpecificEvent(eventName)) {
      icp.status = 'Needs Review';
      if (icp.industry !== 'BFSI') icp.industry = 'BFSI (inferred from event)';
      icp.notes = `${icp.notes} | Promoted: ICP title at BFSI-specific event "${eventName}"`;
      console.log(`  🔼 Promoted to Needs Review: ${name} — BFSI event override (${eventName})`);
    }

    if (icp.status === 'Disqualified') {
      console.log(`  ⛔ Disqualified: ${name} — ${icp.notes}`);
      seenUrls.add(cleanUrl);
      continue;
    }

    // ── Draft outreach hook (only for Qualified — saves OpenAI cost) ──
    let outreachHook = '';
    if (icp.status === 'Qualified') {
      outreachHook = await draftOutreach({
        name,
        jobTitle: icp.role,
        company: icp.company,
        eventName,
        sessionTitle,
        sessionTopic,
        speakerRole,
      });
    }

    seenUrls.add(cleanUrl);

    const row = [
      icp.status,
      name || '',
      icp.role,
      icp.company,
      rawHeadline,
      icp.industry,
      eventName,
      sessionTitle,
      sessionTopic,
      speakerRole,
      outreachHook,
      profileUrl || '',
      (snippet || '').substring(0, 500),
      query.substring(0, 120),
      icp.notes,
      new Date().toISOString(),
      cleanUrl,
    ];

    results.push(row);
    console.log(`  ✅ ${icp.status}: ${name} — ${icp.role} @ ${icp.company} (${eventName})`);

    if (icp.status === 'Qualified') {
      slackLeads.push({
        name,
        role: icp.role,
        company: icp.company,
        event: eventName,
        sessionTitle,
        sessionTopic,
        speakerRole,
        profileUrl,
        sourceUrl: cleanUrl,
        outreachHook,
      });
    }
  }
}

// Allow event-organizer site URLs through (e.g. peoplematters.in agenda pages)
function isCatalogedSiteUrl(url) {
  const lower = url.toLowerCase();
  return EVENTS.some(e => e.site && lower.includes(e.site));
}

// Career-news pages on peoplematters.in / ETHRWorld / similar — appointment
// announcements, "people on the move", etc. These pages list event names in
// sidebars/related-content, which the AI was reading as speaking signals.
// They are NEVER speaking signals; deterministic hard skip before AI spend.
function isCareerNewsUrl(url) {
  if (!url) return false;
  return /\/(news\/appointments|appointments|people-on-the-move|career-moves|movements|news\/movement)\//i.test(url);
}

// Find the catalogued event this URL belongs to (by organizer site host).
function eventForOrganizerUrl(url) {
  const lower = url.toLowerCase();
  return EVENTS.find(e => e.site && lower.includes(e.site));
}

// Does the AI-extracted event name match any catalogued event (canonical or alias)?
function eventNameInCatalog(name) {
  if (!name) return false;
  const lower = name.toLowerCase();
  return EVENTS.some(e =>
    e.name.toLowerCase() === lower ||
    (e.aliases || []).some(a => a.toLowerCase() === lower)
  );
}

// Is this event one whose audience is exclusively BFSI (e.g. PeopleMatters BFSI
// Talent & Tech Summit)? Used to rescue ICP-titled speakers from being silently
// disqualified when our brand-list check on their company string fails.
function isBfsiSpecificEvent(name) {
  if (!name) return false;
  const lower = name.toLowerCase();
  return EVENTS.some(e =>
    e.bfsi === true && (
      e.name.toLowerCase() === lower ||
      (e.aliases || []).some(a => a.toLowerCase() === lower)
    )
  );
}

// ─── Main ─────────────────────────────────────────────────────────────────────

async function run() {
  console.log('🚀 HR Events Watcher');
  if (IS_TEST) console.log('⚠️  Test mode — first 8 queries only');
  if (SKIP_SLACK) console.log('🔕 Slack posting disabled (--no-slack)');

  const hasAI = !!process.env.OPENAI_API_KEY;
  console.log(`🤖 AI parsing: ${hasAI ? 'enabled (gpt-4o-mini)' : 'disabled — set OPENAI_API_KEY to enable'}`);
  if (!hasAI) {
    console.error('❌ This watcher requires OPENAI_API_KEY (extraction + outreach drafting). Exiting.');
    process.exit(1);
  }

  await ensureHeaders();

  const allQueries = buildQueries();
  const queries = IS_TEST ? allQueries.slice(0, 8) : allQueries;
  console.log(`📋 Running ${queries.length} of ${allQueries.length} queries`);

  for (const query of queries) {
    await processQuery(query);
    await delay(800 + Math.random() * 400);
  }

  const qualified = results.filter(r => r[0] === 'Qualified').length;
  const review = results.filter(r => r[0] === 'Needs Review').length;
  console.log(`\n📊 Results: ${qualified} Qualified | ${review} Needs Review | ${results.length} total`);

  if (results.length > 0) {
    await appendToSheet(results);
    console.log('✅ Written to Google Sheet');
  } else {
    console.log('⚠️  No new results — all matches already seen, or check SERPER_API_KEY');
  }

  if (slackLeads.length > 0 && !SKIP_SLACK) {
    console.log(`\n📣 Posting ${slackLeads.length} qualified leads to Slack...`);
    const posted = await postLeadsToSlack(slackLeads);
    console.log(`✅ Posted ${posted}/${slackLeads.length} to Slack`);
  }

  saveSeenUrls(seenUrls);
  console.log(`💾 Dedup store: ${seenUrls.size} total URLs tracked`);
}

run().catch(err => {
  console.error('💥 Fatal error:', err.message);
  process.exit(1);
});
