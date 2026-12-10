/* Zero-dependency TV-Lock .wgt packager (standard PKZIP with forward slashes for Tizen).
 * Usage:
 *   node build.js                    -> builds dist/TV-Lock.wgt
 *   node build.js <output-path.wgt>  -> builds to custom path
 */
'use strict';

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const SRC_DIR = __dirname;
const DEFAULT_OUT = path.join(SRC_DIR, 'dist', 'TV-Lock.wgt');
const OUT_PATH = process.argv[2] ? path.resolve(process.argv[2]) : DEFAULT_OUT;

// Exact files included inside the Tizen .wgt widget (never includes dev scripts, docs, or .git)
const WIDGET_FILES = [
    'config.xml',
    'icon.png',
    'index.html',
    'css/style.css',
    'js/app.js',
    'service/index.js'
];

// Standard IEEE 802.3 CRC-32 table
const CRC_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
    let c = i;
    for (let j = 0; j < 8; j++) {
        c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    CRC_TABLE[i] = c >>> 0;
}

function crc32(buf) {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++) {
        c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
    }
    return (c ^ 0xffffffff) >>> 0;
}

function buildZip(entries) {
    const localParts = [];
    const centralParts = [];
    let offset = 0;

    for (const entry of entries) {
        const nameBuf = Buffer.from(entry.name, 'utf8');
        const raw = entry.data;
        const crc = crc32(raw);
        const deflated = zlib.deflateRawSync(raw, { level: 9 });
        const useDeflate = deflated.length < raw.length;
        const comp = useDeflate ? deflated : raw;
        const method = useDeflate ? 8 : 0;

        // Local file header (30 bytes + name)
        const lh = Buffer.alloc(30);
        lh.writeUInt32LE(0x04034b50, 0);
        lh.writeUInt16LE(20, 4);
        lh.writeUInt16LE(0x0800, 6);
        lh.writeUInt16LE(method, 8);
        lh.writeUInt16LE(0, 10);
        lh.writeUInt16LE(0x0021, 12);
        lh.writeUInt32LE(crc, 14);
        lh.writeUInt32LE(comp.length, 18);
        lh.writeUInt32LE(raw.length, 22);
        lh.writeUInt16LE(nameBuf.length, 26);
        lh.writeUInt16LE(0, 28);

        localParts.push(lh, nameBuf, comp);

        // Central directory header (46 bytes + name)
        const ch = Buffer.alloc(46);
        ch.writeUInt32LE(0x02014b50, 0);
        ch.writeUInt16LE(20, 4);
        ch.writeUInt16LE(20, 6);
        ch.writeUInt16LE(0x0800, 8);
        ch.writeUInt16LE(method, 10);
        ch.writeUInt16LE(0, 12);
        ch.writeUInt16LE(0x0021, 14);
        ch.writeUInt32LE(crc, 16);
        ch.writeUInt32LE(comp.length, 20);
        ch.writeUInt32LE(raw.length, 24);
        ch.writeUInt16LE(nameBuf.length, 28);
        ch.writeUInt16LE(0, 30);
        ch.writeUInt16LE(0, 32);
        ch.writeUInt16LE(0, 34);
        ch.writeUInt16LE(0, 36);
        ch.writeUInt32LE(0, 38);
        ch.writeUInt32LE(offset, 42);

        centralParts.push(ch, nameBuf);
        offset += lh.length + nameBuf.length + comp.length;
    }

    const centralBuf = Buffer.concat(centralParts);
    const eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(0x06054b50, 0);
    eocd.writeUInt16LE(0, 4);
    eocd.writeUInt16LE(0, 6);
    eocd.writeUInt16LE(entries.length, 8);
    eocd.writeUInt16LE(entries.length, 10);
    eocd.writeUInt32LE(centralBuf.length, 12);
    eocd.writeUInt32LE(offset, 16);
    eocd.writeUInt16LE(0, 20);

    return Buffer.concat([...localParts, centralBuf, eocd]);
}

const entries = WIDGET_FILES.map((rel) => {
    const full = path.join(SRC_DIR, ...rel.split('/'));
    if (!fs.existsSync(full)) {
        throw new Error('Missing widget file: ' + rel);
    }
    return { name: rel, data: fs.readFileSync(full) };
});

fs.mkdirSync(path.dirname(OUT_PATH), { recursive: true });
const zipBuf = buildZip(entries);
fs.writeFileSync(OUT_PATH, zipBuf);
console.log('Built ' + OUT_PATH + ' (' + zipBuf.length + ' bytes, ' + entries.length + ' files)');
