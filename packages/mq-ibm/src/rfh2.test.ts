import { describe, expect, it } from 'vitest';
import { encode } from '@mqx/codepages';
import { propertiesHeader, readHeaders } from './rfh2.ts';

describe('propertiesHeader (MSG-069)', () => {
  it('writes the properties with their types, in UTF-8, padded to four bytes', () => {
    const header = propertiesHeader(
      [
        { name: 'colour', type: 'string', value: 'été <&> x' },
        { name: 'count', type: 'i4', value: '42' },
      ],
      'MQSTR',
      500,
      546,
    );
    expect(header.toString('latin1', 0, 4)).toBe('RFH ');
    expect([4, 8, 12, 16, 28, 32].map((at) => header.readInt32LE(at))).toEqual([2, header.length, 546, 500, 0, 1208]);
    expect(header.toString('latin1', 20, 28)).toBe('MQSTR   ');
    expect(header.readInt32LE(36)).toBe(header.length - 40);
    expect(header.length % 4).toBe(0);
    expect(header.toString('utf8', 40).trimEnd()).toBe("<usr><colour>été &lt;&amp;&gt; x</colour><count dt='i4'>42</count></usr>");
  });
});

/** A header as another platform writes it: big-endian, its own characters in EBCDIC. */
function bigEndian(folders: string[], format: string): Buffer {
  const parts = folders.map((f) => {
    const text = Buffer.from(f.padEnd(Math.ceil(f.length / 4) * 4), 'utf8');
    const length = Buffer.alloc(4);
    length.writeInt32BE(text.length);
    return Buffer.concat([length, text]);
  });
  const fixed = Buffer.alloc(36);
  Buffer.from(encode('RFH ', 500)).copy(fixed);
  fixed.writeInt32BE(2, 4);
  fixed.writeInt32BE(36 + Buffer.concat(parts).length, 8);
  fixed.writeInt32BE(785, 12);
  fixed.writeInt32BE(500, 16);
  Buffer.from(encode(format.padEnd(8), 500)).copy(fixed, 20);
  fixed.writeInt32BE(1208, 32);
  return Buffer.concat([fixed, ...parts]);
}

describe('readHeaders (MSG-036)', () => {
  const mainframe = { format: 'MQHRF2', ccsid: 500, encoding: 785 };
  const folder = (xml: string) => readHeaders(bigEndian([xml], 'MQSTR'), mainframe).properties;

  it('reads back what propertiesHeader writes', () => {
    const properties = [
      { name: 'colour', type: 'string', value: ' été <&> &amp; ' },
      { name: 'empty', type: 'string', value: '' },
      { name: 'big', type: 'i8', value: '9007199254740993' },
      { name: 'urgent', type: 'boolean', value: '1' },
    ] as const;
    const data = Buffer.concat([propertiesHeader(properties, 'MQSTR', 500, 546), Buffer.from('<usr><no>1</no></usr>')]);
    expect(readHeaders(data, { format: 'MQHRF2', ccsid: 1208, encoding: 546 })).toEqual({ properties });
  });

  it('reads several big-endian headers in EBCDIC, and no further', () => {
    const data = Buffer.concat([
      bigEndian(["<mcd><Msd>jms_text</Msd></mcd>", "<jms><Dst>queue:///Q</Dst><Tms dt='i8'>12</Tms></jms>"], 'MQHRF2'),
      bigEndian(['<usr><a><b>1</b></a></usr>'], 'MQSTR'),
      Buffer.from('body'),
    ]);
    expect(readHeaders(data, mainframe).properties).toEqual([
      { name: 'mcd.Msd', type: 'string', value: 'jms_text' },
      { name: 'jms.Dst', type: 'string', value: 'queue:///Q' },
      { name: 'jms.Tms', type: 'i8', value: '12' },
      { name: 'a.b', type: 'string', value: '1' },
    ]);
  });

  it('tells how much more it needs', () => {
    const data = bigEndian(['<usr><a>1</a></usr>'], 'MQSTR');
    expect(readHeaders(data.subarray(0, 10), mainframe)).toEqual({ properties: [], needed: 36 });
    expect(readHeaders(data.subarray(0, 40), mainframe)).toEqual({ properties: [], needed: data.length });
  });

  it('reads attributes, empty elements and entities', () => {
    expect(folder(`<usr content="properties"><n xsi:nil='true'></n><e/><x dt="string">&#233;&#xE9;&apos;&what;</x></usr>`)).toEqual([
      { name: 'n', type: 'null', value: '' },
      { name: 'e', type: 'string', value: '' },
      { name: 'x', type: 'string', value: "éé'&what;" },
    ]);
  });

  it.each(['<usr><a>1</b></usr>', '<usr><a>1</a>', 'free text', '<usr>1 < 2</usr>'])('shows a folder it cannot read as it is: %s', (xml) => {
    expect(folder(xml)).toEqual([{ name: xml.startsWith('<') ? 'usr' : 'MQRFH2', type: 'string', value: xml }]);
  });

  it('ignores what is not a header', () => {
    expect(readHeaders(Buffer.from('text'), { format: 'MQSTR', ccsid: 819, encoding: 546 })).toEqual({ properties: [] });
    expect(readHeaders(Buffer.alloc(50), mainframe)).toEqual({ properties: [] });
  });
});
