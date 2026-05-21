// Google Dork queries for finding BFSI senior HR speakers/attendees
// at HR events. Built dynamically from events.js so adding an event
// automatically extends coverage.
//
// Two query shapes:
//   (A) Event-page dorks — find LinkedIn posts/announcements where someone
//       says they're speaking at $event. These usually surface the speaker's
//       own profile + the session title in the snippet.
//   (B) Site-restricted dorks — search event organizer's own site for
//       speaker pages mentioning BFSI titles.

const { EVENTS } = require('./events');

const SENIOR_HR_TITLES = '("CHRO" OR "VP HR" OR "Head of HR" OR "Chief People Officer" OR "CPO" OR "Head of Talent" OR "VP Talent" OR "Head of People" OR "HR Director")';
const BFSI_HINTS = '("bank" OR "insurance" OR "fintech" OR "BFSI" OR "NBFC" OR "financial services")';
const SPEAKING_PHRASES = '("speaking at" OR "panelist at" OR "panel at" OR "joining" OR "honored to speak" OR "excited to share" OR "looking forward to" OR "see you at")';

function eventNamePhrase(event) {
  // Quote each name + alias as exact phrases, OR them together
  const names = [event.name, ...(event.aliases || [])];
  return '(' + names.map(n => `"${n}"`).join(' OR ') + ')';
}

function buildQueries() {
  const queries = [];

  for (const event of EVENTS) {
    const eventPhrase = eventNamePhrase(event);

    // (A1) LinkedIn posts where someone announces they're speaking — highest signal
    queries.push(
      `(site:linkedin.com/posts/ OR site:linkedin.com/pulse/) ${SPEAKING_PHRASES} ${eventPhrase} ${SENIOR_HR_TITLES}`
    );

    // (A2) LinkedIn profile mentions of the event — catches "Speaker @ TechHR" in headlines
    queries.push(
      `site:linkedin.com/in/ ${eventPhrase} ${SENIOR_HR_TITLES} ${BFSI_HINTS}`
    );

    // (A3) Event mention + BFSI keyword on LinkedIn — catches panels where multiple
    // BFSI leaders share the stage and one tagged the others
    queries.push(
      `(site:linkedin.com/posts/ OR site:linkedin.com/pulse/) ${eventPhrase} ${BFSI_HINTS} ${SENIOR_HR_TITLES}`
    );

    // (B) Event organizer's site — speaker/agenda pages
    if (event.site) {
      queries.push(
        `site:${event.site} ${eventPhrase} (speaker OR speakers OR agenda OR panelist) ${SENIOR_HR_TITLES}`
      );
    }
  }

  // ── Cross-event sweeps for BFSI-specific HR events I might not have catalogued ──
  // These catch one-off summits, internal BFSI HR summits, FICCI/CII HR events, etc.
  queries.push(
    `(site:linkedin.com/posts/ OR site:linkedin.com/pulse/) ${SPEAKING_PHRASES} ("HR summit" OR "HR conference" OR "HR conclave" OR "HR forum") ${SENIOR_HR_TITLES} ${BFSI_HINTS}`
  );
  queries.push(
    `(site:linkedin.com/posts/ OR site:linkedin.com/pulse/) ("CHRO summit" OR "CHRO conclave" OR "CHRO forum" OR "BFSI HR" OR "banking HR summit") ${SENIOR_HR_TITLES}`
  );
  queries.push(
    `(site:linkedin.com/posts/ OR site:linkedin.com/pulse/) ${SPEAKING_PHRASES} ("FICCI" OR "CII" OR "ASSOCHAM") (HR OR people OR talent) ${BFSI_HINTS}`
  );

  return queries;
}

module.exports = { buildQueries, SENIOR_HR_TITLES, BFSI_HINTS };
