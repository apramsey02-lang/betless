import db from './db.js';
export function settleGame(gameId, home_score, away_score, status='final') {
  const game = db.prepare('SELECT * FROM games WHERE id=?').get(gameId);
  if (!game) throw new Error('Game not found');
  const line = db.prepare('SELECT * FROM lines WHERE game_id=? AND market=?').get(game.id, 'spread');
  const totalLine = db.prepare('SELECT * FROM lines WHERE game_id=? AND market=?').get(game.id, 'total');
  const tx = db.transaction(()=>{
    db.prepare('UPDATE games SET home_score=?, away_score=?, status=? WHERE id=?').run(home_score, away_score, status, game.id);
    const bets = db.prepare('SELECT * FROM bets WHERE game_id=? AND status="pending"').all(game.id);
    for (const b of bets) {
      let outcome = 'loss';
      if (b.market === 'moneyline') {
        const winner = home_score > away_score ? 'home' : (away_score > home_score ? 'away' : 'push');
        outcome = (winner === 'push') ? 'push' : (b.selection === winner ? 'win' : 'loss');
      }
      if (b.market === 'spread' && line) {
        const diff = home_score - away_score;
        const home_cov = diff + line.home_line;
        const away_cov = -diff + line.away_line;
        outcome = (b.selection==='home')
          ? (home_cov>0?'win':(home_cov===0?'push':'loss'))
          : (away_cov>0?'win':(away_cov===0?'push':'loss'));
      }
      if (b.market === 'total' && totalLine) {
        const tot = home_score + away_score;
        outcome = (b.selection==='over')
          ? (tot>totalLine.total?'win':(tot===totalLine.total?'push':'loss'))
          : (tot<totalLine.total?'win':(tot===totalLine.total?'push':'loss'));
      }
      if (outcome === 'win') {
        db.prepare('UPDATE wallets SET coins_balance = coins_balance + ?, lifetime_earned = lifetime_earned + ? WHERE user_id=?')
          .run(b.potential_payout, b.potential_payout, b.user_id);
      } else if (['push','void'].includes(outcome)) {
        db.prepare('UPDATE wallets SET coins_balance = coins_balance + ? WHERE user_id=?')
          .run(b.stake_coins, b.user_id);
      }
      db.prepare('UPDATE bets SET status=? WHERE id=?').run(outcome, b.id);
    }
  });
  tx();
}
