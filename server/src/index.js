import express from 'express';
import cors from 'cors';
import db from './db.js';
import { nid, nowIso, isoDate, minutesBefore } from './utils.js';
import { settleGame } from './settlement.js';

const app = express();
app.use(cors());
app.use(express.json());

// Static admin UI
app.use('/admin', express.static(new URL('../public', import.meta.url).pathname));
app.use('/legal', express.static(new URL('../public/legal', import.meta.url).pathname));
app.use('/.well-known', express.static(new URL('../public/.well-known', import.meta.url).pathname));

const PORT = process.env.PORT || 4000;
const DAILY_FREE_CREDIT = 1;
const AD_CAP = Number(process.env.AD_DAILY_CAP || 3);

// --- Auth ---
app.post('/auth/signup', (req, res) => {
  const { email, display_name, age_confirmed } = req.body || {};
  if (!email || !display_name) return res.status(400).json({error:'email and display_name required'});
  const id = nid();
  try {
    db.prepare('INSERT INTO users (id,email,display_name,age_verified,created_at) VALUES (?,?,?,?,?)')
      .run(id, email.toLowerCase(), display_name, age_confirmed?1:0, nowIso());
    db.prepare('INSERT INTO wallets (user_id) VALUES (?)').run(id);
  } catch (e) {
    if (String(e).includes('UNIQUE')) {
      const user = db.prepare('SELECT * FROM users WHERE email=?').get(email.toLowerCase());
      return res.json({ user_id: user.id, display_name: user.display_name });
    }
    return res.status(500).json({error:'signup failed', detail:String(e)});
  }
  res.json({ user_id: id, display_name });
});

// Auth middleware (demo)
app.use((req, res, next) => {
  if (req.path.startsWith('/auth/') || req.path.startsWith('/health') || req.path.startsWith('/admin/seed')) return next();
  const uid = req.header('x-user-id');
  if (!uid) return res.status(401).json({error: 'Missing x-user-id header'});
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(uid);
  if (!user) return res.status(401).json({error: 'Invalid user'});
  req.user = user;
  next();
});

app.get('/health', (req, res)=> res.json({ok:true}));

// Wallet & Me
app.get('/wallet', (req, res) => {
  const w = db.prepare('SELECT * FROM wallets WHERE user_id=?').get(req.user.id);
  res.json(w);
});
app.get('/me', (req, res) => res.json({ id: req.user.id, email: req.user.email, display_name: req.user.display_name }));

// Daily claim
app.post('/daily/claim', (req, res) => {
  const uid = req.user.id;
  const today = isoDate();
  const exists = db.prepare('SELECT 1 FROM daily_claims WHERE user_id=? AND date=?').get(uid, today);
  if (exists) return res.json({ claimed: false, message: 'Already claimed today' });
  const tx = db.transaction(()=>{
    db.prepare('INSERT INTO daily_claims (user_id,date,claimed_at) VALUES (?,?,?)').run(uid, today, nowIso());
    db.prepare('UPDATE wallets SET pick_credits = pick_credits + ? WHERE user_id=?').run(DAILY_FREE_CREDIT, uid);
  });
  tx();
  const wallet = db.prepare('SELECT * FROM wallets WHERE user_id=?').get(uid);
  res.json({ claimed: true, pick_credits: wallet.pick_credits });
});

// Games
app.get('/games', (req, res) => {
  const { league, date } = req.query;
  const rows = db.prepare(`
    SELECT * FROM games
    WHERE (? IS NULL OR league = ?)
      AND (? IS NULL OR date(start_time)=?)
    ORDER BY start_time ASC
  `).all(league||null, league||null, date||null, date||null);
  res.json(rows);
});
app.get('/games/:id', (req, res) => {
  const game = db.prepare('SELECT * FROM games WHERE id=?').get(req.params.id);
  if (!game) return res.status(404).json({error:'Not found'});
  const lines = db.prepare('SELECT * FROM lines WHERE game_id=?').all(game.id);
  res.json({ ...game, lines });
});

