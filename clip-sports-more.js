// Clip sourcing: more sports. NBA, WNBA, NHL, MLS, golf, tennis and F1 teams,
// tours and networks for trusted clip search, on the same rights footing as
// NFL (official league, team and network X accounts plus official websites).
// One file for the browser (window.ClipSportsMore) and the server (require),
// like video-ads-teams.js / video-ads-sources.js.
//
// Data sources: team names, abbreviations, colours and logo keys from ESPN's
// public team API (site.api.espn.com .../nba|wnba|nhl|usa.1/teams); colours
// are ESPN's color / alternateColor (Chicago Fire and Vancouver Whitecaps are
// swapped so the primary is the club's main colour). F1 colours are the
// well-known team colours (approximate). Official sites were checked with an
// HTTP fetch; NBA, WNBA and NHL team sites live under the league domain, so
// their `site` is ''.
//
// Verified 2026-12-01: every X handle against the public fxtwitter profile
// endpoint (account exists, display name is that team / league / outlet;
// throttled, up to three tries as the endpoint gives false 404s), and every
// ESPN logo URL returned HTTP 200. Leave a team out rather than guess: a team
// with no verified handle gets handle ''.
//
// Counts: NBA 30, WNBA 15 (incl. 2026 expansion Portland Fire and Toronto
// Tempo; Connecticut Sun played 2026 though ESPN lists it inactive), NHL 32
// (Utah Mammoth), MLS 30 (incl. San Diego FC), F1 11 constructors for 2026
// (incl. Cadillac, Audi). Golf and tennis have tours / majors only (LEAGUE).
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.ClipSportsMore = api;
}(typeof self !== 'undefined' ? self : this, () => {
  'use strict';

  const SPORTS = [
    { id: 'nba', label: 'NBA' },
    { id: 'wnba', label: 'WNBA' },
    { id: 'nhl', label: 'NHL' },
    { id: 'mls', label: 'MLS' },
    { id: 'golf', label: 'Golf' },
    { id: 'tennis', label: 'Tennis' },
    { id: 'f1', label: 'F1' },
  ];

  // colors: [primary, secondary] hex. families: colour family ids from
  // video-ads-teams.js COLORS, primary family first. handle: official X
  // account (no @). site: official website domain ('' when it lives under the
  // league domain). logo: ESPN CDN logo ('' when none).
  const t = (sport, name, short, colors, families, handle, site, logo) => ({ sport, name, short, colors, families, handle, site, logo });

  const TEAMS = [
    // ── NBA (30) ──
    t('nba', 'Atlanta Hawks', 'Hawks', ['#C8102E', '#FDB927'], ['red', 'gold'], 'ATLHawks', '', 'https://a.espncdn.com/i/teamlogos/nba/500/atl.png'),
    t('nba', 'Boston Celtics', 'Celtics', ['#008348', '#FFFFFF'], ['green', 'silver'], 'celtics', '', 'https://a.espncdn.com/i/teamlogos/nba/500/bos.png'),
    t('nba', 'Brooklyn Nets', 'Nets', ['#000000', '#FFFFFF'], ['black', 'silver'], 'BrooklynNets', '', 'https://a.espncdn.com/i/teamlogos/nba/500/bkn.png'),
    t('nba', 'Charlotte Hornets', 'Hornets', ['#008CA8', '#1D1060'], ['teal', 'purple'], 'hornets', '', 'https://a.espncdn.com/i/teamlogos/nba/500/cha.png'),
    t('nba', 'Chicago Bulls', 'Bulls', ['#CE1141', '#000000'], ['red', 'black'], 'chicagobulls', '', 'https://a.espncdn.com/i/teamlogos/nba/500/chi.png'),
    t('nba', 'Cleveland Cavaliers', 'Cavaliers', ['#860038', '#BC945C'], ['maroon', 'gold'], 'cavs', '', 'https://a.espncdn.com/i/teamlogos/nba/500/cle.png'),
    t('nba', 'Dallas Mavericks', 'Mavericks', ['#0064B1', '#BBC4CA'], ['blue', 'silver'], 'dallasmavs', '', 'https://a.espncdn.com/i/teamlogos/nba/500/dal.png'),
    t('nba', 'Denver Nuggets', 'Nuggets', ['#0E2240', '#FEC524'], ['navy', 'gold'], 'nuggets', '', 'https://a.espncdn.com/i/teamlogos/nba/500/den.png'),
    t('nba', 'Detroit Pistons', 'Pistons', ['#1D428A', '#C8102E'], ['blue', 'red'], 'DetroitPistons', '', 'https://a.espncdn.com/i/teamlogos/nba/500/det.png'),
    t('nba', 'Golden State Warriors', 'Warriors', ['#FDB927', '#1D428A'], ['gold', 'blue'], 'warriors', '', 'https://a.espncdn.com/i/teamlogos/nba/500/gs.png'),
    t('nba', 'Houston Rockets', 'Rockets', ['#CE0E2D', '#000000'], ['red', 'black'], 'HoustonRockets', '', 'https://a.espncdn.com/i/teamlogos/nba/500/hou.png'),
    t('nba', 'Indiana Pacers', 'Pacers', ['#0C2340', '#FFD520'], ['navy', 'gold'], 'Pacers', '', 'https://a.espncdn.com/i/teamlogos/nba/500/ind.png'),
    t('nba', 'LA Clippers', 'Clippers', ['#12173F', '#C8102E'], ['navy', 'red'], 'LAClippers', '', 'https://a.espncdn.com/i/teamlogos/nba/500/lac.png'),
    t('nba', 'Los Angeles Lakers', 'Lakers', ['#552583', '#FDB927'], ['purple', 'gold'], 'Lakers', '', 'https://a.espncdn.com/i/teamlogos/nba/500/lal.png'),
    t('nba', 'Memphis Grizzlies', 'Grizzlies', ['#5D76A9', '#12173F'], ['blue', 'navy'], 'memgrizz', '', 'https://a.espncdn.com/i/teamlogos/nba/500/mem.png'),
    t('nba', 'Miami Heat', 'Heat', ['#98002E', '#000000'], ['red', 'black'], 'MiamiHEAT', '', 'https://a.espncdn.com/i/teamlogos/nba/500/mia.png'),
    t('nba', 'Milwaukee Bucks', 'Bucks', ['#00471B', '#EEE1C6'], ['green', 'silver'], 'Bucks', '', 'https://a.espncdn.com/i/teamlogos/nba/500/mil.png'),
    t('nba', 'Minnesota Timberwolves', 'Timberwolves', ['#266092', '#79BC43'], ['blue', 'green'], 'Timberwolves', '', 'https://a.espncdn.com/i/teamlogos/nba/500/min.png'),
    t('nba', 'New Orleans Pelicans', 'Pelicans', ['#0A2240', '#B4975A'], ['navy', 'gold'], 'PelicansNBA', '', 'https://a.espncdn.com/i/teamlogos/nba/500/no.png'),
    t('nba', 'New York Knicks', 'Knicks', ['#1D428A', '#F58426'], ['blue', 'orange'], 'nyknicks', '', 'https://a.espncdn.com/i/teamlogos/nba/500/ny.png'),
    t('nba', 'Oklahoma City Thunder', 'Thunder', ['#007AC1', '#EF3B24'], ['blue', 'red'], 'okcthunder', '', 'https://a.espncdn.com/i/teamlogos/nba/500/okc.png'),
    t('nba', 'Orlando Magic', 'Magic', ['#0150B5', '#9CA0A3'], ['blue', 'silver'], 'OrlandoMagic', '', 'https://a.espncdn.com/i/teamlogos/nba/500/orl.png'),
    t('nba', 'Philadelphia 76ers', '76ers', ['#1D428A', '#E01234'], ['blue', 'red'], 'sixers', '', 'https://a.espncdn.com/i/teamlogos/nba/500/phi.png'),
    t('nba', 'Phoenix Suns', 'Suns', ['#29127A', '#E56020'], ['purple', 'orange'], 'Suns', '', 'https://a.espncdn.com/i/teamlogos/nba/500/phx.png'),
    t('nba', 'Portland Trail Blazers', 'Trail Blazers', ['#E03A3E', '#000000'], ['red', 'black'], 'trailblazers', '', 'https://a.espncdn.com/i/teamlogos/nba/500/por.png'),
    t('nba', 'Sacramento Kings', 'Kings', ['#5A2D81', '#6A7A82'], ['purple', 'silver'], 'SacramentoKings', '', 'https://a.espncdn.com/i/teamlogos/nba/500/sac.png'),
    t('nba', 'San Antonio Spurs', 'Spurs', ['#000000', '#C4CED4'], ['black', 'silver'], 'spurs', '', 'https://a.espncdn.com/i/teamlogos/nba/500/sa.png'),
    t('nba', 'Toronto Raptors', 'Raptors', ['#D91244', '#000000'], ['red', 'black'], 'Raptors', '', 'https://a.espncdn.com/i/teamlogos/nba/500/tor.png'),
    t('nba', 'Utah Jazz', 'Jazz', ['#4E008E', '#79A3DC'], ['purple', 'blue'], 'utahjazz', '', 'https://a.espncdn.com/i/teamlogos/nba/500/utah.png'),
    t('nba', 'Washington Wizards', 'Wizards', ['#E31837', '#002B5C'], ['red', 'navy'], 'WashWizards', '', 'https://a.espncdn.com/i/teamlogos/nba/500/wsh.png'),
    // ── WNBA (15) ──
    t('wnba', 'Atlanta Dream', 'Dream', ['#E31837', '#5091CC'], ['red', 'blue'], 'AtlantaDream', '', 'https://a.espncdn.com/i/teamlogos/wnba/500/atl.png'),
    t('wnba', 'Chicago Sky', 'Sky', ['#5091CD', '#FFD520'], ['blue', 'gold'], 'chicagosky', '', 'https://a.espncdn.com/i/teamlogos/wnba/500/chi.png'),
    t('wnba', 'Connecticut Sun', 'Sun', ['#F05023', '#0A2240'], ['orange', 'navy'], 'ConnecticutSun', '', 'https://a.espncdn.com/i/teamlogos/wnba/500/con.png'),
    t('wnba', 'Dallas Wings', 'Wings', ['#002B5C', '#C4D600'], ['navy', 'green'], 'DallasWings', '', 'https://a.espncdn.com/i/teamlogos/wnba/500/dal.png'),
    t('wnba', 'Golden State Valkyries', 'Valkyries', ['#B38FCF', '#000000'], ['purple', 'black'], 'valkyries', '', 'https://a.espncdn.com/i/teamlogos/wnba/500/gs.png'),
    t('wnba', 'Indiana Fever', 'Fever', ['#002D62', '#E03A3E'], ['navy', 'red'], 'IndianaFever', '', 'https://a.espncdn.com/i/teamlogos/wnba/500/ind.png'),
    t('wnba', 'Las Vegas Aces', 'Aces', ['#A7A8AA', '#000000'], ['silver', 'black'], 'LVAces', '', 'https://a.espncdn.com/i/teamlogos/wnba/500/lv.png'),
    t('wnba', 'Los Angeles Sparks', 'Sparks', ['#552583', '#FDB927'], ['purple', 'gold'], 'LASparks', '', 'https://a.espncdn.com/i/teamlogos/wnba/500/la.png'),
    t('wnba', 'Minnesota Lynx', 'Lynx', ['#266092', '#79BC43'], ['blue', 'green'], 'minnesotalynx', '', 'https://a.espncdn.com/i/teamlogos/wnba/500/min.png'),
    t('wnba', 'New York Liberty', 'Liberty', ['#86CEBC', '#000000'], ['teal', 'black'], 'nyliberty', '', 'https://a.espncdn.com/i/teamlogos/wnba/500/ny.png'),
    t('wnba', 'Phoenix Mercury', 'Mercury', ['#3C286E', '#FA4B0A'], ['purple', 'orange'], 'PhoenixMercury', '', 'https://a.espncdn.com/i/teamlogos/wnba/500/phx.png'),
    t('wnba', 'Portland Fire', 'Fire', ['#CEE5EB', '#000000'], ['silver', 'black'], 'theportlandfire', '', 'https://a.espncdn.com/i/teamlogos/wnba/500/por.png'),
    t('wnba', 'Seattle Storm', 'Storm', ['#2C5235', '#FEE11A'], ['green', 'gold'], 'seattlestorm', '', 'https://a.espncdn.com/i/teamlogos/wnba/500/sea.png'),
    t('wnba', 'Toronto Tempo', 'Tempo', ['#33476D', '#7B1B38'], ['blue', 'maroon'], 'TempoBasketball', '', 'https://a.espncdn.com/i/teamlogos/wnba/500/tor.png'),
    t('wnba', 'Washington Mystics', 'Mystics', ['#E03A3E', '#002B5C'], ['red', 'navy'], 'WashMystics', '', 'https://a.espncdn.com/i/teamlogos/wnba/500/wsh.png'),
    // ── NHL (32) ──
    t('nhl', 'Anaheim Ducks', 'Ducks', ['#FC4C02', '#000000'], ['orange', 'black'], 'AnaheimDucks', '', 'https://a.espncdn.com/i/teamlogos/nhl/500/ana.png'),
    t('nhl', 'Boston Bruins', 'Bruins', ['#231F20', '#FDB71A'], ['black', 'gold'], 'NHLBruins', '', 'https://a.espncdn.com/i/teamlogos/nhl/500/bos.png'),
    t('nhl', 'Buffalo Sabres', 'Sabres', ['#00468B', '#FDB71A'], ['blue', 'gold'], 'BuffaloSabres', '', 'https://a.espncdn.com/i/teamlogos/nhl/500/buf.png'),
    t('nhl', 'Calgary Flames', 'Flames', ['#DD1A32', '#000000'], ['red', 'black'], 'NHLFlames', '', 'https://a.espncdn.com/i/teamlogos/nhl/500/cgy.png'),
    t('nhl', 'Carolina Hurricanes', 'Hurricanes', ['#E30426', '#000000'], ['red', 'black'], 'Canes', '', 'https://a.espncdn.com/i/teamlogos/nhl/500/car.png'),
    t('nhl', 'Chicago Blackhawks', 'Blackhawks', ['#E31937', '#000000'], ['red', 'black'], 'NHLBlackhawks', '', 'https://a.espncdn.com/i/teamlogos/nhl/500/chi.png'),
    t('nhl', 'Colorado Avalanche', 'Avalanche', ['#860038', '#005EA3'], ['maroon', 'blue'], 'Avalanche', '', 'https://a.espncdn.com/i/teamlogos/nhl/500/col.png'),
    t('nhl', 'Columbus Blue Jackets', 'Blue Jackets', ['#002D62', '#E31937'], ['navy', 'red'], 'BlueJacketsNHL', '', 'https://a.espncdn.com/i/teamlogos/nhl/500/cbj.png'),
    t('nhl', 'Dallas Stars', 'Stars', ['#20864C', '#000000'], ['green', 'black'], 'DallasStars', '', 'https://a.espncdn.com/i/teamlogos/nhl/500/dal.png'),
    t('nhl', 'Detroit Red Wings', 'Red Wings', ['#E30526', '#FFFFFF'], ['red', 'silver'], 'DetroitRedWings', '', 'https://a.espncdn.com/i/teamlogos/nhl/500/det.png'),
    t('nhl', 'Edmonton Oilers', 'Oilers', ['#00205B', '#FF4C00'], ['navy', 'orange'], 'EdmontonOilers', '', 'https://a.espncdn.com/i/teamlogos/nhl/500/edm.png'),
    t('nhl', 'Florida Panthers', 'Panthers', ['#E51937', '#002D62'], ['red', 'navy'], 'FlaPanthers', '', 'https://a.espncdn.com/i/teamlogos/nhl/500/fla.png'),
    t('nhl', 'Los Angeles Kings', 'Kings', ['#121212', '#A2AAAD'], ['black', 'silver'], 'LAKings', '', 'https://a.espncdn.com/i/teamlogos/nhl/500/la.png'),
    t('nhl', 'Minnesota Wild', 'Wild', ['#124734', '#AE122A'], ['green', 'red'], 'minnesotawild', '', 'https://a.espncdn.com/i/teamlogos/nhl/500/min.png'),
    t('nhl', 'Montreal Canadiens', 'Canadiens', ['#C41230', '#013A81'], ['red', 'blue'], 'CanadiensMTL', '', 'https://a.espncdn.com/i/teamlogos/nhl/500/mtl.png'),
    t('nhl', 'Nashville Predators', 'Predators', ['#FDBA31', '#002D62'], ['gold', 'navy'], 'PredsNHL', '', 'https://a.espncdn.com/i/teamlogos/nhl/500/nsh.png'),
    t('nhl', 'New Jersey Devils', 'Devils', ['#E30B2B', '#000000'], ['red', 'black'], 'NJDevils', '', 'https://a.espncdn.com/i/teamlogos/nhl/500/nj.png'),
    t('nhl', 'New York Islanders', 'Islanders', ['#00529B', '#F47D31'], ['blue', 'orange'], 'NYIslanders', '', 'https://a.espncdn.com/i/teamlogos/nhl/500/nyi.png'),
    t('nhl', 'New York Rangers', 'Rangers', ['#0056AE', '#E51937'], ['blue', 'red'], 'NYRangers', '', 'https://a.espncdn.com/i/teamlogos/nhl/500/nyr.png'),
    t('nhl', 'Ottawa Senators', 'Senators', ['#DD1A32', '#B79257'], ['red', 'gold', 'black'], 'Senators', '', 'https://a.espncdn.com/i/teamlogos/nhl/500/ott.png'),
    t('nhl', 'Philadelphia Flyers', 'Flyers', ['#FE5823', '#000000'], ['orange', 'black'], 'NHLFlyers', '', 'https://a.espncdn.com/i/teamlogos/nhl/500/phi.png'),
    t('nhl', 'Pittsburgh Penguins', 'Penguins', ['#000000', '#FDB71A'], ['black', 'gold'], 'penguins', '', 'https://a.espncdn.com/i/teamlogos/nhl/500/pit.png'),
    t('nhl', 'San Jose Sharks', 'Sharks', ['#00788A', '#070707'], ['teal', 'black'], 'SanJoseSharks', '', 'https://a.espncdn.com/i/teamlogos/nhl/500/sj.png'),
    t('nhl', 'Seattle Kraken', 'Kraken', ['#000D33', '#A3DCE4'], ['navy', 'teal'], 'SeattleKraken', '', 'https://a.espncdn.com/i/teamlogos/nhl/500/sea.png'),
    t('nhl', 'St. Louis Blues', 'Blues', ['#0070B9', '#FDB71A'], ['blue', 'gold'], 'StLouisBlues', '', 'https://a.espncdn.com/i/teamlogos/nhl/500/stl.png'),
    t('nhl', 'Tampa Bay Lightning', 'Lightning', ['#003E7E', '#FFFFFF'], ['blue', 'silver'], 'TBLightning', '', 'https://a.espncdn.com/i/teamlogos/nhl/500/tb.png'),
    t('nhl', 'Toronto Maple Leafs', 'Maple Leafs', ['#003E7E', '#FFFFFF'], ['blue', 'silver'], 'MapleLeafs', '', 'https://a.espncdn.com/i/teamlogos/nhl/500/tor.png'),
    t('nhl', 'Utah Mammoth', 'Mammoth', ['#000000', '#7AB2E1'], ['black', 'blue'], 'utahmammoth', '', 'https://a.espncdn.com/i/teamlogos/nhl/500/utah.png'),
    t('nhl', 'Vancouver Canucks', 'Canucks', ['#003E7E', '#008752'], ['blue', 'green'], 'Canucks', '', 'https://a.espncdn.com/i/teamlogos/nhl/500/van.png'),
    t('nhl', 'Vegas Golden Knights', 'Golden Knights', ['#344043', '#B4975A'], ['black', 'gold'], 'GoldenKnights', '', 'https://a.espncdn.com/i/teamlogos/nhl/500/vgk.png'),
    t('nhl', 'Washington Capitals', 'Capitals', ['#D71830', '#0B1F41'], ['red', 'navy'], 'Capitals', '', 'https://a.espncdn.com/i/teamlogos/nhl/500/wsh.png'),
    t('nhl', 'Winnipeg Jets', 'Jets', ['#002D62', '#C41230'], ['navy', 'red'], 'NHLJets', '', 'https://a.espncdn.com/i/teamlogos/nhl/500/wpg.png'),
    // ── MLS (30) ──
    t('mls', 'Atlanta United FC', 'Atlanta United', ['#9D2235', '#AA9767'], ['red', 'gold', 'black'], 'ATLUTD', 'atlutd.com', 'https://a.espncdn.com/i/teamlogos/soccer/500/18418.png'),
    t('mls', 'Austin FC', 'Austin FC', ['#00B140', '#000000'], ['green', 'black'], 'AustinFC', 'austinfc.com', 'https://a.espncdn.com/i/teamlogos/soccer/500/20906.png'),
    t('mls', 'CF Montréal', 'CF Montréal', ['#003DA6', '#C1C5C8'], ['blue', 'silver'], 'cfmontreal', 'cfmontreal.com', 'https://a.espncdn.com/i/teamlogos/soccer/500/9720.png'),
    t('mls', 'Charlotte FC', 'Charlotte FC', ['#0085CA', '#000000'], ['blue', 'black'], 'CharlotteFC', 'charlottefootballclub.com', 'https://a.espncdn.com/i/teamlogos/soccer/500/21300.png'),
    t('mls', 'Chicago Fire FC', 'Chicago Fire', ['#FF0000', '#7CCDEF'], ['red', 'blue'], 'ChicagoFire', 'chicagofirefc.com', 'https://a.espncdn.com/i/teamlogos/soccer/500/182.png'),
    t('mls', 'Colorado Rapids', 'Rapids', ['#8A2432', '#8AB7E9'], ['maroon', 'blue'], 'ColoradoRapids', 'coloradorapids.com', 'https://a.espncdn.com/i/teamlogos/soccer/500/184.png'),
    t('mls', 'Columbus Crew', 'Crew', ['#000000', '#FEDD00'], ['black', 'gold'], 'ColumbusCrew', 'columbuscrew.com', 'https://a.espncdn.com/i/teamlogos/soccer/500/183.png'),
    t('mls', 'D.C. United', 'D.C. United', ['#000000', '#D61018'], ['black', 'red'], 'dcunited', 'dcunited.com', 'https://a.espncdn.com/i/teamlogos/soccer/500/193.png'),
    t('mls', 'FC Cincinnati', 'FC Cincinnati', ['#003087', '#FE5000'], ['blue', 'orange'], 'fccincinnati', 'fccincinnati.com', 'https://a.espncdn.com/i/teamlogos/soccer/500/18267.png'),
    t('mls', 'FC Dallas', 'FC Dallas', ['#C6093B', '#001F5B'], ['red', 'navy'], 'FCDallas', 'fcdallas.com', 'https://a.espncdn.com/i/teamlogos/soccer/500/185.png'),
    t('mls', 'Houston Dynamo FC', 'Dynamo', ['#FF6B00', '#101820'], ['orange', 'black'], 'HoustonDynamo', 'houstondynamofc.com', 'https://a.espncdn.com/i/teamlogos/soccer/500/6077.png'),
    t('mls', 'Inter Miami CF', 'Inter Miami', ['#231F20', '#F7B5CD'], ['black'], 'InterMiamiCF', 'intermiamicf.com', 'https://a.espncdn.com/i/teamlogos/soccer/500/20232.png'),
    t('mls', 'LA Galaxy', 'Galaxy', ['#00235D', '#FFFFFF'], ['navy', 'silver'], 'LAGalaxy', 'lagalaxy.com', 'https://a.espncdn.com/i/teamlogos/soccer/500/187.png'),
    t('mls', 'LAFC', 'LAFC', ['#000000', '#C7A36F'], ['black', 'gold'], 'LAFC', 'lafc.com', 'https://a.espncdn.com/i/teamlogos/soccer/500/18966.png'),
    t('mls', 'Minnesota United FC', 'Minnesota United', ['#000000', '#9BCDE4'], ['black', 'blue'], 'MNUFC', 'mnufc.com', 'https://a.espncdn.com/i/teamlogos/soccer/500/17362.png'),
    t('mls', 'Nashville SC', 'Nashville SC', ['#ECE83A', '#1F1646'], ['gold', 'navy'], 'NashvilleSC', 'nashvillesc.com', 'https://a.espncdn.com/i/teamlogos/soccer/500/18986.png'),
    t('mls', 'New England Revolution', 'Revolution', ['#022166', '#CE0E2D'], ['navy', 'red'], 'NERevolution', 'revolutionsoccer.net', 'https://a.espncdn.com/i/teamlogos/soccer/500/189.png'),
    t('mls', 'New York City FC', 'NYCFC', ['#9FD2FF', '#000229'], ['blue', 'navy'], 'newyorkcityfc', 'newyorkcityfc.com', 'https://a.espncdn.com/i/teamlogos/soccer/500/17606.png'),
    t('mls', 'Orlando City SC', 'Orlando City', ['#60269E', '#F0D283'], ['purple', 'gold'], 'OrlandoCitySC', 'orlandocitysc.com', 'https://a.espncdn.com/i/teamlogos/soccer/500/12011.png'),
    t('mls', 'Philadelphia Union', 'Union', ['#051F31', '#E0D0A6'], ['navy', 'gold'], 'PhilaUnion', 'philadelphiaunion.com', 'https://a.espncdn.com/i/teamlogos/soccer/500/10739.png'),
    t('mls', 'Portland Timbers', 'Timbers', ['#2C5234', '#C99700'], ['green', 'gold'], 'TimbersFC', 'timbers.com', 'https://a.espncdn.com/i/teamlogos/soccer/500/9723.png'),
    t('mls', 'Real Salt Lake', 'RSL', ['#A32035', '#DAA900'], ['red', 'gold'], 'realsaltlake', 'rsl.com', 'https://a.espncdn.com/i/teamlogos/soccer/500/4771.png'),
    t('mls', 'Red Bull New York', 'Red Bulls', ['#BA0C2F', '#FFC72C'], ['red', 'gold'], 'RedBullNewYork', 'newyorkredbulls.com', 'https://a.espncdn.com/i/teamlogos/soccer/500/190.png'),
    t('mls', 'San Diego FC', 'San Diego FC', ['#697A7C', '#F89E1A'], ['silver', 'orange'], 'sandiegofc', 'sandiegofc.com', 'https://a.espncdn.com/i/teamlogos/soccer/500/22529.png'),
    t('mls', 'San Jose Earthquakes', 'Earthquakes', ['#003DA6', '#FFFFFF'], ['blue', 'silver'], 'SJEarthquakes', 'sjearthquakes.com', 'https://a.espncdn.com/i/teamlogos/soccer/500/191.png'),
    t('mls', 'Seattle Sounders FC', 'Sounders', ['#2DC84D', '#0033A0'], ['green', 'blue'], 'SoundersFC', 'soundersfc.com', 'https://a.espncdn.com/i/teamlogos/soccer/500/9726.png'),
    t('mls', 'Sporting Kansas City', 'Sporting KC', ['#A7C6ED', '#0A2240'], ['blue', 'navy'], 'SportingKC', 'sportingkc.com', 'https://a.espncdn.com/i/teamlogos/soccer/500/186.png'),
    t('mls', 'St. Louis CITY SC', 'St. Louis CITY', ['#EC1458', '#001544'], ['red', 'navy'], 'stlCITYsc', 'stlcitysc.com', 'https://a.espncdn.com/i/teamlogos/soccer/500/21812.png'),
    t('mls', 'Toronto FC', 'Toronto FC', ['#AA182C', '#A2A9AD'], ['red', 'silver'], 'TorontoFC', 'torontofc.ca', 'https://a.espncdn.com/i/teamlogos/soccer/500/7318.png'),
    t('mls', 'Vancouver Whitecaps', 'Whitecaps', ['#12284C', '#FFFFFF'], ['navy', 'silver'], 'WhitecapsFC', 'whitecapsfc.com', 'https://a.espncdn.com/i/teamlogos/soccer/500/9727.png'),
    // ── F1 (11 constructors, 2026) ── colours approximate, no ESPN logos.
    t('f1', 'McLaren F1 Team', 'McLaren', ['#FF8000', '#1E1E1E'], ['orange', 'black'], 'McLarenF1', 'mclaren.com', ''),
    t('f1', 'Scuderia Ferrari', 'Ferrari', ['#DC0000', '#FFEB00'], ['red', 'gold'], 'ScuderiaFerrari', 'ferrari.com', ''),
    t('f1', 'Red Bull Racing', 'Red Bull', ['#1E2A55', '#E21B4D'], ['navy', 'red'], 'redbullracing', 'redbullracing.com', ''),
    t('f1', 'Mercedes-AMG Petronas F1 Team', 'Mercedes', ['#00D2BE', '#000000'], ['teal', 'black', 'silver'], 'MercedesAMGF1', 'mercedesamgf1.com', ''),
    t('f1', 'Aston Martin F1 Team', 'Aston Martin', ['#00665E', '#CEDC00'], ['green'], 'AstonMartinF1', 'astonmartinf1.com', ''),
    t('f1', 'Alpine F1 Team', 'Alpine', ['#0090FF', '#FF87BC'], ['blue'], 'AlpineF1Team', 'alpinecars.com', ''),
    t('f1', 'Williams Racing', 'Williams', ['#005AFF', '#041E42'], ['blue', 'navy'], 'WilliamsRacing', 'williamsf1.com', ''),
    t('f1', 'Racing Bulls', 'Racing Bulls', ['#6692FF', '#FFFFFF'], ['blue', 'silver'], 'visacashapprb', 'visacashapprb.com', ''),
    t('f1', 'Haas F1 Team', 'Haas', ['#B6BABD', '#E6002B'], ['silver', 'red', 'black'], 'HaasF1Team', 'haasf1team.com', ''),
    t('f1', 'Audi F1 Team', 'Audi', ['#A9ADB1', '#F50537'], ['silver', 'red', 'black'], 'audif1_', 'audif1.com', ''),
    t('f1', 'Cadillac F1 Team', 'Cadillac', ['#101820', '#C0C0C0'], ['black', 'silver'], 'Cadillac_F1', 'cadillacf1team.com', ''),
  ];

  // Per sport: league / tour / major / governing-body accounts ('league'),
  // network highlight accounts ('media'), most useful first, and official
  // league-side websites.
  const LEAGUE = {
    nba: {
      league: ['NBA', 'NBATV'],
      media: ['NBAonNBC', 'NBAonPrime', 'ESPNNBA', 'SportsCenter', 'espn'],
      sites: { 'nba.com': ['NBA', 'league'] },
    },
    wnba: {
      league: ['WNBA'],
      media: ['espnW', 'SportsCenter', 'espn'],
      sites: { 'wnba.com': ['WNBA', 'league'] },
    },
    nhl: {
      league: ['NHL'],
      media: ['ESPNPlus', 'Sportsnet', 'SportsCenter', 'espn'],
      sites: { 'nhl.com': ['NHL', 'league'] },
    },
    mls: {
      league: ['MLS'],
      media: ['FOXSoccer'],
      sites: { 'mlssoccer.com': ['MLS', 'league'] },
    },
    golf: {
      league: ['PGATOUR', 'LPGA', 'TheMasters', 'PGAChampionship', 'usopengolf', 'TheOpen', 'USGA', 'KPMGWomensPGA', 'AIGWomensOpen', 'EvianChamp'],
      media: ['GolfChannel', 'GolfonCBS', 'ESPNGolf'],
      sites: {
        'pgatour.com': ['PGA Tour', 'league'], 'lpga.com': ['LPGA', 'league'], 'masters.com': ['The Masters', 'league'],
        'pgachampionship.com': ['PGA Championship', 'league'], 'usga.org': ['USGA', 'league'], 'theopen.com': ['The Open', 'league'],
        'kpmgwomenspgachampionship.com': ["KPMG Women's PGA Championship", 'league'], 'aigwomensopen.com': ["AIG Women's Open", 'league'],
        'evianchampionship.com': ['The Amundi Evian Championship', 'league'],
      },
    },
    tennis: {
      league: ['ATPTour', 'WTA', 'Wimbledon', 'usopen', 'rolandgarros', 'AustralianOpen', 'TennisTV'],
      media: ['TennisChannel', 'espn'],
      sites: {
        'atptour.com': ['ATP Tour', 'league'], 'wtatennis.com': ['WTA', 'league'], 'wimbledon.com': ['Wimbledon', 'league'],
        'usopen.org': ['US Open', 'league'], 'rolandgarros.com': ['Roland-Garros', 'league'], 'ausopen.com': ['Australian Open', 'league'],
        'tennistv.com': ['Tennis TV', 'league'],
      },
    },
    f1: {
      league: ['F1', 'FIA'],
      media: ['SkySportsF1', 'ESPNF1'],
      sites: { 'formula1.com': ['Formula 1', 'league'], 'fia.com': ['FIA', 'league'] },
    },
  };

  // Approximate regular season + playoffs window per sport (UTC 'MM-DD');
  // start > end wraps the year end. Used to widen the clip search window in
  // the offseason.
  const SEASONS = {
    nba: { start: '10-20', end: '06-20' },
    wnba: { start: '05-15', end: '10-20' },
    nhl: { start: '10-05', end: '06-25' },
    mls: { start: '02-20', end: '12-10' },
    golf: { start: '01-05', end: '11-25' },
    tennis: { start: '12-28', end: '11-25' },
    f1: { start: '03-01', end: '12-10' },
  };

  const lower = h => String(h || '').replace(/^@/, '').trim().toLowerCase();
  const TEAM_BY_HANDLE = new Map(TEAMS.filter(team => team.handle).map(team => [lower(team.handle), team.name]));
  const LEAGUE_HANDLES = new Set(Object.values(LEAGUE).flatMap(s => s.league.map(lower)));
  const MEDIA_HANDLES = new Set(Object.values(LEAGUE).flatMap(s => s.media.map(lower)));

  // The team's official handle, or '' (accepts a team object or a full name).
  function handleFor(team) {
    if (team && typeof team === 'object') return team.handle || '';
    const key = String(team || '').trim().toLowerCase();
    const found = TEAMS.find(x => x.name.toLowerCase() === key);
    return found ? found.handle : '';
  }

  // 'official' (a team account), 'league', 'media' or 'other'; any sport.
  function classifyHandle(handle) {
    const key = lower(handle);
    if (!key) return 'other';
    if (TEAM_BY_HANDLE.has(key)) return 'official';
    if (LEAGUE_HANDLES.has(key)) return 'league';
    if (MEDIA_HANDLES.has(key)) return 'media';
    return 'other';
  }

  // The team (full name) behind an official handle, or ''.
  const teamForHandle = handle => TEAM_BY_HANDLE.get(lower(handle)) || '';

  // Case-insensitive lookup by full name, then short name (restricted to a
  // sport when one is given).
  function findTeam(name, sport) {
    const key = String(name || '').trim().toLowerCase();
    if (!key) return null;
    const pool = LEAGUE[sport] ? TEAMS.filter(team => team.sport === sport) : TEAMS;
    return pool.find(team => team.name.toLowerCase() === key) || pool.find(team => team.short.toLowerCase() === key) || null;
  }

  // Official site behind a host (or URL): { domain, name, kind } or null.
  // Matches the domain itself and its subdomains (fire.wnba.com -> wnba.com).
  const SITES = [
    ...Object.values(LEAGUE).flatMap(s => Object.entries(s.sites).map(([domain, [name, kind]]) => ({ domain, name, kind }))),
    ...TEAMS.filter(team => team.site).map(team => ({ domain: team.site, name: team.name, kind: 'official' })),
  ];
  function siteFor(host) {
    let h = String(host || '').trim().toLowerCase();
    if (!h) return null;
    try { if (/^[a-z]+:\/\//.test(h)) h = new URL(h).hostname; } catch (e) { return null; }
    h = h.replace(/^www\./, '').replace(/[:/].*$/, '');
    const hit = SITES.find(s => h === s.domain || h.endsWith('.' + s.domain));
    return hit ? { ...hit } : null;
  }

  // Whether a date (ms or Date) falls inside the sport's season window.
  function inSeason(sport, now = Date.now()) {
    const s = SEASONS[sport];
    if (!s) return false;
    const d = new Date(now);
    const md = String(d.getUTCMonth() + 1).padStart(2, '0') + '-' + String(d.getUTCDate()).padStart(2, '0');
    return s.start <= s.end ? md >= s.start && md <= s.end : md >= s.start || md <= s.end;
  }

  return { SPORTS, TEAMS, LEAGUE, SEASONS, handleFor, classifyHandle, teamForHandle, findTeam, siteFor, inSeason };
}));
