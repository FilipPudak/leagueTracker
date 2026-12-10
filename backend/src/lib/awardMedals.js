export function awardMedalPlayers(rows, activeSeasonId, seasonEnded) {
  const eligible = (rows || []).filter(row =>
    row.player_id && !(String(row.season_id) === String(activeSeasonId) && !seasonEnded)
  );

  const topScore = new Map();
  for (const row of eligible) {
    const key = row.season_id + '|' + row.award_name;
    const score = Number(row.score) || 0;
    topScore.set(key, Math.max(topScore.get(key) ?? -Infinity, score));
  }

  const players = new Set();
  for (const row of eligible) {
    if (row.rank != null && Number(row.rank) !== 1) continue;
    const key = row.season_id + '|' + row.award_name;
    if (row.rank == null && (Number(row.score) || 0) < topScore.get(key)) continue;
    players.add(row.player_id);
  }
  return Object.fromEntries([...players].map(playerId => [playerId, 1]));
}

export async function loadAwardMedalPlayers(DB, activeSeasonId, seasonEnded) {
  const result = await DB.prepare(
    'SELECT DISTINCT player_id, season_id, award_name, score, rank FROM awards'
  ).all();
  return awardMedalPlayers(result.results || [], activeSeasonId, seasonEnded);
}
