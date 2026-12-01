// gen-photo QA fixtures (2026-12-01): photos that used to get their faces cut
// or covered, as the vision check frames them. Served as SVG at
// /__qa/fixture/<id>.svg (qaPhotoFile); PHOTO_FIXTURES gives each one's
// framing in the composer's shape ({ focus, focal, box, faceBox, overhead }).
//   trophy-face   Serena-style trophy lift, arms up, face at 42% of the height,
//                 with the new face box + overhead flag (the owner's card 3).
//   trophy-box    the same photo with only the subject's box and the overhead
//                 flag (no head point, no face): its framing is unknown.
//   unframed      the same photo with no framing at all (a pick / title rung,
//                 a closed spend gate, a vision timeout).
//   wide          a landscape photo, the subject on the right third.
//   inset         a second framed portrait (the editorial inset).
// Pure data: used by scripts/check-generate-designs.mjs and
// scripts/test-gen-photo-faces.mjs.

const SKY = '<defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#2E4A6B"/><stop offset="1" stop-color="#9DB3C8"/></linearGradient></defs>';
const SKIN = '#C68E62';

// 900 x 1200: arms up holding a trophy above the head; the face is a circle at
// (450, 504) r 80, i.e. x 0.411-0.589, y 0.353-0.487 of the image.
function trophySvg(kit = '#6B2C91') {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="900" height="1200" viewBox="0 0 900 1200">${SKY}<rect width="900" height="1200" fill="url(#g)"/>
    <rect y="900" width="900" height="300" fill="#3F6FB5"/>
    <path d="M360 70 L540 70 L520 200 Q450 250 380 200 Z" fill="#E7C24A"/><rect x="425" y="230" width="50" height="60" fill="#E7C24A"/><rect x="395" y="285" width="110" height="28" fill="#C9A53A"/>
    <path d="M300 620 L250 330 L330 300 L372 600 Z" fill="${SKIN}"/><path d="M600 620 L650 330 L570 300 L528 600 Z" fill="${SKIN}"/>
    <circle cx="300" cy="300" r="40" fill="${SKIN}"/><circle cx="600" cy="300" r="40" fill="${SKIN}"/>
    <circle cx="450" cy="504" r="80" fill="${SKIN}"/><path d="M372 480 Q450 380 528 480 L528 452 Q450 400 372 452 Z" fill="#1A1A1A"/>
    <circle cx="422" cy="500" r="9" fill="#1A1A1A"/><circle cx="478" cy="500" r="9" fill="#1A1A1A"/><path d="M425 540 Q450 556 475 540" stroke="#7A3B2A" stroke-width="7" fill="none"/>
    <rect x="420" y="580" width="60" height="50" fill="${SKIN}"/>
    <path d="M290 640 Q450 600 610 640 L640 1200 L260 1200 Z" fill="${kit}"/></svg>`;
}
// 900 x 1200: a waist-up portrait, face at (450, 360) r 110.
function portraitSvg(kit = '#6B2C91') {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="900" height="1200" viewBox="0 0 900 1200">${SKY}<rect width="900" height="1200" fill="url(#g)"/>
    <circle cx="450" cy="360" r="110" fill="${SKIN}"/><path d="M340 340 Q450 200 560 340 L560 300 Q450 220 340 300 Z" fill="#1A1A1A"/>
    <circle cx="412" cy="355" r="11" fill="#1A1A1A"/><circle cx="488" cy="355" r="11" fill="#1A1A1A"/><path d="M415 410 Q450 430 485 410" stroke="#7A3B2A" stroke-width="8" fill="none"/>
    <rect x="410" y="460" width="80" height="70" fill="${SKIN}"/>
    <path d="M150 1200 Q170 560 450 530 Q730 560 750 1200 Z" fill="${kit}"/></svg>`;
}
// 1600 x 900: a landscape action frame, the player on the right third; face at
// (1152, 270) r 90, i.e. x 0.664-0.776, y 0.2-0.4.
function wideSvg(kit = '#6B2C91') {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="900" viewBox="0 0 1600 900">${SKY}<rect width="1600" height="900" fill="url(#g)"/>
    <rect y="640" width="1600" height="260" fill="#3F6FB5"/><rect x="0" y="560" width="1600" height="12" fill="#FFFFFF"/>
    <circle cx="1152" cy="270" r="90" fill="${SKIN}"/><path d="M1062 250 Q1152 150 1242 250 L1242 220 Q1152 160 1062 220 Z" fill="#1A1A1A"/>
    <circle cx="1122" cy="266" r="9" fill="#1A1A1A"/><circle cx="1182" cy="266" r="9" fill="#1A1A1A"/>
    <rect x="1120" y="355" width="64" height="50" fill="${SKIN}"/>
    <path d="M990 420 Q1152 380 1314 420 L1340 900 L960 900 Z" fill="${kit}"/><path d="M1314 430 L1450 250 L1490 280 L1340 500 Z" fill="${SKIN}"/></svg>`;
}

export const PHOTO_FIXTURES = {
  'trophy-face': {
    svg: trophySvg, width: 900, height: 1200,
    meta: { focus: { x: 0.2333, y: 0.0417, w: 0.5333, h: 0.9583 }, focal: { x: 0.5, y: 0.42 }, faceBox: { x: 0.4111, y: 0.3533, w: 0.1778, h: 0.1333 }, overhead: true },
  },
  'trophy-box': {
    svg: trophySvg, width: 900, height: 1200,
    meta: { focus: { x: 0.2333, y: 0.0417, w: 0.5333, h: 0.9583 }, overhead: true },
  },
  unframed: { svg: trophySvg, width: 900, height: 1200, meta: {} },
  wide: {
    svg: wideSvg, width: 1600, height: 900,
    meta: { focus: { x: 0.6, y: 0.1, w: 0.3, h: 0.9 }, focal: { x: 0.72, y: 0.3 }, faceBox: { x: 0.6638, y: 0.2, w: 0.1125, h: 0.2 } },
  },
  inset: {
    svg: portraitSvg, width: 900, height: 1200,
    meta: { focus: { x: 0.1667, y: 0.1917, w: 0.6667, h: 0.8083 }, focal: { x: 0.5, y: 0.3 }, faceBox: { x: 0.3778, y: 0.2083, w: 0.2444, h: 0.1833 } },
  },
};

// The face of each fixture in image pixels (ground truth for the checks).
export const TRUE_FACE = {
  'trophy-face': { x: 370, y: 424, w: 160, h: 160 },
  'trophy-box': { x: 370, y: 424, w: 160, h: 160 },
  unframed: { x: 370, y: 424, w: 160, h: 160 },
  wide: { x: 1062, y: 180, w: 180, h: 180 },
  inset: { x: 340, y: 250, w: 220, h: 220 },
};

export const SERENA_BRIEF = { id: 'serena-trophy', text: 'Serena Williams lifts the Australian Open trophy for her 23rd Grand Slam title.\nSport: Tennis' };

// A photo as the composer hands it to the renderer (src + framing + size).
export function fixturePhoto(id, person = 'Serena Williams') {
  const f = PHOTO_FIXTURES[id];
  return { src: `/__qa/fixture/${id}.svg`, url: `/__qa/fixture/${id}.svg`, person, width: f.width, height: f.height, kind: 'action', source: 'es', rights: 'es-licensed', verified: true, ...JSON.parse(JSON.stringify(f.meta)) };
}

export function qaPhotoFile(url) {
  const m = url.pathname.match(/^\/__qa\/fixture\/([a-z-]+)\.svg$/);
  const f = m && PHOTO_FIXTURES[m[1]];
  return f ? { type: 'image/svg+xml', body: f.svg() } : null;
}
