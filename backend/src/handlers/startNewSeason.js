import { getMaxSeasonId, updateSettingsBatch, parseSeasonId } from '../db/queries.js';
import { requireAdmin } from '../lib/auth.js';
import { badRequest } from '../lib/errors.js';
import { SETTINGS_KEY, WEEK_PREFIX, SET_TRUE, SET_FALSE, DEFAULT_SEASON_LENGTH, DEFAULT_TOP_RESULTS } from '../lib/constants.js';

function readConfigNumber(value, field) {
  if (value == null || value === '') return undefined;
  const parsed = typeof value === 'number' ? value : Number(value);
  if (typeof value === 'boolean' || !Number.isInteger(parsed) || parsed < 1) {
    throw badRequest(`${field} must be a positive integer`);
  }
  return parsed;
}

export async function handleStartNewSeason(body, env) {
  const { DB } = env;
  requireAdmin(body, env);

  const { seasonId: requestedId } = body;
  const maxId = await getMaxSeasonId(DB);
  let nextSeasonId;
  if (requestedId != null && requestedId !== '') {
    nextSeasonId = parseSeasonId(requestedId);
    if (nextSeasonId == null) throw badRequest('Invalid seasonId. Use a number or prefix like "S7".');
  } else {
    nextSeasonId = maxId + 1;
  }

  const seasonLength = readConfigNumber(body.seasonLength, 'seasonLength');
  const topResults = readConfigNumber(body.topResults, 'topResults');
  const resolvedLength = seasonLength ?? DEFAULT_SEASON_LENGTH;
  const resolvedTopResults = topResults ?? DEFAULT_TOP_RESULTS;

  const nextSeasonName = `Season ${nextSeasonId}`;
  const today = new Date().toISOString().split('T')[0];

  const existing = await DB.prepare('SELECT id, length, top_results FROM seasons WHERE id = ?')
    .bind(nextSeasonId).first();

  if (!existing) {
    await DB.prepare(
      'INSERT INTO seasons (id, name, created_date, length, top_results) VALUES (?, ?, ?, ?, ?)'
    ).bind(nextSeasonId, nextSeasonName, today, resolvedLength, resolvedTopResults).run();
  } else if (seasonLength != null || topResults != null) {
    const updates = [];
    const params = [];
    if (seasonLength != null) { updates.push('length = ?'); params.push(seasonLength); }
    if (topResults != null) { updates.push('top_results = ?'); params.push(topResults); }
    params.push(nextSeasonId);
    await DB.prepare(`UPDATE seasons SET ${updates.join(', ')} WHERE id = ?`)
      .bind(...params).run();
  }

  await updateSettingsBatch(DB, [
    [SETTINGS_KEY.ACTIVE_SEASON_ID, String(nextSeasonId)],
    [SETTINGS_KEY.CURRENT_WEEK, `${WEEK_PREFIX}1`],
    [SETTINGS_KEY.VOTING_OPEN, SET_FALSE],
    [SETTINGS_KEY.SEASON_STARTED, SET_TRUE],
  ]);

  return {
    seasonId: nextSeasonId,
    seasonName: nextSeasonName,
    length: seasonLength ?? existing?.length ?? DEFAULT_SEASON_LENGTH,
    topResults: topResults ?? existing?.top_results ?? DEFAULT_TOP_RESULTS,
  };
}
