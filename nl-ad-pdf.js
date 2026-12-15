// NL Ad Mockups: one picture -> a one-page PDF the size of the picture, so a
// long email stays on one page. No library: the JPEG goes in as it is.
(function (root) {
  'use strict';
  const PT_PER_PX = 0.75; // CSS px (96 per inch) -> PDF points (72 per inch)
  const MAX_PT = 14400; // the largest page side PDF readers accept

  // jpeg: Uint8Array of an RGB JPEG, width x height pixels. cssWidth: how wide
  // the picture is on screen (the page is that wide; the pixels keep it sharp).
  function fromJpeg(jpeg, { width, height, cssWidth = width, title = '' }) {
    if (!(jpeg?.length > 3) || jpeg[0] !== 0xFF || jpeg[1] !== 0xD8) throw new Error('not a JPEG');
    if (!(width > 0 && height > 0 && cssWidth > 0)) throw new Error('bad size');
    let w = cssWidth * PT_PER_PX;
    let h = w * height / width;
    const shrink = Math.min(1, MAX_PT / Math.max(w, h));
    w = (w * shrink).toFixed(2);
    h = (h * shrink).toFixed(2);
    const encoder = new TextEncoder();
    const parts = [];
    const offsets = [];
    let size = 0;
    const put = data => { const bytes = typeof data === 'string' ? encoder.encode(data) : data; parts.push(bytes); size += bytes.length; };
    const object = (id, ...body) => { offsets[id] = size; put(`${id} 0 obj\n`); body.forEach(put); put('\nendobj\n'); };
    // UTF-16 hex, so any character in the ad title is safe.
    const hex = [...Array(title.length).keys()].map(i => title.charCodeAt(i).toString(16).padStart(4, '0')).join('').toUpperCase();
    const draw = `q ${w} 0 0 ${h} 0 0 cm /Im0 Do Q`;

    put('%PDF-1.4\n');
    put(new Uint8Array([0x25, 0xE2, 0xE3, 0xCF, 0xD3, 0x0A])); // marks the file as binary
    object(1, '<< /Type /Catalog /Pages 2 0 R >>');
    object(2, '<< /Type /Pages /Kids [3 0 R] /Count 1 >>');
    object(3, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] /Resources << /XObject << /Im0 5 0 R >> >> /Contents 4 0 R >>`);
    object(4, `<< /Length ${draw.length} >>\nstream\n${draw}\nendstream`);
    object(5, `<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`, jpeg, '\nendstream');
    object(6, `<< /Title <FEFF${hex}> /Producer (FrameUp) >>`);
    const xref = size;
    put(`xref\n0 7\n0000000000 65535 f \n${offsets.slice(1).map(o => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`);
    put(`trailer\n<< /Size 7 /Root 1 0 R /Info 6 0 R >>\nstartxref\n${xref}\n%%EOF\n`);

    const out = new Uint8Array(size);
    let at = 0;
    for (const part of parts) { out.set(part, at); at += part.length; }
    return out;
  }

  async function fromCanvas(canvas, { cssWidth, title } = {}) {
    const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', 0.95));
    if (!blob) throw new Error('no picture');
    const pdf = fromJpeg(new Uint8Array(await blob.arrayBuffer()), { width: canvas.width, height: canvas.height, cssWidth, title });
    return new Blob([pdf], { type: 'application/pdf' });
  }

  const api = { fromJpeg, fromCanvas };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.NLAdPdf = api;
})(typeof window === 'undefined' ? globalThis : window);