// Bets
app.post('/bets', (req, res) => {
  const { game_id, market, selection, stake_coins } = req.body || {};
  if (!game_id || !market || !selection || !stake_coins) return res.status(400).json({error:'missing fields'});
  const game = db.prepare('SELECT * FROM games WHERE id=?').get(game_id);
  if (!game) return res.status(400).json({error:'Invalid game'});
  if (new Date(minutesBefore(game.start_time)).getTime() <= Date.now()) return res.status(400).json({error:'Bets closed'});
  const line = db.prepare('SELECT * FROM lines WHERE game_id=? AND market=?').get(game_id, market);
  if (!line) return res.status(400).json({error:'No line'});
  let multiplier;
  if (market==='moneyline' || market==='spread') multiplier = selection==='home' ? line.multiplier_home : line.multiplier_away;
  else if (market==='total') multiplier = selection==='over' ? line.multiplier_home : line.multiplier_away;
  else return res.status(400).json({error:'Invalid market'});
  const uid = req.user.id;
  const wallet = db.prepare('SELECT * FROM wallets WHERE user_id=?').get(uid);
  if (wallet.pick_credits <= 0) return res.status(400).json({error:'No pick credits. Claim daily or watch ads.'});
  if (wallet.coins_balance < stake_coins) return res.status(400).json({error:'Insufficient coins'});
  const id = nid();
  const potential_payout = Math.floor(stake_coins * multiplier);
  const tx = db.transaction(()=>{
    db.prepare('INSERT INTO bets (id,user_id,game_id,market,selection,stake_coins,multiplier,potential_payout,status,lock_time,placed_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
      .run(id, uid, game_id, market, selection, stake_coins, multiplier, potential_payout, 'pending', minutesBefore(game.start_time), nowIso());
    db.prepare('UPDATE wallets SET coins_balance = coins_balance - ?, lifetime_spent = lifetime_spent + ?, pick_credits = pick_credits - 1 WHERE user_id=?')
      .run(stake_coins, stake_coins, uid);
  });
  tx();
  res.json({ bet_id: id, potential_payout });
});
app.get('/bets', (req, res) => {
  const { status, league, since } = req.query;
  let q = `SELECT b.*, g.league, g.home_team, g.away_team, g.start_time
           FROM bets b JOIN games g ON g.id=b.game_id
           WHERE b.user_id=?`;
  const params = [req.user.id];
  if (status && status!=='all') { q += ' AND b.status=?'; params.push(status); }
  if (league) { q += ' AND g.league=?'; params.push(league); }
  if (since) { q += ' AND b.placed_at >= ?'; params.push(since); }
  q += ' ORDER BY b.placed_at DESC LIMIT 200';
  res.json(db.prepare(q).all(...params));
});

// Leaderboards
app.get('/leaderboards', (req, res) => {
  const { period='daily' } = req.query;
  const today = isoDate();
  let start, end;
  if (period === 'daily') {
    start = today + 'T00:00:00.000Z'; end = today + 'T23:59:59.999Z';
  } else if (period === 'weekly') {
    const now = new Date(); const day = now.getUTCDay(); const diff = (day + 6) % 7;
    const monday = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - diff));
    const sundayEnd = new Date(monday.getTime()+6*86400000+86399999);
    start = monday.toISOString(); end = sundayEnd.toISOString();
  } else {
    const y = new Date().getUTCFullYear();
    start = new Date(Date.UTC(y,0,1)).toISOString(); end = new Date(Date.UTC(y,11,31,23,59,59,999)).toISOString();
  }
  const rows = db.prepare(`
    SELECT u.display_name, b.user_id,
           SUM(CASE WHEN b.status='win' THEN b.potential_payout - b.stake_coins
                    WHEN b.status IN ('push','void') THEN 0
                    WHEN b.status='loss' THEN -b.stake_coins ELSE 0 END) as score
    FROM bets b JOIN users u ON u.id=b.user_id
    WHERE b.placed_at BETWEEN ? AND ? AND b.status IN ('win','loss','push','void')
    GROUP BY b.user_id ORDER BY score DESC LIMIT 100
  `).all(start, end);
  rows.forEach((r,i)=>r.rank=i+1);
  res.json(rows);
});

