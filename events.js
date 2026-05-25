// Target HR events in India. Add or remove events here; queries.js consumes this.
//
// Each entry:
//   name        — canonical event name as it appears on agendas/Linkedin
//   aliases     — alternative spellings (TechHR vs Tech HR), helps recall
//   organizer   — the host org; useful as an extra search term
//   site        — optional `site:` constraint for targeted dorks
//   season      — rough month(s) the event runs; for relative-recency searches
//
// Coverage strategy: SHRM India + PeopleMatters TechHR India are the two
// biggest CHRO-magnet events. NHRD adds public-sector + PSU bank coverage.
// ETHR World adds media-driven speaker lineups. Add IndiaHR Tech if relevant.

const EVENTS = [
  {
    name: 'SHRM India Annual Conference',
    aliases: ['SHRMI Annual Conference', 'SHRM India HR Tech', 'SHRM Annual Conference India'],
    organizer: 'SHRM India',
    site: 'shrmindia.org',
    season: 'October',
  },
  {
    name: 'PeopleMatters TechHR India',
    aliases: ['TechHR India', 'TechHR Conference', 'People Matters TechHR'],
    organizer: 'People Matters',
    site: 'peoplematters.in',
    season: 'August',
  },
  {
    name: 'PeopleMatters TalentNext',
    aliases: ['TalentNext', 'People Matters TalentNext'],
    organizer: 'People Matters',
    site: 'peoplematters.in',
    season: 'February',
  },
  {
    name: 'PeopleMatters BeNext',
    aliases: ['BeNext'],
    organizer: 'People Matters',
    site: 'peoplematters.in',
    season: 'rolling',
  },
  {
    // BFSI-specific PeopleMatters event surfaced repeatedly in the first
    // production run — direct ICP overlap, worth its own query set.
    name: 'PeopleMatters BFSI Talent & Tech Summit',
    aliases: ['BFSI Talent & Tech Summit', 'People Matters BFSI', 'PM BFSI Summit'],
    organizer: 'People Matters',
    site: 'peoplematters.in',
    season: 'rolling',
    // Event audience is exclusively BFSI HR leaders — speakers should not be
    // hard-disqualified when the brand-list check on their company string fails.
    bfsi: true,
  },
  {
    name: 'NHRDN National Conference',
    aliases: ['NHRD National Conference', 'NHRDN Annual'],
    organizer: 'NHRDN',
    site: 'nationalhrd.org',
    season: 'November',
  },
  {
    name: 'ETHRWorld NexTech HR Summit',
    aliases: ['ETHRWorld NexTech', 'ET HR World NexTech', 'NexTech HR Summit India'],
    organizer: 'ETHRWorld',
    site: 'hr.economictimes.indiatimes.com',
    season: 'February',
  },
  {
    name: 'ETHRWorld Future Forward',
    aliases: ['ETHRWorld Future Forward Summit', 'Future Forward HR Summit'],
    organizer: 'ETHRWorld',
    site: 'hr.economictimes.indiatimes.com',
    season: 'rolling',
  },
  {
    name: 'HR Tech India',
    aliases: ['HR Technology Conference India', 'HR Tech Conf India'],
    organizer: 'HR Tech India',
    site: '',
    season: 'rolling',
  },
  {
    name: 'World HRD Congress',
    aliases: ['World HRD Congress Mumbai', 'WHRD Congress'],
    organizer: 'World HRD Congress',
    site: 'worldhrdcongress.com',
    season: 'February',
  },
];

module.exports = { EVENTS };
