const OpenAI = require('openai');
require('dotenv').config();

let _client = null;

function getClient() {
  if (!_client) {
    if (!process.env.OPENAI_API_KEY) return null;
    _client = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
  }
  return _client;
}

function nameFromPostUrl(url) {
  const m = url.match(/\/posts\/([a-z][a-z0-9-]+?)(?:_[a-z]|-\d{4,})/i);
  if (!m) return '';
  const slug = m[1].replace(/-\d+$/, '').replace(/-/g, ' ');
  if (slug.split(' ').length < 2) return '';
  return slug.replace(/\b\w/g, c => c.toUpperCase());
}

/**
 * Extract speaker + event session details from a search result.
 *
 * @param {string} title      - search result title
 * @param {string} snippet    - search result snippet
 * @param {string} url        - result URL (post / profile / event page)
 * @param {object} [profile]  - optional Serper profile lookup { title, snippet, link }
 * @param {string[]} eventCatalog - list of canonical event names we care about
 * @returns {object|null}     - { name, job_title, company, is_india, is_bfsi,
 *                                event_name, session_title, session_topic,
 *                                speaker_role, is_speaking_signal }
 */
async function parseEventSpeakerResult(title, snippet, url, profile, eventCatalog) {
  const client = getClient();
  if (!client) return null;

  const profileBlock = profile
    ? `\n\nProfile lookup (Google's cached view of the author's LinkedIn profile — TRUST THIS for job_title and company):
  Profile URL:     ${profile.link || '(unknown)'}
  Profile title:   ${profile.title || '(none)'}
  Profile snippet: ${(profile.snippet || '').substring(0, 300)}`
    : '\n\n(No profile lookup data available — extract from the result alone.)';

  const eventList = eventCatalog.map(e => `  - ${e}`).join('\n');

  const prompt = `You are analyzing a search result (and optional LinkedIn profile lookup) to identify a SENIOR HR LEADER who is SPEAKING AT or ATTENDING a specific HR conference. Extract structured info.

Result URL:    ${url}
Result title:  ${title}
Result snippet: ${(snippet || '').substring(0, 500)}
${profileBlock}

Catalogued events we care about (use the canonical name in event_name if you find a match):
${eventList}

Return JSON with these fields:
- "name": REAL FULL NAME of the SUBJECT/SPEAKER — the senior HR leader the post/article is about, NOT analysts, commentators, framework-authors, podcast hosts, or thought-leaders whose work happens to be cited or referenced.

  CRITICAL — three hard rules:
  (1) If the URL slug describes the subject by ROLE+COMPANY (e.g. "piramal-finance-chro-on-hiring-shift", "hdfc-bank-cpo-on-attrition") and the snippet does NOT explicitly name that role-holder — return null. Do NOT invent or assume. Do NOT assign a name that appears in the snippet to that role unless the snippet directly says "X, CHRO of <Company>" or equivalent.
  (2) Names appearing in POSSESSIVE form ("Holger Mueller's playbook", "Josh Bersin's framework") are being CITED, not speaking. Never use such a name as the speaker — return null instead.
  (3) Names appearing as quote attribution in third-person articles ("said Priya Sharma, CHRO at HDFC Bank") ARE valid speakers — return them.

  Worked example for rule (1):
    URL:     ".../every-role-now-works-alongside-ai-piramal-finance-chro-on-hiring-shift-..."
    Snippet: "Holger Mueller's HR Playbook: Infinite computing, AI, and the rise of the Chief People Officer ... People Matters TechHR India 2026."
    Correct: name=null. (URL says subject is "Piramal Finance CHRO" but snippet only cites Holger Mueller in possessive form — his playbook is being referenced, he is NOT the CHRO. The CHRO's name isn't in the snippet, so we don't know it.)

  Other rejections:
  - Names that look like sentences/topics ("Decoding Culture Fit", "The Future of HR", anything starting with a verb/article or >5 words) → null.
  - Company/newsletter handles → null.

  Only return a string if it's clearly a human name AND clearly identified as the speaker/subject in the text.
- "job_title": current job title (e.g. "CHRO", "Head of HR", "VP Talent"). Prefer the profile lookup. null if unknown.
- "company": current EMPLOYER — a real ORGANIZATION NAME. Prefer profile lookup. REJECT taglines like "HR Leader", "People Strategist", "ex-HDFC", "Coach" — return null instead. Max 40 chars. Real examples: "HDFC Bank", "Razorpay", "Bajaj Allianz".
- "is_india": true/false/null. true if person/company is India-based. false for clear non-India signals (UK, US, Singapore, etc). null if ambiguous.
- "is_bfsi": true ONLY if the person's OWN employer is a bank/insurance/NBFC/fintech/asset-manager/broker. Not just because the event mentions BFSI.
- "event_name": the event they are speaking at / attending. Use the canonical name from the catalog above if you find a match (exact spelling). If they reference an HR event NOT in the catalog, use the name as given. null if no event is referenced.
- "session_title": title of their talk/panel if mentioned (e.g. "The Future of L&D in Indian Banking"). null if not stated.
- "session_topic": 1-line topic summary if no exact title is given, otherwise null. Examples: "AI in talent acquisition", "Culture transformation post-merger".
- "speaker_role": one of "Speaker" | "Panelist" | "Keynote" | "Attendee" | "Unknown". Infer from phrases like "speaking at" (Speaker), "joining the panel" (Panelist), "keynote" (Keynote), "looking forward to attending" (Attendee).
- "is_speaking_signal": true/false. CRITICAL FIELD.
  - true: the result clearly indicates this person is SPEAKING, on a PANEL, or ATTENDING a specific HR event. Examples: "Excited to speak at TechHR 2026", "Joining the CHRO panel at SHRM India", "See you at PeopleMatters".
  - false: result mentions an event in passing, is a generic recap article, an event organizer's post (not a speaker), a job ad, an unrelated post about HR topics, a "thoughts after attending" post that doesn't tie a specific person to upcoming speaking, or a post where the author is just commenting on the event without being a speaker/attendee themselves.
  - HARD RULES for false:
    (a) URL path contains "/appointments/", "/people-on-the-move/", "/career-moves/", or "/movements/" — these are HR career-news pages on peoplematters.in / ETHRWorld / similar. NEVER speaking signals regardless of snippet. Return false.
    (b) Snippet contains "appointed", "joins as", "named as the new", "takes over as", "elevated to", "steps down", or similar role-transition language — these are career-move announcements. Even when an event name appears later in the snippet, it's almost certainly a related-content sidebar link on the page, NOT a claim that the subject is at the event. Return false.
    (c) Event names appearing in the snippet WITHOUT an explicit speaking/attending verb-phrase tied to the subject ("speaking at", "joining the panel at", "looking forward to", "attending", "see you at") are decorative — likely sidebar / related-content listings. Return false.
  - The test: would mylynk.ai have a clear personalization hook ("Saw you're speaking at <event> on <topic>") from this? Only true if yes.

  Worked example (appointment article — RECENT FALSE POSITIVE):
    URL:     ".../news/appointments/ageas-federal-life-insurance-appoints-yash-sinha-as-chro-49826"
    Snippet: "Ageas Federal Life Insurance appoints Yash Sinha as CHRO. Ria Duneja• Join ... People Matters TechHR India 2026. People Matters BFSI Talent & Tech Summit ..."
    Correct: is_speaking_signal=false. URL path is /appointments/ → hard rule (a). Snippet leads with "appoints" → hard rule (b). The TechHR / BFSI Summit names that follow are clearly a related-content list on the page, not a claim of attendance.

Critical: company must be a real org NAME, not a description. event_name must reference a real conference, not a generic phrase.`;

  try {
    const resp = await client.chat.completions.create({
      model: 'gpt-4o-mini',
      messages: [{ role: 'user', content: prompt }],
      response_format: { type: 'json_object' },
      temperature: 0,
      max_tokens: 400,
    });
    return JSON.parse(resp.choices[0].message.content);
  } catch (err) {
    console.error(`  ⚠️  AI parse error: ${err.message}`);
    return null;
  }
}

