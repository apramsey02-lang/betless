import db from './db.js';
import { settleGame } from './settlement.js';

const PROVIDER = process.env.SCORES_PROVIDER || 'mock'; // mock | sportsdataio
const INTERVAL_MS = Number(process.env.SCORES_POLL_MS || 60000);

function randomInt(min,max){ return Math.floor(Math.random()*(max-min+1))+min; }
function pickLikelyScores(league){ return league==='NBA' ? {home:randomInt(95,130),away:randomInt(90,125)} : {home:randomInt(10,38),away:randomInt(10,38)}; }

function mockSettle() {
  const now = Date.now();
  const rows = db.prepare('SELECT * FROM games WHERE status="scheduled"').all();
  for (const g of rows) {
    const start = new Date(g.start_time).getTime();
    if (now - start > 2*3600000) { // 2 hours after start
      const { home, away } = pickLikelyScores(g.league);
      console.log(`[worker] Settling ${g.league} ${g.away_team}@${g.home_team} with ${home}-${away}`);
      settleGame(g.id, home, away, 'final');
    }
  }
}

// Optional: SportsDataIO
async function fetchAndSettleFromSportsDataIO() {
  const key = process.env.SPORTS_DATA_IO_KEY;
  if (!key) {
    console.log('[worker] SPORTS_DATA_IO_KEY missing; falling back to mock.');
    return mockSettle();
  }

  async function fetchLeague(league) {
    const sub = league === 'NBA' ? 'nba' : 'nfl';
    const dt = new Date();
    const monthNames = ['JAN','FEB','MAR','APR','MAY','JUN','JUL','AUG','SEP','OCT','NOV','DEC'];
    const dstr = `${dt.getUTCFullYear()}-${monthNames[dt.getUTCMonth()]}-${String(dt.getUTCDate()).padStart(2,'0')}`;
    const url = `https://api.sportsdata.io/v3/${sub}/scores/json/GamesByDate/${dstr}`;
    try {
      const resp = await fetch(url, { headers: { 'Ocp-Apim-Subscription-Key': key }});
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const games = await resp.json();
      for (const g of games) {
        const status = (g.Status || g.StatusShort) || '';
        if (!String(status).toLowerCase().includes('final')) continue;
        const home = g.HomeTeam;
        const away = g.AwayTeam;
        const homeScore = g.HomeTeamScore ?? g.HomeScore ?? g.HomePoints ?? 0;
        const awayScore = g.AwayTeamScore ?? g.AwayScore ?? g.AwayPoints ?? 0;
        const when = (g.DateTime || g.Day || new Date().toISOString());
        const rows = db.prepare('SELECT * FROM games WHERE league=? AND home_team=? AND away_team=? AND date(start_time)=date(?)').all(league, home, away, when);
        for (const row of rows) {
          try { settleGame(row.id, homeScore, awayScore, 'final'); console.log(`[worker][${league}] Settled ${away}@${home} -> ${homeScore}-${awayScore}`); }
          catch(e){ console.error('[worker] settle error', e); }
        }
      }
    } catch(e){ console.error(`[worker] SportsDataIO fetch error for ${league}:`, e); }
  }

  await fetchLeague('NBA'); await fetchLeague('NFL');
}

async function tick(){
  try {
    if (PROVIDER==='sportsdataio') await fetchAndSettleFromSportsDataIO();
    else mockSettle();
  } catch(e){ console.error('[worker] error', e); }
  finally { setTimeout(tick, INTERVAL_MS); }
}
console.log('[worker] starting score sync worker with provider:', PROVIDER);
tick();