// Pools
app.post('/pools', (req, res) => {
  const { name, league, entry_coins=100, cap=10, starts_at, ends_at } = req.body || {};
  if (!name || !league || !starts_at || !ends_at) return res.status(400).json({error:'missing fields'});
  const id = nid();
  db.prepare('INSERT INTO pools (id,owner_id,name,league,entry_coins,cap,starts_at,ends_at,prize_structure_json,rake_bps) VALUES (?,?,?,?,?,?,?,?,?,?)')
    .run(id, req.user.id, name, league, entry_coins, cap, starts_at, ends_at, JSON.stringify({type:'winner_takes_all'}), 0);
  res.json({ pool_id: id });
});
app.get('/pools', (req, res) => {
  const { league, mine } = req.query;
  let q = `SELECT p.*, (SELECT COUNT(*) FROM pool_entries e WHERE e.pool_id=p.id) as entrants FROM pools p WHERE 1=1`;
  const params = [];
  if (league) { q += ' AND p.league=?'; params.push(league); }
  if (mine==='1') { q += ' AND (p.owner_id=? OR EXISTS(SELECT 1 FROM pool_entries e WHERE e.pool_id=p.id AND e.user_id=?))'; params.push(req.user.id, req.user.id); }
  q += ' ORDER BY p.starts_at ASC';
  res.json(db.prepare(q).all(...params));
});
app.get('/pools/:id', (req, res) => {
  const p = db.prepare('SELECT * FROM pools WHERE id=?').get(req.params.id);
  if (!p) return res.status(404).json({error:'Pool not found'});
  const entries = db.prepare(`SELECT e.*, u.display_name, b.market, b.selection, b.status, b.potential_payout
                              FROM pool_entries e
                              JOIN users u ON u.id=e.user_id
                              JOIN bets b ON b.id=e.bet_id
                              WHERE e.pool_id=?`).all(p.id);
  res.json({ ...p, entries });
});
app.post('/pools/:id/join', (req, res) => {
  const { bet_id } = req.body || {};
  const pool = db.prepare('SELECT * FROM pools WHERE id=?').get(req.params.id);
  if (!pool) return res.status(404).json({error:'Pool not found'});
  const wallet = db.prepare('SELECT * FROM wallets WHERE user_id=?').get(req.user.id);
  if (wallet.coins_balance < pool.entry_coins) return res.status(400).json({error:'Insufficient coins for entry'});
  const count = db.prepare('SELECT COUNT(*) as c FROM pool_entries WHERE pool_id=?').get(pool.id).c;
  if (count >= pool.cap) return res.status(400).json({error:'Pool is full'});
  const tx = db.transaction(()=>{
    db.prepare('INSERT INTO pool_entries (pool_id,user_id,bet_id) VALUES (?,?,?)').run(pool.id, req.user.id, bet_id);
    db.prepare('UPDATE wallets SET coins_balance = coins_balance - ?, lifetime_spent = lifetime_spent + ? WHERE user_id=?')
      .run(pool.entry_coins, pool.entry_coins, req.user.id);
  });
  tx();
  res.json({ joined:true });
});
app.post('/pools/:id/close', (req, res) => {
  const pool = db.prepare('SELECT * FROM pools WHERE id=?').get(req.params.id);
  if (!pool) return res.status(404).json({error:'Pool not found'});
  if (pool.owner_id !== req.user.id) return res.status(403).json({error:'Only owner can close'});
  const entries = db.prepare('SELECT * FROM pool_entries WHERE pool_id=?').all(pool.id);
  if (entries.length===0) return res.json({ closed:true, winners:[] });
  const joined = entries.map(e => ({ e, b: db.prepare('SELECT * FROM bets WHERE id=?').get(e.bet_id) }));
  const winners = joined.filter(j=>j.b.status==='win').map(j=>j.e.user_id);
  const tx = db.transaction(()=>{
    if (winners.length>0) {
      const prize = pool.entry_coins * entries.length;
      const each = Math.floor(prize / winners.length);
      for (const uid of winners) {
        db.prepare('UPDATE wallets SET coins_balance = coins_balance + ?, lifetime_earned = lifetime_earned + ? WHERE user_id=?')
          .run(each, each, uid);
      }
    } else {
      for (const j of joined) db.prepare('UPDATE wallets SET coins_balance = coins_balance + ? WHERE user_id=?').run(pool.entry_coins, j.e.user_id);
    }
  });
  tx();
  res.json({ closed:true, winners });
});

// Comments + simple moderation
const BANNED = ['slur1','slur2'];
app.get('/comments', (req, res) => {
  const { entity_type, entity_id } = req.query;
  const rows = db.prepare('SELECT c.*, u.display_name FROM comments c JOIN users u ON u.id=c.user_id WHERE c.entity_type=? AND c.entity_id=? ORDER BY created_at ASC')
    .all(entity_type, entity_id);
  res.json(rows);
});
app.post('/comments', (req, res) => {
  const { entity_type, entity_id, body, parent_id } = req.body || {};
  if (!entity_type || !entity_id || !body) return res.status(400).json({error:'missing fields'});
  const bad = BANNED.find(w => body.toLowerCase().includes(w));
  if (bad) return res.status(400).json({error:'Comment contains banned words'});
  const id = nid();
  db.prepare('INSERT INTO comments (id,user_id,entity_type,entity_id,body,parent_id,created_at) VALUES (?,?,?,?,?,?,?)')
    .run(id, req.user.id, entity_type, entity_id, body, parent_id||null, nowIso());
  res.json({ comment_id:id });
});
app.post('/comments/:id/report', (req, res) => {
  const { reason } = req.body || {};
  db.prepare('INSERT INTO reports (id,reporter_id,comment_id,reason,created_at) VALUES (?,?,?,?,?)')
    .run(nid(), req.user.id, req.params.id, reason||'abuse', nowIso());
  res.json({ reported:true });
});

