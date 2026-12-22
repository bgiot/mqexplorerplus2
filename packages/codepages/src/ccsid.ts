/**
 * IBM CCSID → code page number, ported from v1 `WsUtils.GetEncoding` (MQO-060), with the euro versions added.
 * Unmapped CCSIDs are used as code page numbers directly, as in v1.
 */

const EBCDIC_PLUS_20000 = [273, 277, 278, 280, 284, 285, 290, 297, 420, 423, 424, 838, 871, 880, 905, 1025] as const;

const CCSID_TO_CODE_PAGE: ReadonlyMap<number, number> = new Map<number, number>([
  ...EBCDIC_PLUS_20000.map((ccsid): [number, number] => [ccsid, ccsid + 20000]),
  [813, 28597],
  [819, 28591],
  [912, 28592],
  [913, 28593],
  [915, 28595],
  [916, 28598],
  [920, 28599],
  [921, 28603],
  [923, 28605],
  [943, 932],
  [878, 20866],
  [954, 51932],
  [5050, 51932],
  [33722, 51932],
  [970, 51949],
  [1089, 28596],
  [1202, 1200],
  [1208, 65001],
  [1232, 65006],
  [1234, 65005],
  [1381, 54936],
  [1383, 54936],
  [1386, 54936],
  [5488, 54936],
  [2022, 50220],
  [5601, 949],
  // Not in v1: IBM's numbers for the Windows code pages since they have the euro sign
  [5346, 1250],
  [5347, 1251],
  [5348, 1252],
  [5349, 1253],
  [5350, 1254],
  [5351, 1255],
  [5352, 1256],
  [5353, 1257],
  [5354, 1258],
  [1363, 949],
  [1370, 950],
]);

export function ccsidToCodePage(ccsid: number): number {
  return CCSID_TO_CODE_PAGE.get(ccsid) ?? ccsid;
}
