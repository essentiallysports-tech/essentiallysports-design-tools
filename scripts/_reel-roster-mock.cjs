// Test roster for Reels sourcing (no network): player -> own team, the way
// _headshots.js answers (2026-12-01 hotfix: the team gate needs a verified team).
const ROSTER = {
  'Jalen Hurts': 'Philadelphia Eagles', 'Saquon Barkley': 'Philadelphia Eagles', 'A.J. Brown': 'Philadelphia Eagles', 'DeVonta Smith': 'Philadelphia Eagles',
  'Dallas Goedert': 'Philadelphia Eagles', 'Jalen Carter': 'Philadelphia Eagles', 'Zack Baun': 'Philadelphia Eagles', 'Cooper DeJean': 'Philadelphia Eagles',
  'Lane Johnson': 'Philadelphia Eagles', 'Jordan Davis': 'Philadelphia Eagles',
  'Dak Prescott': 'Dallas Cowboys', 'George Kittle': 'San Francisco 49ers', 'LeBron James': 'Los Angeles Lakers',
  'Aaron Rodgers': 'Green Bay Packers', 'Josh Allen': 'Buffalo Bills', 'Patrick Mahomes': 'Kansas City Chiefs', 'Lamar Jackson': 'Baltimore Ravens',
  'Shai Gilgeous-Alexander': 'Oklahoma City Thunder', 'Chet Holmgren': 'Oklahoma City Thunder', 'Alperen Sengun': 'Houston Rockets',
};
const rosterTeam = async name => (ROSTER[name] ? { team: ROSTER[name], source: 'test' } : null);
module.exports = { ROSTER, rosterTeam };