// Ads reward (with daily cap)
app.post('/ads/reward', (req, res) => {
  const { ssv_token, reward_type='pick_credit', coins=0 } = req.body || {};
  if (!ssv_token) return res.status(400).json({error:'ssv_token required'});
  const today = isoDate();
  const cnt = db.prepare('SELECT COUNT(*) as c FROM ad_events WHERE user_id=? AND date(created_at)=?').get(req.user.id, today).c;
  if (cnt >= AD_CAP) return res.status(400).json({error:`Ad rewards capped for today (${AD_CAP})`});
  const id = nid();
  const tx = db.transaction(()=>{
    db.prepare('INSERT INTO ad_events (id,user_id,provider,ssv_token,reward_type,coins_awarded,created_at) VALUES (?,?,?,?,?,?,?)')
      .run(id, req.user.id, 'AdMob', ssv_token, reward_type, coins||0, nowIso());
    if (reward_type==='pick_credit') db.prepare('UPDATE wallets SET pick_credits = pick_credits + 1 WHERE user_id=?').run(req.user.id);
    if (reward_type==='coins' && coins>0) db.prepare('UPDATE wallets SET coins_balance = coins_balance + ?, lifetime_earned = lifetime_earned + ? WHERE user_id=?').run(coins, coins, req.user.id);
  });
  try { tx(); } catch(e) { return res.status(400).json({error:'duplicate or invalid token'}); }
  res.json({ ok:true });
});

// Push register & admin push (Expo)
app.post('/push/register', (req, res) => {
  const { token, platform } = req.body || {};
  if (!token) return res.status(400).json({error:'token required'});
  db.prepare('INSERT OR REPLACE INTO push_tokens (user_id, token, platform, created_at) VALUES (?,?,?,?)')
    .run(req.user.id, token, platform||null, nowIso());
  res.json({ ok:true });
});
app.post('/admin/push', async (req, res) => {
  const { user_id, title='Betless', message } = req.body || {};
  if (!message) return res.status(400).json({error:'message required'});
  const rows = user_id ? db.prepare('SELECT token FROM push_tokens WHERE user_id=?').all(user_id)
                       : db.prepare('SELECT token FROM push_tokens').all();
  if (rows.length===0) return res.json({ sent:0 });
  const chunks = rows.map(r => ({ to: r.token, sound:'default', title, body: message, data:{} }));
  try {
    const resp = await fetch('https://exp.host/--/api/v2/push/send', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify(chunks) });
    const data = await resp.json();
    res.json({ sent: rows.length, data });
  } catch (e) { res.status(500).json({ error:String(e) }); }
});

// Admin seed and settle
app.post('/admin/seed', (req, res) => {
  const clear = db.transaction(()=>{ db.exec('DELETE FROM bets; DELETE FROM lines; DELETE FROM games;'); });
  clear();
  const now = new Date();
  const makeGame = (league, offsetHrs, home, away) => {
    const id = nid();
    const start = new Date(now.getTime() + offsetHrs*3600000).toISOString();
    db.prepare('INSERT INTO games (id,league,start_time,home_team,away_team,status) VALUES (?,?,?,?,?,?)').run(id, league, start, home, away, 'scheduled');
    const t = new Date().toISOString();
    db.prepare('INSERT INTO lines (game_id, market, home_line, away_line, total, multiplier_home, multiplier_away, updated_at) VALUES (?,?,?,?,?,?,?,?)')
      .run(id, 'moneyline', null, null, null, 1.6, 2.1, t);
    db.prepare('INSERT INTO lines (game_id, market, home_line, away_line, total, multiplier_home, multiplier_away, updated_at) VALUES (?,?,?,?,?,?,?,?)')
      .run(id, 'spread', -2.5, 2.5, null, 1.9, 1.9, t);
    db.prepare('INSERT INTO lines (game_id, market, home_line, away_line, total, multiplier_home, multiplier_away, updated_at) VALUES (?,?,?,?,?,?,?,?)')
      .run(id, 'total', null, null, 214.5, 1.9, 1.9, t);
  };
  makeGame('NBA', 4, 'LAL', 'BOS');
  makeGame('NBA', 6, 'NYK', 'MIA');
  makeGame('NFL', 8, 'PHI', 'DAL');
  makeGame('NFL', 10,'KC', 'BUF');
  res.json({ seeded:true });
});
app.post('/admin/settle/:gameId', (req, res) => {
  const { home_score, away_score, status='final' } = req.body || {};
  try { settleGame(req.params.gameId, home_score, away_score, status); } catch (e) { return res.status(404).json({error:String(e)}); }
  res.json({ settled:true });
});

app.listen(PORT, ()=> console.log('Betless server listening on', PORT));
