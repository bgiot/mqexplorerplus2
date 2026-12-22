# 07 — Message parser

The parser splits a fixed-width text message into labelled fields using an XML **message parser definition** (`.mpd`, or `.xml`). It is used in the message list (Parser tab, MSG-034) and in the **Parser Editor** document (Tools → Parser Editor…).

v1 reference: `Dotc.MQExplorerPlus.Core/Models/Parser/*` and `ParserSchema.xsd`. v2 MUST read every definition v1 accepts and produce the same result tree.

## 1. Definition format

```xml
<parser>
   <parts>
      <part id="address">
         <field label="Street" length="30" />
         <field label="Zip" length="5" />
      </part>
   </parts>
   <message>
      <const label="Record type" value="ORD" />
      <field label="Count" length="2" id="N" />
      <loop label="Lines" from="1" to="{N}">
         <field label="Item" length="10" />
      </loop>
      <field label="Kind" length="1" id="K" />
      <switch label="Details" on="{K}">
         <case label="Person" when="P"> <partRef label="Home" partId="address" /> </case>
         <else label="Other"> <field label="Raw" length="20" /> </else>
      </switch>
   </message>
</parser>
```

- **PRS-001 [P]** Root `<parser>` contains `<parts>` (optional content) and `<message>`.
- **PRS-002 [P]** Elements and attributes:

| Element | Attributes | Allowed in | Meaning |
|---|---|---|---|
| `field` | `label` (req), `length` (req, > 0), `id` (opt) | everywhere | Reads `length` characters. If `id` is set (and not `*`), stores the value under that id |
| `const` | `label` (req), `value` (req) | everywhere | Reads `value.length` characters and checks they equal `value` |
| `group` | `label` (req) | everywhere | Groups children under one node |
| `loop` | `label`, `from`, `to` (req), `step` (opt, default `1`) | message, group, case, else, loop, part | Repeats its children for `index = from; index*step <= to*step; index += step`. One child group per iteration, labelled with the index |
| `switch` | `label`, `on` (req) | message, group, case, else, loop | Picks the first `case` whose `when` equals the `on` value; otherwise `else`. Exactly one `else` max |
| `case` | `label`, `when` (req) | switch | |
| `else` | `label` | switch | |
| `partRef` | `label`, `partId` (req) | message, group, case, else, loop | Inserts the fields of `<part id=…>` as a group labelled `label` |
| `part` | `id` (req, unique) | parts | Reusable fields; may contain `field`, `group`, `const` and `loop`. The XSD of v1 left out `loop`, but v1 accepts it. Inside a group of a part everything is allowed |

- **PRS-003 [P]** Values of `from`, `to`, `step`, `on` and `when` are either literals or **references** `{id}` to a value stored by an earlier `field` with that `id`. Numeric attributes are parsed as invariant integers. A reference to an id that was not read yet, or to a value that is not a number, stops the parsing with an explanation (v1 failed with an unhandled error).
- **PRS-004 [P]** v2 ships the XSD (`packages/parser/ParserSchema.xsd`) for use in other XML editors, corrected where the v1 one refused definitions that v1 accepts (`case` together with `else`, `loop` in a part, empty elements). The editor of the app uses the rules in `packages/parser/src/definition.ts`, which also find what an XSD cannot: unknown parts, a second case for the same value, parts that contain themselves.
- **PRS-005 [N]** Every problem in a definition is reported at once, with its line. What v1 accepts but is probably a mistake (length 0, an id no field has, another name for the root) is a warning; the definition can still be used. v2 also accepts an XML declaration, comments before `<parser>` and `xmlns`/`xsi` attributes, which v1 refused.
- **PRS-006 [N]** `packages/parser/golden` has definitions and messages with the results of the parser code of v1 itself, and the program that makes them again. The unit tests compare v2 with them.

## 2. Parsing semantics

- **PRS-010 [P]** The message text is consumed left to right; each field/const reads exactly its length.
- **PRS-011 [P]** If the message ends before a field is complete: the node is marked in error, gets the rest of the text as value, and parsing stops with "End of message reached! Missing n char(s)!".
- **PRS-012 [P]** A const whose value differs is marked in error and parsing stops ("Invalid constant check", with the expected value).
- **PRS-013 [P]** Loop errors: step 0 → "Invalid Loop: step cannot be 0"; `to < from` with positive step or `to > from` with negative step → "Invalid loop".
- **PRS-014 [P]** Switch without a matching case and without else → "Invalid switch: case not found and else not defined".
- **PRS-015 [P]** Unknown `partId` → "Invalid partRef: unknow part id '<id>'" (fix the typo in v2: "unknown").
- **PRS-016 [P]** After a successful parse, remaining characters are shown as **Unparsed data** and the result is flagged as incomplete.
- **PRS-017 [P]** The result is a tree: label, value, start position, length, error flag. Nodes after the error keep empty values.
- **PRS-019 [N]** A definition cannot block the app: parsing stops after 500,000 fields, and after an error at most 1,000 more loop iterations are listed.
- **PRS-018 [C]** v1 parses the decoded **text** (string positions, counted from 0). v2 keeps that, and SHOULD add an option to parse **bytes** (for binary/EBCDIC records) in a later version (Q-13).

## 3. Parser in the message list

- **PRS-020 [P]** "Load…" (Parser group) loads a definition file; its file name is shown. The highlighted message is parsed whenever the selection changes.
- **PRS-021 [P]** The Parser tab shows the result as a tree-table (Label | ID | Value | Position | Length), errors highlighted, plus unparsed data. Tabs, line breaks and other control characters show as symbols (␉, ␊, ␀).
- **PRS-022 [N]** The last definition per queue (queue manager unique ID and queue name) is remembered in `settings.json` and used when the Parser tab opens. Only the path is stored, and it stays in the main process. **Reload** reads the file again after a change.

## 4. Parser editor

- **PRS-030 [P]** A document with an XML editor (syntax highlight, folding, schema completion and validation) pre-filled with:
  ```xml
  <parser>
  	<parts/>
  	<message>
  		<field label="sample" length="15" />
  	</message>
  </parser>
  ```
- **PRS-031 [P]** A sample message text box and a **Parse** action that shows the result tree (same view as PRS-021). Definition errors are shown in an error panel.
- **PRS-032 [P]** Load… / Save… (`.mpd`, `.xml`, all files). Save validates the definition first. Saved XML is indented with 3 spaces.
- **PRS-033 [N]** Parse automatically after each edit (debounced).
- **PRS-034 [N]** The tab shows the file name and `*` while there are changes that are not saved; closing it then asks first. Comments are kept when saving (v1 dropped them). An XML declaration is not written, because v1 does not accept one.
- **PRS-035 [N]** The editor is CodeMirror 6 (MIT). Line breaks in the sample message count as one character, because a text box in a browser keeps no CR LF. The Parser tab uses the message as it is.