/**
 * Draft a 2-3 sentence personalized outreach opener.
 * Tone: warm, specific, human. References the talk/topic. No buzzwords.
 */
async function draftOutreach({ name, jobTitle, company, eventName, sessionTitle, sessionTopic, speakerRole }) {
  const client = getClient();
  if (!client) return '';

  const isLikely = speakerRole === 'Likely Speaker';

  const sessionRef = sessionTitle
    ? `talk titled "${sessionTitle}"`
    : sessionTopic
      ? `session on ${sessionTopic}`
      : `${(speakerRole || 'session').toLowerCase()} at ${eventName}`;

  const speakerContext = isLikely
    ? `Likely participating at: ${eventName} (the event organizer's site published an interview/article featuring them — uncertain if confirmed speaker)`
    : `Speaking at: ${eventName} — ${sessionRef}`;

  const openingGuidance = isLikely
    ? `- Open by referencing their recent interview/piece on the organizer's site (don't claim they ARE speaking — say something like "saw your recent piece on..." or "noticed your interview about...").`
    : `- Open with a specific reference to their ${sessionTitle ? 'session title' : 'session topic'} — show you actually noticed.`;

  const prompt = `Write a 2-3 sentence cold outreach opener from a Mylynk team member to a senior HR leader.

About Mylynk: HR tech / talent platform for Indian BFSI companies. Helps HR teams modernize hiring, L&D, and people analytics.

The recipient:
  Name: ${name}
  Role: ${jobTitle} at ${company}
  ${speakerContext}
  Format: ${speakerRole || 'Speaker'}

Write the opener. Rules:
${openingGuidance}
- Tie it briefly to something Mylynk does that's relevant.
- 2-3 sentences MAX, conversational, no buzzwords ("synergy", "leverage", "ecosystem", "thought leader", "rockstar").
- No greeting line ("Hi X,") — just the body. No sign-off.
- Sound like a human peer, not a sales pitch.
- Don't claim Mylynk does things we don't know it does — keep the pitch generic ("we work with HR teams in BFSI on hiring/L&D").

Return only the opener text, nothing else.`;

  try {
    const resp = await client.chat.completions.create({
      model: 'gpt-4o-mini',
      messages: [{ role: 'user', content: prompt }],
      temperature: 0.4,
      max_tokens: 200,
    });
    return resp.choices[0].message.content.trim();
  } catch (err) {
    console.error(`  ⚠️  Outreach draft error: ${err.message}`);
    return '';
  }
}

