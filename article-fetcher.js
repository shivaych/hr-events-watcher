const axios = require('axios');

// Used as a fallback when a Google search snippet doesn't contain the speaker's
// name but the URL clearly points to a speaker article (peoplematters.in,
// ETHRWorld, etc.). We fetch the page, strip HTML, return ~3500 chars of body
// text for AI re-extraction.

const MAX_TEXT_LEN = 3500; // enough for headline + first ~5 paragraphs

// A real browser UA — peoplematters/ETHRWorld serve different markup to bots.
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

function stripHtml(html) {
  // Drop everything inside <script>, <style>, <noscript>, <nav>, <footer>, <header>
  // so we don't keep boilerplate words in the budget.
  let text = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<nav[\s\S]*?<\/nav>/gi, ' ')
    .replace(/<footer[\s\S]*?<\/footer>/gi, ' ')
    .replace(/<header[\s\S]*?<\/header>/gi, ' ')
    .replace(/<svg[\s\S]*?<\/svg>/gi, ' ');

  // Common decode for the few entities that matter in HR articles
  text = text
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&ldquo;|&rdquo;/g, '"')
    .replace(/&lsquo;|&rsquo;/g, "'");

  // Drop all remaining tags
  text = text.replace(/<[^>]+>/g, ' ');
  // Collapse whitespace
  text = text.replace(/\s+/g, ' ').trim();
  return text;
}

async function fetchArticleText(url) {
  try {
    const res = await axios.get(url, {
      timeout: 10000,
      headers: { 'User-Agent': UA, 'Accept': 'text/html,application/xhtml+xml' },
      maxRedirects: 3,
      validateStatus: s => s >= 200 && s < 400,
    });
    if (typeof res.data !== 'string') return '';
    const text = stripHtml(res.data);
    return text.substring(0, MAX_TEXT_LEN);
  } catch (err) {
    console.error(`  ⚠️  Article fetch failed (${err.code || err.message}): ${url.substring(0, 80)}`);
    return '';
  }
}

module.exports = { fetchArticleText };
