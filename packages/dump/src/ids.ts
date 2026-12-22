/** Conversion of IDs that hold text, for messages made on z/OS (DMP-050). */
import { decode, encode, UnencodableTextError } from '@mqx/codepages';

const QUESTION_MARK = 0x3f;

/** Both directions replace what the other side lacks by a question mark, so an ID that is not text gets damaged. */
function table(convert: (byte: number) => number): (id: Uint8Array) => Uint8Array {
  const bytes = Uint8Array.from({ length: 256 }, (_, b) => convert(b));
  return (id) => id.map((b) => bytes[b] ?? 0);
}

export function ebcdicIdToAscii(ccsid: number): (id: Uint8Array) => Uint8Array {
  return table((b) => {
    const code = decode(Uint8Array.of(b), ccsid).charCodeAt(0);
    return code < 128 ? code : QUESTION_MARK;
  });
}

export function asciiIdToEbcdic(ccsid: number): (id: Uint8Array) => Uint8Array {
  const ebcdic = (code: number): number => {
    try {
      return encode(String.fromCharCode(code), ccsid)[0] ?? 0;
    } catch (e) {
      // For example lowercase letters in CCSID 290.
      if (!(e instanceof UnencodableTextError) || code === QUESTION_MARK) throw e;
      return ebcdic(QUESTION_MARK);
    }
  };
  return table((b) => ebcdic(b < 128 ? b : QUESTION_MARK));
}