/**
 * Re-extract speaker info from the FULL article body. Used as a fallback when
 * parseEventSpeakerResult returned name=null because the search snippet was
 * too thin (e.g. the snippet only cited an analyst, but the article body has
 * the actual interviewee's name).
 *
 * Returns the same shape as parseEventSpeakerResult but only the speaker fields
 * we trust from a fresh extraction. The caller merges with prior result.
 */
async function extractSpeakerFromArticle(articleText, url, eventCatalog) {
  const client = getClient();
  if (!client || !articleText) return null;

  const eventList = eventCatalog.map(e => `  - ${e}`).join('\n');

  const prompt = `You are reading the BODY of an article (peoplematters.in, ETHRWorld, or similar HR media). Find the senior HR LEADER who is the SUBJECT/INTERVIEWEE — the one being featured, quoted at length, or profiled. NOT the journalist who wrote the article, NOT analysts/commenters cited in passing.

Article URL:  ${url}
Article body (truncated):
"""
${articleText.substring(0, 3200)}
"""

Catalogued events we care about (use the canonical name in event_name if you find a match):
${eventList}

Return JSON:
- "name": REAL FULL NAME of the featured HR leader. Look for patterns like "<Name>, CHRO at <Company>", "according to <Name>", "<Name>, Chief People Officer of <Company> says...", or a byline-style intro that identifies the interviewee. If the article author/journalist is named (e.g. "Samriddhi Srivastava •") that is NOT the speaker — skip them. Return null if you cannot confidently identify a single featured HR leader.
- "job_title": their job title (e.g. "CHRO", "Chief Human Resources Officer", "Head of HR").
- "company": their EMPLOYER — a real organization name (e.g. "Piramal Finance", "HDFC Bank"). null if unclear.
- "is_india": true/false/null. true if person/company is India-based.
- "is_bfsi": true if the employer is a bank/insurance/NBFC/fintech/AMC/broker.
- "event_name": canonical event name from catalog if referenced in the article, else the event name as written, else null.
- "session_title": title of their talk if mentioned, else null.
- "session_topic": 1-line topic summary if no title, else null.
- "speaker_role": "Speaker" | "Panelist" | "Keynote" | "Attendee" | "Unknown".
- "is_speaking_signal": true ONLY if the article ties this person to a SPECIFIC upcoming/recent HR event as speaker/panelist/keynote/attendee. false if the article is an interview/profile that doesn't mention them at a conference.

Critical: be CONSERVATIVE. Return null fields when uncertain. Better empty than wrong.`;

  try {
    const resp = await client.chat.completions.create({
      model: 'gpt-4o-mini',
      messages: [{ role: 'user', content: prompt }],
      response_format: { type: 'json_object' },
      temperature: 0,
      max_tokens: 400,
    });
    return JSON.parse(resp.choices[0].message.content);
  } catch (err) {
    console.error(`  ⚠️  Article re-extract error: ${err.message}`);
    return null;
  }
}

module.exports = { parseEventSpeakerResult, draftOutreach, nameFromPostUrl, extractSpeakerFromArticle };
