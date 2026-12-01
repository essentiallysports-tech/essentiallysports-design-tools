'use strict';
// Every team the clip search knows, on the server (Reels CLIPS lane,
// 2026-12-01; owner: all sports on the NFL rights footing).
//
// video-ads-teams.js keeps NFL / CFB / MLB (the Video Ads page, Trend Design
// and Merch read it as is). clip-sports-more.js adds NBA, WNBA, NHL, MLS and
// the F1 constructors (golf and tennis have no teams: their league and network
// accounts live there too). This view joins them with one rule that matters:
// a lookup in a sport stays in that sport ("Panthers" in an NHL search is the
// Florida Panthers, never Carolina).
//
//   ALL_SPORTS, CLIP_SPORTS      ids (CLIP_SPORTS: every sport clips are searched for)
//   TEAMS                        both lists
//   findTeam(name, sport)        full name, then nickname; restricted to the sport when one is given
//   teamsFor({ sport, color })   like video-ads-teams.js, any sport
//   colorById, logoFor, COLORS, MAX_TEAMS
//   windowHours(sport, now)      the sport's search window: in season its own
//                                days, out of season 30 days (MLB rule, all leagues)
const BASE = require('../../video-ads-teams.js');
const MORE = require('../../clip-sports-more.js');

const BASE_SPORTS = BASE.SPORTS.map(s => s.id);
const MORE_SPORTS = MORE.SPORTS.map(s => s.id);
const ALL_SPORTS = [...BASE_SPORTS, ...MORE_SPORTS];
const CLIP_SPORTS = ALL_SPORTS;
const TEAMS = [...BASE.TEAMS, ...MORE.TEAMS];
const SPORT_NAMES = { nfl: 'NFL', cfb: 'college football', mlb: 'MLB', nba: 'NBA', wnba: 'WNBA', nhl: 'NHL', mls: 'MLS', golf: 'golf', tennis: 'tennis', f1: 'F1' };

function findTeam(name, sport) {
  const key = String(name || '').trim().toLowerCase();
  if (!key) return null;
  const pool = ALL_SPORTS.includes(sport) ? TEAMS.filter(t => t.sport === sport) : TEAMS;
  return pool.find(t => t.name.toLowerCase() === key) || pool.find(t => t.short.toLowerCase() === key) || null;
}
function teamsFor({ sport, color } = {}) {
  if (!BASE.colorById(color)) return [];
  const pool = ALL_SPORTS.includes(sport) ? TEAMS.filter(t => t.sport === sport) : BASE.TEAMS;
  const primary = pool.filter(t => (t.families || [])[0] === color);
  const secondary = pool.filter(t => (t.families || [])[0] !== color && (t.families || []).includes(color));
  return [...primary, ...secondary].slice(0, BASE.MAX_TEAMS);
}

// Search windows (hours) for the new leagues, in season: nightly leagues 5
// days (NFL's), weekly events 7. Out of season (clip-sports-more SEASONS) 30
// days, so an offseason script still finds the last games.
const IN_SEASON_HOURS = { nba: 120, wnba: 120, nhl: 120, mls: 168, golf: 168, tennis: 168, f1: 168 };
const OFFSEASON_HOURS = 720;
function windowHours(sport, now = Date.now()) {
  if (!MORE_SPORTS.includes(sport)) return 0; // the base sports keep video-ads.js windowFor
  return MORE.inSeason(sport, now) ? IN_SEASON_HOURS[sport] : OFFSEASON_HOURS;
}

module.exports = {
  ALL_SPORTS, CLIP_SPORTS, BASE_SPORTS, MORE_SPORTS, SPORT_NAMES, TEAMS, COLORS: BASE.COLORS, MAX_TEAMS: BASE.MAX_TEAMS,
  findTeam, teamsFor, colorById: BASE.colorById, logoFor: BASE.logoFor, windowHours, IN_SEASON_HOURS, OFFSEASON_HOURS, MORE, BASE,
};
