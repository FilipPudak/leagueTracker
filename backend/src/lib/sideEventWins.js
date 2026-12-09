import { PHASE } from './constants.js';

export function countSideEventWins(rows) {
  const counts = {};
  const seen = new Set();
  for (const row of rows || []) {
    if (row.player_id == null || row.season_id == null || row.round == null) continue;
    const eventKey = row.season_id + ':' + row.round;
    const key = row.player_id + '|' + eventKey;
    if (seen.has(key)) continue;
    seen.add(key);
    counts[row.player_id] = (counts[row.player_id] || 0) + 1;
  }
  return counts;
}

export async function loadSideEventWinCounts(DB) {
  const result = await DB.prepare(`
    SELECT s.player_id, s.season_id, s.round
    FROM season_standings s
    JOIN melee_tournaments t ON s.season_id = t.season_id AND s.round = t.round
    WHERE t.phase = ? AND s.rank = 1
  `).bind(PHASE.SIDE).all();
  return countSideEventWins(result.results || []);
}
