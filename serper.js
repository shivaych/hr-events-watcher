const axios = require('axios');
require('dotenv').config();

const SERPER_KEY = process.env.SERPER_API_KEY;

async function googleSearch(query, numResults = 10, tbs = null) {
  if (!SERPER_KEY) throw new Error('SERPER_API_KEY missing in .env');

  const body = {
    q: query,
    num: numResults,
    hl: 'en',
    gl: 'in', // India-focused results
  };
  if (tbs) body.tbs = tbs;

  const res = await axios.post(
    'https://google.serper.dev/search',
    body,
    {
      headers: {
        'X-API-KEY': SERPER_KEY,
        'Content-Type': 'application/json',
      },
    }
  );

  return res.data?.organic || [];
}

// Parse LinkedIn title: "Priya Sharma - VP HR at HDFC Bank | LinkedIn"
// → { name: "Priya Sharma", headline: "VP HR at HDFC Bank" }
function parseLinkedInTitle(title) {
  if (!title) return { name: '', headline: '' };
  const clean = title.replace(/\s*[\|\-]\s*LinkedIn\s*$/i, '').trim();
  const dashIdx = clean.indexOf(' - ');
  if (dashIdx > 0) {
    return {
      name: clean.substring(0, dashIdx).trim(),
      headline: clean.substring(dashIdx + 3).trim(),
    };
  }
  return { name: clean, headline: '' };
}

// Look up a LinkedIn profile via Google. Strategy A then C fallback.
async function lookupProfileViaSerper(profileUrl) {
  const slug = profileUrl.replace(/.*linkedin\.com\/in\//i, '').replace(/\/$/, '');
  if (!slug) return null;

  try {
    const resA = await googleSearch(`site:linkedin.com/in/${slug}`, 3);
    const hitA = resA.find(r => (r.link || '').includes(`/in/${slug}`));
    if (hitA && hitA.title) {
      return { title: hitA.title, snippet: hitA.snippet || '', link: hitA.link };
    }
  } catch (err) {
    console.error(`  ⚠️  Profile lookup A failed: ${err.message}`);
  }

  try {
    const slugAsText = slug.replace(/-\d+[a-z0-9]*$/i, '').replace(/-/g, ' ');
    const resC = await googleSearch(`${slugAsText} linkedin`, 3);
    const hitC = resC.find(r => (r.link || '').includes('linkedin.com/in/'));
    if (hitC && hitC.title) {
      return { title: hitC.title, snippet: hitC.snippet || '', link: hitC.link };
    }
  } catch (err) {
    console.error(`  ⚠️  Profile lookup C failed: ${err.message}`);
  }

  return null;
}

// Find a LinkedIn profile by name + company via Google. Used when the source
// page isn't on LinkedIn (e.g. peoplematters.in article) but we have a clean
// name+company from AI extraction. Returns { profileUrl, title, snippet } or null.
async function findLinkedInProfile(name, company) {
  if (!name) return null;
  const q = company
    ? `"${name}" "${company}" site:linkedin.com/in/`
    : `"${name}" site:linkedin.com/in/`;

  try {
    const results = await googleSearch(q, 5);
    // Take the first /in/ hit — Serper ranks by relevance and the name+company
    // pair is usually distinctive enough that the top result is correct.
    const hit = results.find(r => /linkedin\.com\/in\//i.test(r.link || ''));
    if (!hit) return null;
    const url = hit.link.split('?')[0].replace(/\/$/, '');
    return { profileUrl: url, title: hit.title || '', snippet: hit.snippet || '' };
  } catch (err) {
    console.error(`  ⚠️  LinkedIn profile search failed: ${err.message}`);
    return null;
  }
}

module.exports = { googleSearch, parseLinkedInTitle, lookupProfileViaSerper, findLinkedInProfile };
